use crate::classification::ProcessClassification;
use crate::{snapshot, ClassificationTracker, SystemSnapshot};
use serde::Serialize;
use std::env;
use std::error::Error;
use std::fs;
use std::io::{self, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;
use sysinfo::{Pid, System};

const DEFAULT_PORT: u16 = 8765;
const DEFAULT_HEALTHY_LIMIT: usize = 24;
const MAX_SEARCH_RESULTS: usize = 100;
const MAX_REQUEST_BYTES: usize = 8192;

#[derive(Default)]
struct StreamState {
    snapshot: Option<SystemSnapshot>,
    error: Option<String>,
    version: u64,
    shutting_down: bool,
}

type SharedState = Arc<(Mutex<StreamState>, Condvar)>;

#[derive(Serialize)]
struct Counts {
    total_visible: usize,
    kernel_tasks: usize,
    healthy: usize,
    zombie: usize,
    orphan: usize,
    suspected_leak: usize,
    rogue: usize,
}

#[derive(Serialize)]
struct ApiSnapshot {
    sampled_at_unix_secs: u64,
    host_os: &'static str,
    isolation_supported: bool,
    uptime_secs: u64,
    cpu_percent: f32,
    total_memory_bytes: u64,
    used_memory_bytes: u64,
    counts: Counts,
    warnings: Vec<&'static str>,
    processes: Vec<crate::ProcessSnapshot>,
}

#[derive(Serialize)]
struct ApiError<'a> {
    error: ErrorDetail<'a>,
}

#[derive(Serialize)]
struct ErrorDetail<'a> {
    code: &'a str,
    message: &'a str,
    retryable: bool,
}

#[derive(Serialize)]
struct ActionResponse {
    status: &'static str,
    message: String,
}

pub(crate) fn run(interval: Duration) -> Result<(), Box<dyn Error>> {
    let state: SharedState = Arc::new((Mutex::new(StreamState::default()), Condvar::new()));
    let sampler_state = Arc::clone(&state);
    thread::spawn(move || sample_forever(sampler_state, interval));

    let listener = TcpListener::bind(("127.0.0.1", DEFAULT_PORT))?;
    listener.set_nonblocking(true)?;
    eprintln!("Sys Sweep dashboard: http://127.0.0.1:{DEFAULT_PORT}");
    loop {
        if state.0.lock().map(|guard| guard.shutting_down).unwrap_or(true) {
            break;
        }
        match listener.accept() {
            Ok((stream, _)) => {
                let client_state = Arc::clone(&state);
                thread::spawn(move || {
                    let _ = handle_connection(stream, client_state);
                });
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(50)),
            Err(error) => eprintln!("Local connection failed: {error}"),
        }
    }
    Ok(())
}

fn sample_forever(state: SharedState, interval: Duration) {
    let mut system = System::new_all();
    let mut classifier = ClassificationTracker::default();
    loop {
        system.refresh_all();
        let sampled = snapshot(&system).map(|mut current| {
            classifier.classify(&mut current);
            current
        });
        let (lock, changed) = &*state;
        if let Ok(mut state) = lock.lock() {
            match sampled {
                Ok(current) => {
                    state.snapshot = Some(current);
                    state.error = None;
                }
                Err(error) => state.error = Some(error.to_string()),
            }
            state.version = state.version.wrapping_add(1);
            changed.notify_all();
        }
        thread::sleep(interval);
    }
}

