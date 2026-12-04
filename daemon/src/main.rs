// --- System Sweep Daemon ---
// Samples host process and system telemetry and serves a local read-only dashboard/API.
// Pass --stdout to emit NDJSON instead. Process data is never uploaded or persisted.
// Run on the host for host-wide monitoring. In a container, it sees only the visible process namespace.

mod classification;
mod platform;
mod process_catalog;
mod server;

use classification::{ClassificationTracker, ProcessClassification};
use serde::Serialize;
use std::env;
use std::error::Error;
use std::io::{self, Write};
use std::path::Path;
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
//     "executable_name": "worker",
//     "role_description": "Role unknown from available process metadata.",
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
    pub(crate) is_isolated: bool,
    pub(crate) safety_note: String,
    pub(crate) name: String,
    pub(crate) display_name: String,
    pub(crate) executable_name: String,
    pub(crate) role_description: String,
    pub(crate) category: String,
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
    let executable_name = process
        .exe()
        .and_then(Path::file_name)
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| process.name().to_owned());
    let knowledge = process_catalog::lookup(&executable_name, process.name(), env::consts::OS);
    let role_description = knowledge
        .map(|entry| entry.description.clone())
        .unwrap_or_else(|| describe_process_role(&executable_name, process.name(), process.cmd()));
    let display_name = knowledge
        .map(|entry| entry.display_name.clone())
        .unwrap_or_else(|| display_process_name(process.name(), &executable_name, process.cmd()));
    let category = knowledge
        .map(|entry| entry.category.clone())
        .unwrap_or_else(|| classify_process_category(&executable_name, process.cmd()).to_owned());
    let safety_note = knowledge
        .map(|entry| entry.safety_note.clone())
        .unwrap_or_else(|| process_catalog::default_safety_note(&category).to_owned());

    ProcessSnapshot {
        identity: ProcessIdentity {
            pid,
            start_time_unix_secs: process.start_time(),
        },
        is_isolated: crate::server::is_process_network_isolated(pid, process.start_time()),
        safety_note,
        // Copy the borrowed name into the snapshot.
        name: process.name().to_owned(),
        display_name,
        executable_name,
        role_description,
        category,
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

fn classify_process_category(executable_name: &str, args: &[String]) -> &'static str {
    let normalized_name = executable_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(executable_name)
        .to_ascii_lowercase();
    let name = normalized_name.strip_suffix(".exe").unwrap_or(&normalized_name);

    if let Some(knowledge) =
        process_catalog::lookup(executable_name, "", env::consts::OS)
    {
        return knowledge.category.as_str();
    }
    if let Some(category) = platform::classify_process_category(name, args) {
        return category;
    }

    if matches!(name,
        "polkitd" | "gnome-keyring-daemon" | "sudo" | "su" | "auditd" | "fail2ban-server" | "clamd" |
        "freshclam" | "ufw" | "firewalld" | "apparmor_parser" | "usbguard-daemon"
    ) || name.starts_with("clamav-") {
        return "Security";
    }

    if matches!(name,
        "postgres" | "postmaster" | "mysqld" | "mariadbd" | "mongod" | "mongodb" |
        "mongos" | "mongosh" | "redis-server" | "memcached" | "couchdb" | "influxd" |
        "clickhouse-server" | "cockroach"
    ) {
        return "Database";
    }

    if matches!(name,
        "dockerd" | "containerd" | "containerd-shim" | "podman" | "conmon" |
        "runc" | "crio" | "kubelet" | "kube-proxy" | "buildkitd"
    ) || name.starts_with("containerd-shim-") || name.starts_with("docker-proxy") {
        return "Container";
    }

    if matches!(name,
        "chrome" | "chromium" | "chromium-browser" | "google-chrome" |
        "google-chrome-stable" | "firefox" | "firefox-esr" | "brave" |
        "brave-browser" | "msedge" | "microsoft-edge" | "opera" | "vivaldi" |
        "nginx" | "apache2" | "httpd" | "caddy" | "lighttpd" | "haproxy" |
        "sshd" | "ssh" | "curl" | "wget" | "networkmanager" |
        "wpa_supplicant" | "systemd-resolved" | "systemd-networkd" |
        "avahi-daemon" | "dnsmasq" | "uvicorn"
    ) || has_option_value(args, "-m", "uvicorn") || (matches!(name, "code" | "code-oss" | "code-insiders")
        && has_option_value(args, "--utility-sub-type", "network.mojom.NetworkService")) {
        return "Net/Web";
    }

    if matches!(name,
        "systemd" | "systemd-journal" | "systemd-journald" | "systemd-logind" | "systemd-udevd" |
        "dbus-daemon" | "dbus-broker" | "dbus-broker-launch" | "init" | "udevd" |
        "dconf-service" |
        "cron" | "crond" | "rsyslogd" | "gdm" | "gdm3" | "lightdm" |
        "gnome-shell" | "xorg" | "xwayland" | "pulseaudio" | "pipewire" | "pipewire-pulse" |
        "thermald" | "ibus" | "ibus-daemon" |
        "wireplumber" | "upowerd" | "udisksd" | "xdg-desktop-portal" |
        "xdg-document-portal"
    ) || name.starts_with("ibus-") {
        return "System";
    }

    "App/Worker"
}

