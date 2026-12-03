# Real Process Monitoring Requirements

## Goal

Replace sample process data with cautious, read-only host telemetry from the Rust
daemon. The daemon must not stop, isolate, or modify processes.

## Requirements

### 1. Supported hosts

1.1. WHEN the daemon runs on Windows, Linux, or macOS, THE SYSTEM SHALL emit
process and host snapshots using the capabilities available on that host.

1.2. WHEN an operating system does not expose a status or a field, THE SYSTEM
SHALL report that information as unavailable instead of inferring a value from a
process name.

1.3. WHEN process information is restricted by permissions, THE SYSTEM SHALL
continue sampling visible processes and include a visibility warning. It SHALL
NOT claim that the snapshot contains every host process.

### 2. Process identity and telemetry

2.1. WHEN a process is included in a snapshot, THE SYSTEM SHALL identify it by
both its PID and its start time in Unix-epoch seconds.

2.2. WHEN sampling succeeds, THE SYSTEM SHALL report the process name, parent
PID when available, CPU percentage, resident memory in bytes, and OS-reported
status.

2.3. WHEN sampling succeeds, THE SYSTEM SHALL report the host OS, sample time,
uptime, total memory, used memory, and aggregate CPU percentage.

2.4. THE SYSTEM SHALL preserve available telemetry when another field cannot be
read. It SHALL expose unavailable optional values as `null`; when the OS API
does not expose field-level permission errors, it SHALL state that limitation
in the snapshot warning.

### 3. Cautious classification

3.1. WHEN the operating system explicitly reports a process as a zombie, THE
SYSTEM SHALL classify it as `zombie`.

3.2. WHEN a process was observed with a parent in an earlier sample and that
parent later disappears while the child remains, THE SYSTEM SHALL classify the
child as `orphan` and explain that this is an observation, not proof of harm.

3.3. WHEN a process has fewer than five consecutive memory samples, has a
non-increasing sample, has less than four seconds between the first and last
sample, or does not exceed the growth threshold, THE SYSTEM SHALL NOT classify
it as a suspected memory leak.

3.4. WHEN a process grows on each of five consecutive samples over at least
four seconds and total resident-memory growth is at least the greater of 16 MiB
or 10% of the starting sample, THE SYSTEM SHALL label it `suspected_leak` and
describe the evidence as a signal to investigate, not a diagnosis.

3.5. THE SYSTEM SHALL NOT classify a process as rogue based only on its name.
Any future rogue classification SHALL require an explicit rule or user review.

3.6. WHEN no configured anomaly rule matches, THE SYSTEM SHALL classify the
process as `healthy`, meaning only that this monitor detected no configured
issue in the available data. The dashboard SHALL not present this label as a
guarantee that the process is safe or functioning correctly.

3.7. THE SYSTEM SHALL keep healthy processes in sampling and aggregate counts,
but SHALL omit their process records from default dashboard snapshots and
event-stream updates. A user search may return matching healthy records, with a
maximum of 100 results.

### 4. Local access and privacy

4.1. THE SYSTEM SHALL bind the HTTP API only to `127.0.0.1` and serve the
dashboard and API from the same origin.

4.2. THE SYSTEM SHALL NOT expose a remote listener, upload process data, or
persist snapshots by default.

4.3. THE SYSTEM SHALL expose read-only snapshot and event-stream operations
only. Process-control endpoints are out of scope for this feature.

4.4. WHEN the user selects Connect, THE DASHBOARD SHALL open the local event
stream and update live process data. WHEN the user selects Disconnect, THE
DASHBOARD SHALL close its event stream and clear live process cards without
stopping the daemon.

4.5. WHEN a later feature proposes a process-control endpoint, it SHALL define
confirmation, permission handling, identity revalidation, and platform support
before implementation.

### 5. Errors and recovery

5.1. WHEN a host-wide sampling operation fails, THE SYSTEM SHALL report an
explicit error and retry on the next sampling cycle when safe to do so.

5.2. WHEN only some process fields are unavailable, THE SYSTEM SHALL keep the
process record and report unavailable fields when the platform API exposes
that information. Otherwise, it SHALL include the platform visibility warning.

5.3. WHEN the dashboard cannot reach the daemon, THE SYSTEM SHALL show a clear
disconnected or stale-data state and SHALL NOT present old data as live.