fn handle_connection(mut stream: TcpStream, state: SharedState) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    let request = read_request(&mut stream)?;
    let Some((method, target, host, origin)) = parse_request(&request) else {
        return response(&mut stream, 400, "Bad Request", "text/plain", "Bad request\n");
    };
    if !is_loopback_host(host) || origin.is_some_and(|value| !is_loopback_origin(value)) {
        return response(&mut stream, 403, "Forbidden", "text/plain", "Local requests only\n");
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if method == "POST" {
        return match path {
            "/api/v1/processes/terminate" => serve_terminate(&mut stream, &state, query),
            "/api/v1/processes/isolate" => serve_network_isolation(&mut stream, &state, query, true),
            "/api/v1/processes/release-isolation" => serve_network_isolation(&mut stream, &state, query, false),
            _ => response(&mut stream, 404, "Not Found", "text/plain", "Not found\n"),
        };
    }
    if method != "GET" {
        return response(&mut stream, 405, "Method Not Allowed", "text/plain", "GET or POST only\n");
    }

    match path {
        "/api/v1/snapshot" => serve_snapshot(&mut stream, &state, query),
        "/api/v1/events" => serve_events(stream, state, query),
        "/" | "/index.html" | "/styles.css" | "/app.js" => serve_static(&mut stream, path),
        _ if path.starts_with("/assets/") => serve_static(&mut stream, path),
        _ => response(&mut stream, 404, "Not Found", "text/plain", "Not found\n"),
    }
}

fn serve_terminate(stream: &mut TcpStream, state: &SharedState, query: &str) -> io::Result<()> {
    let params = query_params(query);
    let Some(pid) = params.get("pid").and_then(|value| value.parse::<u32>().ok()) else {
        return action_error(stream, 400, "invalid_pid", "A valid process ID is required.");
    };
    let Some(start_time) = params.get("start_time_unix_secs").and_then(|value| value.parse::<u64>().ok()) else {
        return action_error(stream, 400, "invalid_identity", "The process start time is required.");
    };

    {
        let (lock, changed) = &**state;
        let mut guard = match lock.lock() {
            Ok(guard) => guard,
            Err(_) => return action_error(stream, 500, "state_unavailable", "The daemon state is unavailable."),
        };
        let identity_is_current = guard.snapshot.as_ref().is_some_and(|snapshot| {
            snapshot.processes.iter().any(|process| {
                process.identity.pid == pid && process.identity.start_time_unix_secs == start_time
            })
        });
        if !identity_is_current {
            return action_error(stream, 409, "stale_process", "That process identity is no longer in the latest snapshot. Refresh and try again.");
        }

        if pid == std::process::id() {
            guard.shutting_down = true;
            guard.version = guard.version.wrapping_add(1);
            changed.notify_all();
            return action_response(
                stream,
                200,
                "daemon_stopping",
                "The Sys Sweep daemon is stopping. Live monitoring will disconnect.",
            );
        }
    }

    let target_pid = Pid::from(pid as usize);
    let mut system = System::new();
    system.refresh_processes();
    let Some(process) = system.process(target_pid) else {
        return action_error(stream, 409, "process_exited", "The selected process has already exited.");
    };
    if process.start_time() != start_time {
        return action_error(stream, 409, "pid_reused", "That PID now belongs to a different process. Refresh before trying again.");
    }
    if format!("{:?}", process.status()).eq_ignore_ascii_case("zombie") {
        return action_error(stream, 409, "process_exited", "The process has already stopped and is waiting for its parent to reap it.");
    }
    match crate::platform::request_termination(process) {
        None => return action_error(stream, 501, "termination_unsupported", "This operating system does not support the requested termination signal."),
        Some(false) => return action_error(stream, 403, "termination_denied", "The operating system denied the termination request."),
        Some(true) => {}
    }

    let mut terminated = false;
    for _ in 0..20 {
        thread::sleep(Duration::from_millis(100));
        if !system.refresh_process(target_pid) {
            terminated = true;
            break;
        }
        if let Some(process) = system.process(target_pid) {
            if process.start_time() != start_time || format!("{:?}", process.status()).eq_ignore_ascii_case("zombie") {
                terminated = true;
                break;
            }
        }
    }
    if terminated {
        action_response(stream, 200, "terminated", "The selected process has exited.")
    } else {
        action_response(stream, 202, "termination_requested", "The termination signal was sent; the process has not exited yet.")
    }
}

