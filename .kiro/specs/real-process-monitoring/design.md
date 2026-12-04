# Real Process Monitoring Design

## Scope and status

The daemon samples host process data and serves the dashboard and a local API.
Pass `--stdout` to use the earlier NDJSON output mode.

## Architecture

- **Rust daemon:** owns OS sampling, stable process identities, conservative
  classification, and the same-origin loopback API, including the single
  confirmed process-termination operation.
- **Dashboard:** connects to the local event stream on user request and presents
  connected, stale, disconnected, visibility-warning, and classification
  states. Disconnecting the dashboard does not stop the daemon. It must not
  infer process state from names.
- **Kiro Agent Hooks:** automate development tasks only. OS process events are
  handled by daemon logic, not by Kiro hooks.

## Sampling and classification

The daemon samples once per second by default. Process identity is the pair
`(pid, start_time_unix_secs)`; `sysinfo` reports start time in seconds since the
Unix epoch. The identity is retained across samples to avoid treating a reused
PID as the same process.

Each process record contains:

```json
{
  "identity": { "pid": 42, "start_time_unix_secs": 1700000000 },
  "name": "worker",
  "display_name": "gnome-shell (desktop shell)",
  "executable_name": "gnome-shell",
  "role_description": "GNOME desktop shell; manages the desktop interface, windows, workspaces, notifications, and compositing.",
  "category": "System",
  "parent_pid": 1,
  "cpu_percent": 12.5,
  "memory_bytes": 104857600,
  "os_status": "Run",
  "classification": "healthy",
  "classification_reason": "No configured anomaly was detected in the available process data."
}
```

## Stable process-role descriptions

Role descriptions explain what a program is generally for; they do not claim
to identify the exact operation it is performing at this moment. The daemon
should derive a role and card display name from the executable basename and
only the command-line flags needed to distinguish a known helper process. It
must not send raw command-line arguments to the dashboard because arguments
can contain private values. The dashboard should render the daemon-provided
role text and display name without embedding a process-role catalog in
`index.html`.

The runtime knowledge base is bundled in daemon/process-knowledge.json and
loaded locally by daemon/src/process_catalog.rs. Each reviewed entry stores
executable aliases, category, display name, stable role description, a
process-specific safety note, and a first-party or upstream documentation URL.
The daemon provides a conservative category-level safety note for recognized
processes without a specific entry. Catalog lookup uses local executable and
OS-reported names; it does not transmit telemetry or raw command-line
arguments. Argument-sensitive Electron roles continue to use the existing
allowlisted helper flags.

The Kiro process-catalog-curator agent may research and draft edits to the
JSON catalogue only. A human reviews source quality, descriptions, categories,
and safety guidance before shipping changes. The agent does not run in the
daemon or receive host process events.

Initial catalog entries:

