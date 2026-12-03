# Real Process Monitoring Design

## Scope and status

The daemon samples host process data and serves the dashboard and a local API.
Pass `--stdout` to use the earlier NDJSON output mode.

## Architecture

- **Rust daemon:** owns OS sampling, stable process identities, conservative
  classification, and the local read-only API.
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
  "executable_name": "gnome-shell",
  "role_description": "GNOME desktop shell; manages the desktop interface, windows, workspaces, notifications, and compositing.",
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
should derive a role from the executable basename and only the command-line
flags needed to distinguish a known helper process. It must not send raw
command-line arguments to the dashboard because arguments can contain private
values. The dashboard should render the daemon-provided role text without
embedding a process-role catalog in `index.html`.

Initial catalog entries:

| Executable and recognized arguments | Stable role description |
| --- | --- |
| `gnome-shell` | GNOME desktop shell; provides the desktop interface and manages window switching, workspaces, notifications, and compositing. |
| Chrome/Chromium `--type=renderer` | Browser renderer; processes web page content and runs page scripts. |
| Chrome/Chromium `--type=gpu-process` | Browser graphics process; handles hardware-accelerated drawing and video. |
| Chrome/Chromium `--type=utility` with network utility subtype | Browser network service; handles network requests for browser components and pages. |
| VS Code `--type=renderer` | Code editor window renderer; displays the editor interface and workbench. |
| VS Code `--type=utility` with `node.mojom.NodeService` subtype | Code editor Node.js service; runs extension-host or other editor background services. |
| `systemd` | System or user service manager, selected using its visible `--user` flag. |
| `systemd-journald` | System log service; collects and manages system and service logs. |
| `dbus-daemon` / `dbus-broker` | D-Bus message bus; routes local messages between desktop and system services. |
| Python executable | Python runtime; runs a script, module, or application. |
| `bash`, `zsh`, `fish`, or `sh` | Command-line shell; runs commands and scripts for a user or service. |

When no catalog rule matches, report that the role is unknown from available
process metadata. Do not guess a role from a truncated process name. Keep role
descriptions separate from CPU, memory, and anomaly evidence so a stable role
cannot be mistaken for live activity.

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
| `GET` | `/api/v1/snapshot` | Return summary counts and anomalies. `?search=...` searches visible processes (up to 100 records); `?include_healthy=true` adds the top 15 healthy processes. |
| `GET` | `/api/v1/events` | Stream summary counts and anomaly snapshots as SSE. |

Both operations are read-only. The daemon serves the dashboard and API from the
same origin, binds only to `127.0.0.1`, and rejects non-local hosts/origins.
There is no wildcard CORS policy. This feature adds no
`POST`, `PUT`, or `DELETE` process-control routes.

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
processes are summarized and hidden by default; the Healthy filter shows at most
15, and searching reveals at most 100 matches. Existing action controls remain
demo-only: they update only the dashboard and must clearly log that no host
process changed. No real process-control request reaches the daemon.

## Epitaphs activity log

The Epitaphs console displays daemon status and timestamped demo action results.
Future real action support must log daemon-confirmed outcomes, including
permission denial or failure; it must not log success when the request was only
submitted. Repair guidance remains advisory.

## Validation strategy

- Unit tests cover PID reuse, OS-reported zombies, observed parent exit, unknown
  parents, sustained memory growth, and isolated memory spikes.
- Integration checks validate NDJSON/API shapes and error states.
- CI should build and test on Windows, Linux, and macOS; a successful Linux
  build alone does not establish cross-platform support.