fn serve_network_isolation(stream: &mut TcpStream, state: &SharedState, query: &str, isolate: bool) -> io::Result<()> {
    if env::var_os("SNAP").is_some() {
        return action_error(
            stream,
            501,
            "isolation_unavailable_in_snap",
            "Network isolation is unavailable in the strict Snap build because Snap confinement does not grant access to the host systemd manager.",
        );
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = (state, query, isolate);
        return action_error(stream, 501, "isolation_unsupported", "Real process network isolation is currently supported only on Linux with systemd.");
    }

    #[cfg(target_os = "linux")]
    {
        let params = query_params(query);
        let Some(pid) = params.get("pid").and_then(|value| value.parse::<u32>().ok()) else {
            return action_error(stream, 400, "invalid_pid", "A valid process ID is required.");
        };
        let Some(start_time) = params.get("start_time_unix_secs").and_then(|value| value.parse::<u64>().ok()) else {
            return action_error(stream, 400, "invalid_identity", "The process start time is required.");
        };

        let current_identity = {
            let (lock, _) = &**state;
            let guard = match lock.lock() {
                Ok(guard) => guard,
                Err(_) => return action_error(stream, 500, "state_unavailable", "The daemon state is unavailable."),
            };
            guard.snapshot.as_ref().is_some_and(|snapshot| {
                snapshot.processes.iter().any(|process| {
                    process.identity.pid == pid && process.identity.start_time_unix_secs == start_time
                })
            })
        };
        if !current_identity {
            return action_error(stream, 409, "stale_process", "That process identity is no longer in the latest snapshot. Refresh and try again.");
        }
        if pid == std::process::id() {
            return action_error(stream, 409, "daemon_isolation_denied", "Sys Sweep cannot isolate its own daemon process.");
        }

        let mut system = System::new();
        system.refresh_processes();
        let Some(process) = system.process(Pid::from(pid as usize)) else {
            return action_error(stream, 409, "process_exited", "The selected process has already exited.");
        };
        if process.start_time() != start_time {
            return action_error(stream, 409, "pid_reused", "That PID now belongs to a different process. Refresh before trying again.");
        }
        if format!("{:?}", process.status()).eq_ignore_ascii_case("zombie") {
            return action_error(stream, 409, "process_exited", "The selected process has already stopped and cannot be isolated.");
        }

        let already_isolated = is_process_network_isolated(pid, start_time);
        if isolate && already_isolated {
            return action_response(stream, 200, "already_isolated", "Systemd is already blocking IP network traffic for this process.");
        }
        if !isolate && !already_isolated {
            return action_error(stream, 409, "not_isolated", "This process does not have active Sys Sweep network isolation.");
        }

        let unit = isolation_unit_name(pid, start_time);
        let result = if isolate {
            if process_in_isolation_scope(pid, start_time) {
                set_scope_network_deny(&unit, true)
            } else {
                let Some(origin_cgroup) = unified_cgroup_path(pid) else {
                    return action_error(stream, 501, "cgroup_unsupported", "This process is not in a unified Linux cgroup that Sys Sweep can manage.");
                };
                start_isolation_scope(&unit, pid, &origin_cgroup).and_then(|()| {
                    set_scope_network_deny(&unit, true).map_err(|error| {
                        let restore = restore_process_cgroup(pid, start_time, &origin_cgroup);
                        match restore {
                            Ok(()) => error,
                            Err(restore_error) => format!("{error}. The original process scope could not be restored: {restore_error}"),
                        }
                    })
                })
            }
        } else {
            let origin_cgroup = isolation_scope_origin(&unit).unwrap_or_default();
            set_scope_network_deny(&unit, false).and_then(|()| {
                if origin_cgroup.is_empty() {
                    return Err("The network policy was cleared, but Sys Sweep could not read the original process scope to restore its cgroup membership.".to_owned());
                }
                restore_process_cgroup(pid, start_time, &origin_cgroup)
            })
        };
        if let Err(message) = result {
            return action_error_owned(stream, 403, "isolation_failed", &message);
        }

        let expected_isolated = isolate;
        let mut outcome_confirmed = false;
        for _ in 0..40 {
            if is_process_network_isolated(pid, start_time) == expected_isolated {
                outcome_confirmed = true;
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        if !outcome_confirmed {
            return action_error(stream, 501, "isolation_unconfirmed", "Linux could not confirm that this process's network was blocked. The system may not support or allow the required network filtering. Treat the process as not isolated.");
        }

        if isolate {
            action_response(stream, 200, "isolated", "Systemd applied an IPv4/IPv6 deny policy to the process scope. Child processes may share the scope, existing sockets may not inherit the policy, and Unix-domain sockets are not blocked.")
        } else {
            action_response(stream, 200, "released", "Systemd network isolation was released for this process.")
        }
    }
}

pub(crate) fn isolation_unit_name(pid: u32, start_time_unix_secs: u64) -> String {
    format!("sys-sweep-isolate-{pid}-{start_time_unix_secs}.scope")
}

fn process_in_isolation_scope(pid: u32, start_time_unix_secs: u64) -> bool {
    let cgroup_file = format!("/proc/{pid}/cgroup");
    let Ok(contents) = fs::read_to_string(cgroup_file) else { return false; };
    contents.contains(&isolation_unit_name(pid, start_time_unix_secs))
}

fn unified_cgroup_path(pid: u32) -> Option<String> {
    let contents = fs::read_to_string(format!("/proc/{pid}/cgroup")).ok()?;
    contents.lines().find_map(|line| line.strip_prefix("0::").map(str::to_owned))
}

fn isolation_scope_origin(unit: &str) -> Option<String> {
    let unit_path = unit
        .chars()
        .map(|character| match character {
            '-' => "_2d".to_owned(),
            '.' => "_2e".to_owned(),
            value if value.is_ascii_alphanumeric() || value == '_' => value.to_string(),
            value => format!("_{:02x}", value as u32),
        })
        .collect::<String>();
    let path = format!("/org/freedesktop/systemd1/unit/{unit_path}");
    let output = Command::new("busctl")
        .args([
            "--system", "get-property", "org.freedesktop.systemd1", &path,
            "org.freedesktop.systemd1.Unit", "Description",
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let description = String::from_utf8_lossy(&output.stdout);
    description.split_once("origin=")?.1.trim().trim_matches('"').split_whitespace().next().map(str::to_owned)
}

fn restore_process_cgroup(pid: u32, start_time_unix_secs: u64, origin_cgroup: &str) -> Result<(), String> {
    if !process_in_isolation_scope(pid, start_time_unix_secs) {
        return Err("The selected process is no longer in its Sys Sweep isolation scope.".to_owned());
    }
    let components = origin_cgroup.split('/').filter(|part| !part.is_empty()).collect::<Vec<_>>();
    let unit_index = components.iter().rposition(|component| {
        [".scope", ".service", ".slice"].iter().any(|suffix| component.ends_with(suffix))
    }).ok_or_else(|| "The original cgroup does not map to a systemd unit.".to_owned())?;
    let unit = components[unit_index];
    let subgroup = components.iter().skip(unit_index + 1).copied().collect::<Vec<_>>().join("/");
    if !unit.chars().all(|value| value.is_ascii_alphanumeric() || "_.@:-".contains(value))
        || !subgroup.chars().all(|value| value.is_ascii_alphanumeric() || "_./@:-".contains(value))
    {
        return Err("The original cgroup contains an unsupported systemd unit path.".to_owned());
    }
    let pid = pid.to_string();
    let args = [
        "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1",
        "org.freedesktop.systemd1.Manager", "AttachProcessesToUnit", "ssau",
        unit, &subgroup, "1", &pid,
    ];
    run_busctl(&args)
}

pub(crate) fn is_process_network_isolated(pid: u32, start_time_unix_secs: u64) -> bool {
    #[cfg(target_os = "linux")]
    {
        if !process_in_isolation_scope(pid, start_time_unix_secs) {
            return false;
        }
        let unit_path = isolation_unit_name(pid, start_time_unix_secs)
            .chars()
            .map(|character| match character {
                '-' => "_2d".to_owned(),
                '.' => "_2e".to_owned(),
                value if value.is_ascii_alphanumeric() || value == '_' => value.to_string(),
                value => format!("_{:02x}", value as u32),
            })
            .collect::<String>();
        let output = Command::new("busctl")
            .args([
                "--system", "get-property", "org.freedesktop.systemd1",
                &format!("/org/freedesktop/systemd1/unit/{unit_path}"),
                "org.freedesktop.systemd1.ResourceControl", "IPAddressDeny",
            ])
            .output();
        let Ok(output) = output else { return false; };
        if !output.status.success() {
            return false;
        }
        let property = String::from_utf8_lossy(&output.stdout);
        property.split_whitespace().nth(1).and_then(|count| count.parse::<usize>().ok()).unwrap_or(0) > 0
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (pid, start_time_unix_secs);
        false
    }
}

fn start_isolation_scope(unit: &str, pid: u32, origin_cgroup: &str) -> Result<(), String> {
    let pid = pid.to_string();
    let description = format!("Sys Sweep network isolation origin={origin_cgroup}");
    let args = [
        "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1",
        "org.freedesktop.systemd1.Manager", "StartTransientUnit",
        "ssa(sv)a(sa(sv))", unit, "fail", "2", "PIDs", "au", "1",
        &pid, "Description", "s", &description, "0",
    ];
    run_busctl(&args)
}

fn set_scope_network_deny(unit: &str, enabled: bool) -> Result<(), String> {
    let property = if enabled { "IPAddressDeny=any" } else { "IPAddressDeny=" };
    let output = Command::new("systemctl")
        .args(["set-property", "--runtime", unit, property])
        .output()
        .map_err(|error| format!("Could not run systemctl: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let error = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        if error.contains("AccessDenied") || error.to_lowercase().contains("permission denied") {
            Err("The system manager denied isolation. This operation requires administrator authorization on this host.".to_owned())
        } else if error.contains("IPAddressDeny") || error.to_lowercase().contains("not supported") {
            Err(format!("This host does not support systemd IP network filtering: {error}"))
        } else {
            Err(format!("The system manager could not change the network policy: {error}"))
        }
    }
}

fn run_busctl(args: &[&str]) -> Result<(), String> {
    let output = Command::new("busctl")
        .arg("--system")
        .args(args)
        .output()
        .map_err(|error| format!("Could not run systemd busctl: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let error = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        let message = if error.contains("AccessDenied") || error.to_lowercase().contains("permission denied") {
            "The system manager denied isolation. This operation requires administrator authorization on this host.".to_owned()
        } else if error.contains("IPAddressDeny") || error.contains("not supported") {
            format!("This host does not support systemd IP network filtering: {error}")
        } else if error.is_empty() {
            "The system manager could not apply process network isolation.".to_owned()
        } else {
            format!("The system manager could not apply process network isolation: {error}")
        };
        Err(message)
    }
}

fn action_response(stream: &mut TcpStream, code: u16, status: &'static str, message: &str) -> io::Result<()> {
    let body = serde_json::to_vec(&ActionResponse { status, message: message.to_owned() }).map_err(io::Error::other)?;
    let reason = if code == 202 { "Accepted" } else { "OK" };
    response_bytes(stream, code, reason, "application/json; charset=utf-8", &body)
}

fn action_error(stream: &mut TcpStream, code: u16, error_code: &'static str, message: &'static str) -> io::Result<()> {
    let body = serde_json::to_vec(&ApiError {
        error: ErrorDetail { code: error_code, message, retryable: code == 409 },
    }).map_err(io::Error::other)?;
    let reason = match code {
        400 => "Bad Request",
        403 => "Forbidden",
        409 => "Conflict",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        _ => "Error",
    };
    response_bytes(stream, code, reason, "application/json; charset=utf-8", &body)
}

fn action_error_owned(stream: &mut TcpStream, code: u16, error_code: &'static str, message: &str) -> io::Result<()> {
    let body = serde_json::to_vec(&ApiError {
        error: ErrorDetail { code: error_code, message, retryable: code == 409 },
    }).map_err(io::Error::other)?;
    let reason = match code {
        400 => "Bad Request",
        403 => "Forbidden",
        409 => "Conflict",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        _ => "Error",
    };
    response_bytes(stream, code, reason, "application/json; charset=utf-8", &body)
}

fn read_request(stream: &mut TcpStream) -> io::Result<Vec<u8>> {
    let mut request = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    while request.len() < MAX_REQUEST_BYTES {
        let read = stream.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        request.extend_from_slice(&chunk[..read]);
        if request.windows(4).any(|window| window == b"\r\n\r\n") {
            return Ok(request);
        }
    }
    Err(io::Error::new(io::ErrorKind::InvalidData, "HTTP request headers too large or incomplete"))
}

fn parse_request(request: &[u8]) -> Option<(&str, &str, &str, Option<&str>)> {
    let text = std::str::from_utf8(request).ok()?;
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split_whitespace();
    let method = first.next()?;
    let target = first.next()?;
    if first.next()? != "HTTP/1.1" {
        return None;
    }
    let mut host = None;
    let mut origin = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("host") {
                host = Some(value.trim());
            } else if name.eq_ignore_ascii_case("origin") {
                origin = Some(value.trim());
            }
        }
    }
    Some((method, target, host?, origin))
}

fn is_loopback_host(host: &str) -> bool {
    let host_name = host.split(':').next().unwrap_or_default();
    host_name.eq_ignore_ascii_case("localhost") || host_name == "127.0.0.1"
}

fn is_loopback_origin(origin: &str) -> bool {
    ["http://localhost", "http://127.0.0.1"]
        .iter()
        .any(|prefix| origin == *prefix || origin.strip_prefix(prefix).is_some_and(|tail| tail.starts_with(':')))
}

fn serve_snapshot(stream: &mut TcpStream, state: &SharedState, query: &str) -> io::Result<()> {
    let (snapshot, error) = {
        let (lock, _) = &**state;
        match lock.lock() {
            Ok(guard) => (guard.snapshot.clone(), guard.error.clone()),
            Err(_) => (None, Some("The daemon snapshot state is unavailable.".to_owned())),
        }
    };
    if let Some(message) = error.or_else(|| snapshot.is_none().then(|| "The daemon has not produced a process snapshot yet. Retry shortly.".to_owned())) {
            let body = serde_json::to_vec(&ApiError {
                error: ErrorDetail {
                    code: "sampling_unavailable",
                    message: &message,
                    retryable: true,
                },
            }).map_err(io::Error::other)?;
            response_bytes(stream, 503, "Service Unavailable", "application/json; charset=utf-8", &body)
    } else if let Some(snapshot) = snapshot {
        let response = filtered_snapshot(snapshot, query);
        let body = serde_json::to_vec(&response).map_err(io::Error::other)?;
        response_bytes(stream, 200, "OK", "application/json; charset=utf-8", &body)
    } else {
        response(stream, 503, "Service Unavailable", "text/plain", "Sampling unavailable\n")
    }
}

fn filtered_snapshot(snapshot: SystemSnapshot, query: &str) -> ApiSnapshot {
    let params = query_params(query);
    let search = params.get("search").map(|value| value.to_lowercase()).filter(|value| !value.is_empty());
    let categories = params.get("category")
        .map(|value| value.split(',').map(str::to_owned).collect::<std::collections::HashSet<_>>())
        .unwrap_or_default();
    let kernel_tasks = snapshot.kernel_task_count;
    let all_processes = snapshot.processes;
    let mut processes = all_processes.clone();
    let counts = Counts {
        total_visible: processes.len(),
        kernel_tasks,
        healthy: processes.iter().filter(|p| p.classification == ProcessClassification::Healthy).count(),
        zombie: processes.iter().filter(|p| p.classification == ProcessClassification::Zombie).count(),
        orphan: processes.iter().filter(|p| p.classification == ProcessClassification::Orphan).count(),
        suspected_leak: processes.iter().filter(|p| p.classification == ProcessClassification::SuspectedLeak).count(),
        rogue: 0,
    };
    if !categories.is_empty() {
        processes.retain(|process| categories.contains(&process.category));
    }
    if let Some(search) = search {
        let search_terms: Vec<&str> = match search.as_str() {
            "vscode" => vec!["code", "code-oss", "code-insiders"],
            "sys-sweep-daemon" => vec!["sys-sweep-daemon", "sys-sweep-daemo"],
            _ => vec![search.as_str()],
        };
        processes.retain(|process| {
            let name = process.name.to_lowercase();
            let executable_name = process.executable_name.to_lowercase();
            search_terms.iter().any(|term| name.contains(term) || executable_name.contains(term))
                || process.identity.pid.to_string().contains(&search)
        });
        let mut anomalies = processes.iter().filter(|process| process.classification != ProcessClassification::Healthy).cloned().collect::<Vec<_>>();
        let mut healthy = processes.into_iter().filter(|process| process.classification == ProcessClassification::Healthy).collect::<Vec<_>>();
        anomalies.sort_by(|left, right| {
            right.cpu_percent.partial_cmp(&left.cpu_percent).unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| right.memory_bytes.cmp(&left.memory_bytes))
                .then_with(|| left.identity.pid.cmp(&right.identity.pid))
        });
        healthy.sort_by(|left, right| {
            right.cpu_percent.partial_cmp(&left.cpu_percent).unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| right.memory_bytes.cmp(&left.memory_bytes))
                .then_with(|| left.identity.pid.cmp(&right.identity.pid))
        });
        anomalies.truncate(MAX_SEARCH_RESULTS.saturating_sub(DEFAULT_HEALTHY_LIMIT));
        healthy.truncate(DEFAULT_HEALTHY_LIMIT);
        anomalies.extend(healthy);
        processes = anomalies;
    } else {
        let mut anomalies = processes.iter().filter(|process| process.classification != ProcessClassification::Healthy).cloned().collect::<Vec<_>>();
        anomalies.sort_by(|left, right| right.cpu_percent.partial_cmp(&left.cpu_percent).unwrap_or(std::cmp::Ordering::Equal));
        let mut healthy = processes.into_iter().filter(|process| process.classification == ProcessClassification::Healthy).collect::<Vec<_>>();
        healthy.sort_by(|left, right| {
            right.cpu_percent.partial_cmp(&left.cpu_percent).unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| right.memory_bytes.cmp(&left.memory_bytes))
                .then_with(|| left.identity.pid.cmp(&right.identity.pid))
        });
        healthy.truncate(DEFAULT_HEALTHY_LIMIT);
        anomalies.extend(healthy);
        processes = anomalies;
    }

    ApiSnapshot {
        sampled_at_unix_secs: snapshot.sampled_at_unix_secs,
        host_os: snapshot.host_os,
        isolation_supported: cfg!(target_os = "linux") && env::var_os("SNAP").is_none(),
        uptime_secs: snapshot.uptime_secs,
        cpu_percent: snapshot.cpu_percent,
        total_memory_bytes: snapshot.total_memory_bytes,
        used_memory_bytes: snapshot.used_memory_bytes,
        counts,
        warnings: vec!["Only processes visible to this user and operating system are included; process visibility and field availability can vary by permissions."],
        processes,
    }
}