| Executable and recognized arguments | Card display name | Stable role description |
| --- | --- | --- |
| `gnome-shell` | `gnome-shell (desktop shell)` | GNOME desktop shell; provides the desktop interface and manages window switching, workspaces, notifications, and compositing. |
| `gjs` | `gjs (GNOME JavaScript runtime)` | JavaScript runtime with bindings to GNOME libraries; can run GNOME applications, Shell extensions, and other JavaScript programs. The exact task depends on its script. See [GJS](https://gjs.guide/about/). |
| `agy` | `agy (Antigravity CLI)` | Google Antigravity's terminal client for coding-agent sessions; the process name alone does not identify its current task. See [Antigravity CLI](https://antigravity.google/docs/getting-started/). |
| `gst-launch-1.0` with `pipewiresrc`, `x264enc`, and `mp4mux` arguments | `gst-launch-1.0 (GStreamer pipeline)` | Captures desktop video from a PipeWire screen source and encodes it as H.264 in an MP4 recording. Other `gst-launch-1.0` commands are described as general GStreamer multimedia pipelines. |
| `Xwayland` / `xwayland` | `Xwayland (X server)` | Xwayland handles windows, drawing, and input for X11 applications. X11 applications are programs built for the X Window System; Xwayland translates their requests so they can run within a Wayland desktop session. |
| Kiro `--type=renderer` | `kiro (window)` | Kiro window renderer displays the IDE workbench and editor interface. |
| Kiro `--type=gpu-process` | `kiro (background service)` | Kiro graphics process handles hardware-accelerated drawing for the IDE. |
| Kiro `--type=utility` with network utility subtype | `kiro (background service)` | Kiro network service handles requests made by the IDE and its features. |
| Kiro `--type=utility` with `node.mojom.NodeService` subtype | `kiro (background service)` | Kiro Node.js service runs IDE background work, including extension-related services. |
| Other Kiro `--type=utility` or `--type=zygote` | `kiro (background service)` | Kiro background utility supports isolated IDE services and helper processes. |
| Kiro with no helper-process flag | `kiro (desktop IDE)` | Kiro desktop IDE is a VS Code-based development environment with agentic capabilities, including editor tools, project context, chat, specs, and steering. See [Kiro IDE documentation](https://kiro.dev/docs/ide/). |
| `dockerd` | `dockerd (background service)` | Docker daemon; manages Docker containers and related engine resources such as images, networks, and volumes, and serves Docker Engine API requests. See [Docker dockerd documentation](https://docs.docker.com/reference/cli/dockerd/). |
| `containerd` | `containerd (container runtime)` | Manages container lifecycle, including starting containers and managing their images and runtime tasks. |
| `containerd-shim*` | Executable name plus `(container supervisor)` | Keeps an individual container task connected to containerd while the container is running. |
| `runc` | `runc (container runtime)` | Creates and starts containers using the Open Container Initiative runtime specification. |
| `conmon` | `conmon (container monitor)` | Monitors a container process and manages its logs and exit status. |
| `docker-proxy*` | `docker-proxy (port forwarding service)` | Forwards traffic between host network ports and ports exposed by Docker containers. |
| `mongod` / `mongodb` | `mongodb (database server)` | MongoDB database server that stores and serves data for MongoDB applications. |
| `mongos` | `mongodb (cluster router)` | Routes application requests to the appropriate servers in a sharded MongoDB cluster. |
| `mongosh` | `mongosh (database shell)` | Connects to MongoDB deployments and runs database commands. |
| Chrome/Chromium with no `--type` argument | `chrome (browser)` | Browser process; manages browser windows, tabs, and application services. |
| Chrome/Chromium `--type=renderer` | `chrome (renderer)` | Browser renderer; processes web page content and runs page scripts. |
| Chrome/Chromium `--type=gpu-process` | `chrome (GPU service)` | Browser graphics process; handles hardware-accelerated drawing and video. |
| Chrome/Chromium `--type=utility` with network utility subtype | `chrome (network service)` | Browser network service; handles network requests for browser components and pages. |
| Other Chrome/Chromium `--type=utility` or `--type=zygote` | `chrome (background service)` | Browser background utility or process launcher. |
| VS Code `--type=renderer` | `vscode (window)` | Code editor window renderer; displays the editor interface and workbench. |
| VS Code `--type=utility`, `--type=gpu-process`, `--type=zygote`, or extension-host argument | `vscode (background service)` | Code editor background service; runs utility, graphics, process-launch, or extension-host work. |
| VS Code with no helper-process flag | `vscode (main process)` | Code editor main process; manages editor windows and application services. |
| `dconf-service` | `dconf-service (settings service)` | D-Bus-activated GNOME settings service that reads and writes desktop settings in the dconf database; it may start on demand. See [GNOME dconf documentation](https://help.gnome.org/system-admin-guide/dconf.html). |
| `dconf` | `dconf (settings tool)` | Command-line utility for reading and changing GNOME dconf settings. See [dconf overview](https://manpages.ubuntu.com/manpages/noble/man7/dconf.7.html). |
| `xournalpp` | `Xournal++ (notes app)` | Desktop note-taking application for handwritten notes, drawing, and PDF annotation. See [Xournal++](https://xournalpp.github.io/). |
| `xournal` | `Xournal (notes app)` | Desktop note-taking application for handwritten notes, drawing, and PDF annotation. |
| `systemd` | `systemd (background service)` | System or user service manager, selected using its visible `--user` flag. |
| `systemd-journald` | `systemd-journald (background service)` | System log service; collects and manages system and service logs. |
| `systemd-journal` | `systemd-journal (background service)` | Alias recognized as the systemd journal service; collects and manages system and service logs. |
| `systemd-logind` | `systemd-logind (background service)` | Tracks logged-in users and desktop sessions, and handles session and seat actions such as sleep or power requests. |
| `systemd-udevd` / `udevd` | Executable name plus `(background service)` | Device manager; receives kernel device events and manages device nodes and associated rules. |
| `dbus-daemon` / `dbus-broker` | Executable name plus `(background service)` | D-Bus message bus; routes local messages between desktop and system services. |
| `NetworkManager` | `NetworkManager (background service)` | Manages network devices and connections such as wired, Wi-Fi, and VPN links. |
| `systemd-resolved` | `systemd-resolved (background service)` | Local DNS and name-resolution service for applications and system components. |
| `polkitd` | `polkitd (background service)` | PolicyKit authorization service; checks whether a user or process may perform privileged actions. |
| `gdm`, `gdm3`, or `lightdm` | Executable name plus `(background service)` | Display manager; starts the graphical login screen and desktop session. |
| `pipewire`, `pipewire-pulse`, or `pulseaudio` | Executable name plus `(background service)` | Multimedia service that routes audio and video streams between applications and devices. |
| `wireplumber` | `wireplumber (background service)` | PipeWire session manager; applies desktop policy to audio and video devices and streams. |
| `thermald` | `thermald (thermal management service)` | Monitors processor temperature and coordinates supported cooling controls to help prevent overheating. |
| `ibus-daemon` / `ibus` | `ibus-daemon (input method service)` | Connects desktop applications to language input tools used to type and compose text. |
| `ibus-engine-*` | Executable name plus `(input method engine)` | Provides language-specific text entry and composition to desktop applications. |
| Other `ibus-*` helpers | Executable name plus `(input method helper)` | Supports IBus input methods, text entry, or related desktop integration. |
| `udisksd` | `udisksd (background service)` | Disk and storage service that exposes operations such as device discovery and mounting to desktop applications. |
| `upowerd` | `upowerd (background service)` | Power-device service; reports battery and power-source state to the desktop. |
| `gnome-keyring-daemon` | `gnome-keyring-daemon (background service)` | GNOME credentials service; stores and provides secrets such as passwords and keys to applications. |
| `xdg-desktop-portal` or `xdg-document-portal` | Executable name plus `(background service)` | Desktop integration service that provides applications with mediated access to desktop features and user-selected files. |
| `avahi-daemon` | `avahi-daemon (background service)` | Local network discovery service using mDNS/DNS-SD. |
| Python executable | Executable name | Python runtime; runs a script, module, or application. |
| `bash`, `zsh`, `fish`, or `sh` | Command-line shell; runs commands and scripts for a user or service. |

When no catalog rule matches, report that the role is unknown from available
process metadata. Do not guess a role from a truncated process name. Keep role
descriptions separate from CPU, memory, and anomaly evidence so a stable role
cannot be mistaken for live activity.

Process categories use conservative executable-name rules and allowlisted
helper flags. Known security, database, container, network/web, and operating
system services receive their matching toolbar category. Other executables use
the broad `App/Worker` category rather than being labeled `System` without
evidence. These categories are for navigation and do not affect anomaly
classification.

The classifier applies these rules in order:

1. `zombie` only when the OS status explicitly says zombie.
2. `orphan` only when the process and its parent were observed previously and
   the parent subsequently disappears while the child remains.
3. `suspected_leak` only after 30 samples spanning at least 29 seconds, with
   memory increasing in at least 80% of sample intervals and total resident
   memory growth meeting the greater of 64 MiB or 20% of the first sample. Once
   detected, the label remains until that process identity exits.
4. Otherwise, `healthy`, meaning only that no configured anomaly matched.

Classifications are evidence labels, not proof of malicious activity or a
memory leak. A process name is never sufficient to classify a process as rogue.
The tracker drops history after a process identity disappears. On Linux,
individual task/thread entries are filtered so each process leader is recorded
once.

## Local API contract

The local interface is:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/snapshot` | Return summary counts and anomalies plus a bounded buffer of up to 18 healthy candidates. `?search=...` searches visible processes (up to 100 records); `?category=...` filters records by category before applying the healthy candidate limit. |
| `GET` | `/api/v1/events` | Stream summary counts and category-filtered anomaly snapshots as SSE. |
| `POST` | `/api/v1/processes/terminate?pid=...&start_time_unix_secs=...` | After dashboard confirmation, terminate only the selected process identity; return confirmed, pending, or error status. |
| `POST` | `/api/v1/processes/isolate?pid=...&start_time_unix_secs=...` | After confirmation, place the selected Linux process in a systemd scope that denies IPv4 and IPv6 traffic; return confirmed or error status. |
| `POST` | `/api/v1/processes/release-isolation?pid=...&start_time_unix_secs=...` | After confirmation, clear the systemd network-deny policy for that process identity. |

Snapshot and event-stream operations are read-only. Process-control operations
require PID plus start time from the latest snapshot and recheck the live OS
process identity. Termination sends the platform termination signal without
requesting elevation. Linux network isolation uses the systemd system manager
and cgroup BPF; it may require administrator authorization, blocks IP traffic
but not Unix-domain sockets, and may not apply to sockets created before the
process entered the scope. Unsupported and denied operations are reported
explicitly. Terminating the daemon itself acknowledges the request before the
daemon stops and closes the stream. The server binds only to `127.0.0.1`,
rejects non-local hosts/origins, and has no wildcard CORS policy.

When no initial sample is available, the API returns:

```json
{
  "error": {
    "code": "sampling_unavailable",
    "message": "System process data could not be refreshed.",
    "retryable": true
  }
}
```

The snapshot includes a visibility warning because `sysinfo` does not report
field-level permission errors for all supported hosts. Its current APIs also
return numeric CPU and memory values without a separate availability bit; those
values must not be described as permission failures. A sampling error must be
surfaced, not replaced with an empty success response.

## Platform behavior

Windows, Linux, and macOS are the initial targets. `sysinfo` supplies portable
telemetry, but status values and visibility differ by OS and permissions.
Zombie state is only meaningful on systems that expose it. Orphan detection is
based on parent disappearance observed between samples; if the parent was never
visible, the child remains healthy under the configured rules because there is
not enough evidence to label it an orphan. The daemon will not request elevation
silently or claim equivalent fields when a platform cannot provide them.

## Dashboard behavior

The Connect button opens the SSE stream and Disconnect closes it. The dashboard
distinguishes live, stale, and disconnected data and displays the snapshot
visibility warning. It consumes server-provided classifications and reasons,
sorts by current CPU usage, and keys cards by PID plus start time. Healthy
processes are summarized and hidden by default; the API sends a bounded buffer
of up to 18 healthy candidates while the dashboard displays at most six. It
retains the displayed healthy process identities while they remain in that
buffer, so metric changes update their cards without repeatedly replacing
them. The chart remains visible after its first snapshot. Grouped bars use
identity-keyed SVG rows, so each CPU/memory pair stays attached to its process.
The first snapshot reveals the bars once; later samples transition their widths
from the previous values and move rows smoothly according to the combined
normalized CPU/memory ranking. Searching reveals at most 100 matches. Healthy process details omit
Repair & Patch and center the remaining action buttons. Kill requires explicit
confirmation and submits the selected PID plus start time. The daemon reports
confirmed termination, pending termination, denial, or stale identity; the UI
logs the corresponding outcome. Reaped process identities remain in the Crypt
across later snapshots and cannot reappear as active cards. Isolation and
Repair & Patch remain demo-only and must clearly log that no host-side change
occurred.

The toolbar Demo Mode control adds synthetic Rogue and Zombie examples only to
the dashboard's presentation data. Demo records use explicit demo identifiers,
are visibly marked, and are excluded from daemon state, snapshot counts, and
Health calculations. Their detail popups explain that they are simulated and
offer no process actions. Reset Demo removes the examples and logs that the host
was unchanged.

The Health percentage is the ratio of healthy user-space process leaders to
all visible user-space process leaders in the latest complete snapshot. It is
independent of the process cards currently rendered and excludes kernel tasks.
With no snapshot, the dashboard displays Health as unavailable.

## Epitaphs activity log

The Epitaphs console displays daemon status, timestamped demo action results,
and process termination outcomes. It logs confirmed exit separately from a
signal request that is still pending, permission denial, or failure. Repair
guidance remains advisory.

## Validation strategy

- Unit tests cover PID reuse, OS-reported zombies, observed parent exit, unknown
  parents, sustained memory growth, and isolated memory spikes.
- Integration checks validate NDJSON/API shapes and error states.
- CI should build and test on Windows, Linux, and macOS; a successful Linux
  build alone does not establish cross-platform support.