fn describe_process_role(executable_name: &str, process_name: &str, args: &[String]) -> String {
    let normalized_name = executable_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(executable_name)
        .to_ascii_lowercase();
    let normalized_name = normalized_name.strip_suffix(".exe").unwrap_or(&normalized_name);

    if normalized_name == "gst-launch-1.0" {
        if args.iter().any(|arg| arg == "pipewiresrc")
            && args.iter().any(|arg| arg == "x264enc")
            && args.iter().any(|arg| arg == "mp4mux")
        {
            return "This GStreamer pipeline captures desktop video from a PipeWire screen source and encodes it as H.264 in an MP4 recording.".to_owned();
        }
        return "GStreamer pipeline launcher that runs multimedia tasks such as audio or video capture, playback, and conversion.".to_owned();
    }

    let normalized_process_name = process_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(process_name)
        .to_ascii_lowercase();
    let normalized_process_name = normalized_process_name.strip_suffix(".exe").unwrap_or(&normalized_process_name);

    if let Some(knowledge) =
        process_catalog::lookup(executable_name, process_name, env::consts::OS)
    {
        return knowledge.description.clone();
    }
    if let Some(description) = platform::describe_process_role(
        normalized_name,
        normalized_process_name,
        args,
    ) {
        return description;
    }
    let is_agy_command = args.iter().any(|arg| {
        arg.rsplit(['/', '\\'])
            .next()
            .is_some_and(|part| part.eq_ignore_ascii_case("agy"))
    });

    if normalized_name == "gjs" || normalized_process_name == "gjs" {
        return "GJS (GNOME JavaScript) is a JavaScript runtime with bindings to GNOME libraries. It can run GNOME applications, Shell extensions, and other JavaScript programs; the exact task depends on the script it was started with.".to_owned();
    }
    if normalized_name == "agy" || normalized_process_name == "agy" || is_agy_command {
        return "agy is the Google Antigravity command-line client for running terminal-based coding-agent sessions. It can work with project files and commands; the exact session or task is not available from the process name alone.".to_owned();
    }

    if normalized_name.starts_with("codex") {
        return "OpenAI Codex coding agent works with a software project to read, write, review, and run code-related tasks.".to_owned();
    }
    if normalized_name.starts_with("copilot") {
        return "GitHub Copilot coding assistant can suggest code, answer questions about a project, and help carry out coding tasks.".to_owned();
    }
    if normalized_name == "uvicorn" || has_option_value(args, "-m", "uvicorn") {
        return "Uvicorn is a Python ASGI server that runs an application and handles its web requests.".to_owned();
    }

    if normalized_name == "gnome-shell" {
        return "GNOME Shell provides the desktop interface, including window management, workspaces, notifications, and compositing.".to_owned();
    }
    if normalized_name == "xwayland" {
        return "Xwayland is an X server that handles windows, drawing, and input for X11 applications. X11 applications are programs built for the X Window System; Xwayland translates their requests so they can run within a Wayland desktop session.".to_owned();
    }
    if normalized_name == "thermald" {
        return "Thermald monitors processor temperature and coordinates supported cooling controls to help prevent overheating.".to_owned();
    }
    if normalized_name == "ibus-daemon" || normalized_name == "ibus" {
        return "IBus is a desktop input-method service. It connects applications to language input tools used to type and compose text, including for languages that need specialized keyboards or composition.".to_owned();
    }
    if normalized_name.starts_with("ibus-engine-") {
        return "An IBus input-method engine that provides language-specific text entry and composition to desktop applications.".to_owned();
    }
    if normalized_name.starts_with("ibus-") {
        return "An IBus desktop helper that supports input methods, text entry, or related desktop integration.".to_owned();
    }
    if matches!(normalized_name, "mongod" | "mongodb") {
        return "MongoDB database server that stores and serves data for MongoDB applications.".to_owned();
    }
    if normalized_name == "mongos" {
        return "MongoDB router that directs application requests to the appropriate servers in a sharded cluster.".to_owned();
    }
    if normalized_name == "mongosh" {
        return "MongoDB shell used to connect to MongoDB deployments and run database commands.".to_owned();
    }
    if normalized_name == "containerd" {
        return "Containerd manages the lifecycle of containers, including starting them and managing their images and runtime tasks.".to_owned();
    }
    if normalized_name.starts_with("containerd-shim") {
        return "Containerd shim keeps a container task connected to containerd while the container is running.".to_owned();
    }
    if normalized_name == "runc" {
        return "Runc creates and starts containers using the Open Container Initiative runtime specification.".to_owned();
    }
    if normalized_name == "conmon" {
        return "Conmon monitors a container process and manages its logs and exit status.".to_owned();
    }
    if normalized_name.starts_with("docker-proxy") {
        return "Docker proxy forwards traffic between host network ports and ports exposed by Docker containers.".to_owned();
    }
    if matches!(normalized_name, "kiro" | "kiro-ide") {
        if has_option_value(args, "--type", "renderer") {
            return "Kiro window renderer displays the IDE workbench and editor interface.".to_owned();
        }
        if has_option_value(args, "--type", "gpu-process") {
            return "Kiro graphics process handles hardware-accelerated drawing for the IDE.".to_owned();
        }
        if has_option_value(args, "--utility-sub-type", "network.mojom.NetworkService") {
            return "Kiro network service handles requests made by the IDE and its features.".to_owned();
        }
        if has_option_value(args, "--utility-sub-type", "node.mojom.NodeService") {
            return "Kiro Node.js service runs IDE background work, including extension-related services.".to_owned();
        }
        if has_option_value(args, "--type", "utility") || has_option_value(args, "--type", "zygote") {
            return "Kiro background utility supports isolated IDE services and helper processes.".to_owned();
        }
        return "Kiro desktop IDE is a VS Code-based development environment with agentic coding features, including editor tools, project context, chat, and spec-driven workflows.".to_owned();
    }
    if normalized_name == "dockerd" {
        return "Docker daemon manages Docker containers and related engine resources such as images, networks, and volumes, and serves Docker Engine API requests.".to_owned();
    }
    if normalized_name == "dconf-service" {
        return "D-Bus-activated GNOME settings service that reads and writes desktop settings in the dconf database; it may start on demand when an application accesses settings.".to_owned();
    }
    if normalized_name == "dconf" {
        return "Command-line utility for reading and changing GNOME dconf settings.".to_owned();
    }

    let system_service_role = match normalized_name {
        "systemd-logind" => Some("Tracks logged-in users and desktop sessions, and handles session and seat actions such as sleep or power requests."),
        "systemd-udevd" | "udevd" => Some("Device manager that receives kernel device events and manages device nodes and associated rules."),
        "networkmanager" => Some("Manages network devices and connections such as wired, Wi-Fi, and VPN links."),
        "systemd-resolved" => Some("Local DNS and name-resolution service for applications and system components."),
        "polkitd" => Some("PolicyKit authorization service that checks whether a user or process may perform privileged actions."),
        "gdm" | "gdm3" | "lightdm" => Some("Display manager that starts the graphical login screen and desktop session."),
        "xwayland" => Some("Xwayland is an X server that handles windows, drawing, and input for X11 applications. X11 applications are programs built for the X Window System; Xwayland translates their requests so they can run within a Wayland desktop session."),
        "pipewire" | "pipewire-pulse" | "pulseaudio" => Some("Multimedia service that routes audio and video streams between applications and devices."),
        "wireplumber" => Some("PipeWire session manager that applies desktop policy to audio and video devices and streams."),
        "udisksd" => Some("Disk and storage service that provides device discovery and mounting operations to desktop applications."),
        "upowerd" => Some("Power-device service that reports battery and power-source state to the desktop."),
        "gnome-keyring-daemon" => Some("GNOME credentials service that stores and provides secrets such as passwords and keys to applications."),
        "xdg-desktop-portal" | "xdg-document-portal" => Some("Desktop integration service that provides applications with mediated access to desktop features and user-selected files."),
        "avahi-daemon" => Some("Local network discovery service using mDNS and DNS-SD."),
        "dbus-broker-launch" => Some("D-Bus message-bus launcher that starts the broker used for local communication between services."),
        _ => None,
    };
    if let Some(description) = system_service_role {
        return description.to_owned();
    }

    let is_chromium = matches!(
        normalized_name,
        "chrome" | "chromium" | "chromium-browser" | "google-chrome" | "google-chrome-stable"
    );
    let is_vscode = matches!(normalized_name, "code" | "code-oss" | "code-insiders");

    if is_chromium || is_vscode {
        let app = if is_vscode { "Visual Studio Code" } else { "Chrome/Chromium" };
        if has_option_value(args, "--type", "renderer") {
            return if is_vscode {
                "Visual Studio Code window renderer displays the editor interface and workbench.".to_owned()
            } else {
                "Chrome/Chromium renderer processes web page content and runs page scripts.".to_owned()
            };
        }
        if has_option_value(args, "--type", "gpu-process") {
            return format!("{app} graphics process handles hardware-accelerated drawing and video.");
        }
        if has_option_value(args, "--type", "zygote") {
            return format!("{app} process launcher starts isolated helper processes.");
        }
        if has_option_value(args, "--type", "utility") {
            if has_option_value(args, "--utility-sub-type", "network.mojom.NetworkService") {
                return format!("{app} network service handles network requests for browser components and pages.");
            }
            if is_vscode && has_option_value(args, "--utility-sub-type", "node.mojom.NodeService") {
                return "Visual Studio Code Node.js service runs editor background services, including extension-related services.".to_owned();
            }
            return format!("{app} utility process provides a background service for the application.");
        }
        return if is_vscode {
            "Visual Studio Code is a source-code editor; this process manages editor windows or application services.".to_owned()
        } else {
            "Chrome/Chromium is a web browser; this process manages browser windows, tabs, or application services.".to_owned()
        };
    }

    match normalized_name {
        "systemd" if has_argument(args, "--user") => "systemd manages services in the current user session.".to_owned(),
        "systemd" => "systemd manages system services and startup tasks.".to_owned(),
        "systemd-journal" | "systemd-journald" => "systemd-journald collects and manages system and service logs.".to_owned(),
        "xournalpp" => "Xournal++ is a desktop note-taking application for handwritten notes, drawing, and PDF annotation.".to_owned(),
        "xournal" => "Xournal is a desktop note-taking application for handwritten notes, drawing, and PDF annotation.".to_owned(),
        "dbus-daemon" | "dbus-broker" => "The D-Bus message bus routes local messages between desktop and system services.".to_owned(),
        name if name.starts_with("python") => "Python runs a script, module, or application.".to_owned(),
        "bash" | "zsh" | "fish" | "sh" => "This command-line shell runs commands and scripts for a user or service.".to_owned(),
        _ => "Role unknown from available process metadata.".to_owned(),
    }
}