fn query_params(query: &str) -> std::collections::HashMap<String, String> {
    query.split('&').filter_map(|part| {
        let (key, value) = part.split_once('=')?;
        Some((url_decode(key)?, url_decode(value)?))
    }).collect()
}

fn url_decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => { decoded.push(b' '); index += 1; }
            b'%' if index + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).ok()?;
                decoded.push(u8::from_str_radix(hex, 16).ok()?);
                index += 3;
            }
            byte => { decoded.push(byte); index += 1; }
        }
    }
    String::from_utf8(decoded).ok()
}

fn serve_events(mut stream: TcpStream, state: SharedState, query: &str) -> io::Result<()> {
    let mut last_version = None;
    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\nX-Content-Type-Options: nosniff\r\n\r\n")?;
    stream.flush()?;
    loop {
        let (lock, changed) = &*state;
        let (version, snapshot, error, shutting_down) = {
            let guard = lock.lock().map_err(|_| io::Error::other("snapshot lock poisoned"))?;
            let guard = if last_version == Some(guard.version) {
                changed.wait_timeout(guard, Duration::from_secs(15)).map_err(|_| io::Error::other("snapshot lock poisoned"))?.0
            } else { guard };
            (guard.version, guard.snapshot.clone(), guard.error.clone(), guard.shutting_down)
        };
        if shutting_down {
            break;
        }
        if last_version != Some(version) {
            last_version = Some(version);
            if let Some(error) = error.as_ref() {
                let payload = serde_json::to_string(&ApiError {
                    error: ErrorDetail { code: "sampling_unavailable", message: error, retryable: true },
                }).map_err(io::Error::other)?;
                write!(stream, "event: sampling-error\ndata: {payload}\n\n")?;
                stream.flush()?;
            } else if let Some(snapshot) = snapshot {
                let payload = serde_json::to_string(&filtered_snapshot(snapshot, query)).map_err(io::Error::other)?;
                write!(stream, "event: snapshot\ndata: {payload}\n\n")?;
                stream.flush()?;
            }
        } else {
            write!(stream, ": keep-alive\n\n")?;
            stream.flush()?;
        }
    }
    Ok(())
}

