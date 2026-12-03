// --- System Sweep Daemon ---
// Samples host process and system telemetry and serves a local read-only dashboard/API.
// Pass --stdout to emit NDJSON instead. Process data is never uploaded or persisted.
// Run on the host for host-wide monitoring. In a container, it sees only the visible process namespace.

mod classification;
mod server;

use classification::{ClassificationTracker, ProcessClassification};
use serde::Serialize;
use std::env;
use std::error::Error;
use std::io::{self, Write};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use sysinfo::{Process, System, ThreadKind};

// JSON output shape (one object per line):
// {
//   "sampled_at_unix_secs": 1700000000,
//   "host_os": "linux",
//   "uptime_secs": 1000000,
//   "cpu_percent": 12.34,
//   "total_memory_bytes": 8000000000,
//   "used_memory_bytes": 4000000000,
//   "processes": [{
//     "identity": { "pid": 42, "start_time_unix_secs": 1700000000 },
//     "name": "worker",
//     "parent_pid": 1,
//     "cpu_percent": 12.5,
//     "memory_bytes": 104857600,
//     "os_status": "Run",
//     "classification": "healthy",
//     "classification_reason": "No configured anomaly was detected in the available process data."
//   }]
// }
#[derive(Clone, Debug, Hash, Serialize, PartialEq, Eq)]
pub(crate) struct ProcessIdentity {
    pub(crate) pid: u32,
    // sysinfo reports this in seconds since the Unix epoch; pairing it with PID
    // distinguishes a new process that reused an older PID.
    pub(crate) start_time_unix_secs: u64,
}

#[derive(Clone, Serialize)]
pub(crate) struct ProcessSnapshot {
    pub(crate) identity: ProcessIdentity,
    pub(crate) name: String,
    pub(crate) parent_pid: Option<u32>,
    pub(crate) cpu_percent: f32,
    pub(crate) memory_bytes: u64,
    pub(crate) os_status: String,
    pub(crate) classification: ProcessClassification,
    pub(crate) classification_reason: Option<String>,
}

#[derive(Clone, Serialize)]
pub(crate) struct SystemSnapshot {
    pub(crate) sampled_at_unix_secs: u64,
    pub(crate) host_os: &'static str,
    pub(crate) uptime_secs: u64,
    pub(crate) kernel_task_count: usize,
    pub(crate) cpu_percent: f32,
    pub(crate) total_memory_bytes: u64,
    pub(crate) used_memory_bytes: u64,
    pub(crate) processes: Vec<ProcessSnapshot>,
}

// Process Stats - Converts borrowed sysinfo data into owned fields for stable JSON serialization.
fn process_snapshot(pid: u32, process: &Process) -> ProcessSnapshot {
    ProcessSnapshot {
        identity: ProcessIdentity {
            pid,
            start_time_unix_secs: process.start_time(),
        },
        // Copy the borrowed name into the snapshot.
        name: process.name().to_owned(),
        // None means the parent PID was not available from the OS.
        parent_pid: process.parent().map(|parent| parent.as_u32()),
        // CPU usage can exceed 100% when a process uses multiple cores.
        cpu_percent: process.cpu_usage(),
        // Resident memory in bytes.
        memory_bytes: process.memory(),
        // OS status values and availability vary by platform.
        os_status: format!("{:?}", process.status()),
        classification: ProcessClassification::Healthy,
        classification_reason: Some("No configured anomaly was detected in the available process data.".to_owned()),
    }
}

pub(crate) fn snapshot(system: &System) -> Result<SystemSnapshot, Box<dyn Error>> {
    let sampled_at_unix_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_secs();
    let kernel_task_count = system
        .processes()
        .values()
        .filter(|process| process.thread_kind() == Some(ThreadKind::Kernel))
        .count();
    let mut processes = system
        .processes()
        .iter()
        // sysinfo exposes Linux tasks (threads) in the process map too. Keep
        // user-space process leaders, but omit user and kernel thread entries.
        .filter(|(_, process)| process.thread_kind().is_none())
        .map(|(pid, process)| process_snapshot(pid.as_u32(), process))
        .collect::<Vec<_>>();
    processes.sort_by_key(|process| process.identity.pid);

    Ok(SystemSnapshot {
        sampled_at_unix_secs,
        host_os: env::consts::OS,
        uptime_secs: System::uptime(),
        kernel_task_count,
        cpu_percent: system.global_cpu_info().cpu_usage(),
        total_memory_bytes: system.total_memory(),
        used_memory_bytes: system.used_memory(),
        processes,
    })
}

fn sample_interval(args: Vec<String>) -> Result<Duration, Box<dyn Error>> {
    let mut args = args.into_iter();
    match (args.next().as_deref(), args.next(), args.next()) {
        (None, None, None) => Ok(Duration::from_secs(1)),
        (Some(flag), Some(value), None) if flag == "--interval-ms" => {
            let milliseconds = value.parse::<u64>()?;
            if milliseconds == 0 {
                return Err("--interval-ms must be greater than zero".into());
            }
            Ok(Duration::from_millis(milliseconds))
        }
        _ => Err("usage: sys-sweep-daemon [--interval-ms <positive integer>] [--stdout]".into()),
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    let stdout_mode = args.iter().any(|arg| arg == "--stdout");
    let interval_args = args.into_iter().filter(|arg| arg != "--stdout").collect::<Vec<_>>();
    let interval = sample_interval(interval_args)?;
    if !stdout_mode {
        return server::run(interval);
    }
    let mut system = System::new_all();
    let mut classifier = ClassificationTracker::default();
    let stdout = io::stdout();
    let mut output = stdout.lock();

    loop {
        system.refresh_all();
        let mut current_snapshot = snapshot(&system)?;
        classifier.classify(&mut current_snapshot);
        serde_json::to_writer(&mut output, &current_snapshot)?;
        writeln!(output)?;
        output.flush()?;
        thread::sleep(interval);
    }
}

#[cfg(test)]
mod tests {
    use super::ProcessIdentity;

    #[test]
    fn process_identity_distinguishes_pid_reuse() {
        let original = ProcessIdentity {
            pid: 42,
            start_time_unix_secs: 1_700_000_000,
        };
        let reused_pid = ProcessIdentity {
            pid: 42,
            start_time_unix_secs: 1_700_000_001,
        };

        assert_ne!(original, reused_pid);
    }
}