fn has_argument(args: &[String], expected: &str) -> bool {
    args.iter().any(|arg| arg == expected)
}

fn has_option_value(args: &[String], option: &str, value: &str) -> bool {
    let combined = format!("{option}={value}");
    args.iter().enumerate().any(|(index, arg)| {
        arg == &combined || (arg == option && args.get(index + 1).is_some_and(|next| next == value))
    })
}

fn display_process_name(os_name: &str, executable_name: &str, args: &[String]) -> String {
    let normalized_name = executable_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(executable_name)
        .to_ascii_lowercase();
    let normalized_name = normalized_name.strip_suffix(".exe").unwrap_or(&normalized_name);
    let normalized_os_name = os_name.to_ascii_lowercase();
    if let Some(knowledge) =
        process_catalog::lookup(executable_name, os_name, env::consts::OS)
    {
        return knowledge.display_name.clone();
    }
    if let Some(display_name) =
        platform::display_process_name(&normalized_name, &normalized_os_name, args)
    {
        return display_name;
    }
    let is_agy_command = args.iter().any(|arg| {
        arg.rsplit(['/', '\\'])
            .next()
            .is_some_and(|part| part.eq_ignore_ascii_case("agy"))
    });

    if normalized_name == "gst-launch-1.0" || normalized_os_name == "gst-launch-1.0" {
        return "gst-launch-1.0 (GStreamer pipeline)".to_owned();
    }
    if normalized_name == "gjs" || normalized_os_name == "gjs" {
        return "gjs (GNOME JavaScript runtime)".to_owned();
    }
    if normalized_name == "agy" || normalized_os_name == "agy" || is_agy_command {
        return "agy (Antigravity CLI)".to_owned();
    }

    if normalized_name.starts_with("codex") {
        return "codex (coding agent)".to_owned();
    }
    if normalized_name.starts_with("copilot") {
        return "copilot (coding assistant)".to_owned();
    }
    if normalized_name == "uvicorn" || has_option_value(args, "-m", "uvicorn") {
        return "uvicorn (ASGI server)".to_owned();
    }

    if normalized_name == "gnome-shell" {
        return "gnome-shell (desktop shell)".to_owned();
    }
    if normalized_name == "xwayland" {
        return "Xwayland (X server)".to_owned();
    }
    if normalized_name == "dockerd" {
        return "dockerd (background service)".to_owned();
    }
    if normalized_name == "xournalpp" {
        return "Xournal++ (notes app)".to_owned();
    }
    if normalized_name == "xournal" {
        return "Xournal (notes app)".to_owned();
    }
    if normalized_name == "containerd" {
        return "containerd (container runtime)".to_owned();
    }
    if normalized_name.starts_with("containerd-shim") {
        return format!("{normalized_name} (container supervisor)");
    }
    if normalized_name == "runc" {
        return "runc (container runtime)".to_owned();
    }
    if normalized_name == "conmon" {
        return "conmon (container monitor)".to_owned();
    }
    if normalized_name.starts_with("docker-proxy") {
        return "docker-proxy (port forwarding service)".to_owned();
    }
    if matches!(normalized_name, "mongod" | "mongodb") {
        return "mongodb (database server)".to_owned();
    }
    if normalized_name == "mongos" {
        return "mongodb (cluster router)".to_owned();
    }
    if normalized_name == "mongosh" {
        return "mongosh (database shell)".to_owned();
    }
    if normalized_name == "thermald" {
        return "thermald (thermal management service)".to_owned();
    }
    if normalized_name == "ibus-daemon" || normalized_name == "ibus" {
        return "ibus-daemon (input method service)".to_owned();
    }
    if normalized_name.starts_with("ibus-engine-") {
        return format!("{normalized_name} (input method engine)");
    }
    if normalized_name.starts_with("ibus-") {
        return format!("{normalized_name} (input method helper)");
    }
    if matches!(normalized_name, "dconf-service") {
        return "dconf-service (settings service)".to_owned();
    }
    if normalized_name == "dconf" {
        return "dconf (settings tool)".to_owned();
    }
    if matches!(normalized_name, "sys-sweep-daemo" | "sys-sweep-daemon") {
        return "sys-sweep-daemon (background service)".to_owned();
    }
    if matches!(normalized_name,
        "systemd" | "systemd-journal" | "systemd-journald" | "systemd-logind" | "systemd-udevd" |
        "dbus-daemon" | "dbus-broker" | "dbus-broker-launch"
    ) {
        return format!("{normalized_name} (background service)");
    }
    if matches!(normalized_name,
        "networkmanager" | "systemd-resolved" | "polkitd" | "gdm" | "gdm3" | "lightdm" |
        "pipewire" | "pipewire-pulse" | "pulseaudio" | "wireplumber" | "xwayland" | "udisksd" | "upowerd" |
        "gnome-keyring-daemon" | "xdg-desktop-portal" | "xdg-document-portal" | "avahi-daemon" |
        "udevd"
    ) {
        if normalized_name == "networkmanager" {
            return "NetworkManager (background service)".to_owned();
        }
        return format!("{normalized_name} (background service)");
    }

    if matches!(normalized_name, "kiro" | "kiro-ide") {
        if has_option_value(args, "--type", "renderer") {
            return "kiro (window)".to_owned();
        }
        if has_option_value(args, "--type", "utility")
            || has_option_value(args, "--type", "gpu-process")
            || has_option_value(args, "--type", "zygote")
            || has_option_value(args, "--utility-sub-type", "node.mojom.NodeService")
            || args.iter().any(|arg| arg.contains("extensionHost") || arg.contains("extension-host"))
        {
            return "kiro (background service)".to_owned();
        }
        return "kiro (desktop IDE)".to_owned();
    }

    let is_vscode = matches!(normalized_name, "code" | "code-oss" | "code-insiders");
    let is_chrome = matches!(
        normalized_name,
        "chrome" | "chromium" | "chromium-browser" | "google-chrome" | "google-chrome-stable"
    );

    if is_vscode {
        let role = if has_option_value(args, "--type", "renderer") {
            "window"
        } else if has_option_value(args, "--type", "utility")
            || has_option_value(args, "--type", "gpu-process")
            || has_option_value(args, "--type", "zygote")
            || has_argument(args, "--ms-enable-electron-run-as-node")
            || args.iter().any(|arg| arg.contains("extensionHost") || arg.contains("extension-host"))
        {
            "background service"
        } else {
            "main process"
        };
        return format!("vscode ({role})");
    }

    if is_chrome {
        let role = if has_option_value(args, "--type", "renderer") {
            "renderer"
        } else if has_option_value(args, "--type", "gpu-process") {
            "GPU service"
        } else if has_option_value(args, "--utility-sub-type", "network.mojom.NetworkService") {
            "network service"
        } else if has_option_value(args, "--type", "utility") || has_option_value(args, "--type", "zygote") {
            "background service"
        } else {
            "browser"
        };
        return format!("chrome ({role})");
    }

    os_name.to_owned()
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