fn serve_static(stream: &mut TcpStream, path: &str) -> io::Result<()> {
    let relative = if path == "/" { "index.html" } else { path.trim_start_matches('/') };
    let root = env::var_os("SYS_SWEEP_ASSET_DIR")
        .map(PathBuf::from)
        .or_else(|| env::var_os("SNAP").map(|snap_root| PathBuf::from(snap_root).join("share/sys-sweep")))
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap_or(Path::new("."))
                .to_path_buf()
        });
    let canonical_root = root.canonicalize()?;
    let file_path = canonical_root.join(relative).canonicalize();
    let Ok(file_path) = file_path else { return response(stream, 404, "Not Found", "text/plain", "Not found\n"); };
    if !file_path.starts_with(&canonical_root) || !file_path.is_file() {
        return response(stream, 404, "Not Found", "text/plain", "Not found\n");
    }
    let body = fs::read(&file_path)?;
    let content_type = match file_path.extension().and_then(|ext| ext.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("png") => "image/png",
        Some("ico") => "image/x-icon",
        Some("mp3") => "audio/mpeg",
        Some("js") => "text/javascript; charset=utf-8",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        _ => "application/octet-stream",
    };
    response_bytes(stream, 200, "OK", content_type, &body)
}

fn response(stream: &mut TcpStream, code: u16, reason: &str, content_type: &str, body: &str) -> io::Result<()> {
    response_bytes(stream, code, reason, content_type, body.as_bytes())
}

fn response_bytes(stream: &mut TcpStream, code: u16, reason: &str, content_type: &str, body: &[u8]) -> io::Result<()> {
    write!(stream, "HTTP/1.1 {code} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n\r\n", body.len())?;
    stream.write_all(body)?;
    stream.flush()
}
