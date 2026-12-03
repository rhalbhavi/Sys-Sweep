<div align="center">
  ## Sys Sweep watches your system and hunts the rogues, leaks, zombies, and orphans.
</div>

## Live read-only monitor

The Rust daemon samples host processes without terminating, isolating, or
modifying them. By default it serves this dashboard and a local API at
`http://127.0.0.1:8765`.

On Ubuntu, open `Sys Sweep.desktop` from the project folder to build and start
the daemon and open the dashboard without entering terminal commands. Then use
the **CONNECT** button beside the app name. Click **DISCONNECT** to stop the
dashboard's live stream; the daemon keeps running until its launcher closes.
Rust/Cargo and `curl` are needed for the first launch. The launcher log is
written to `~/.local/state/sys-sweep/launcher.log`.

The loopback-only API provides:

- `GET /api/v1/snapshot`: aggregate counts and anomaly records. Add
  `?include_healthy=true` for anomalies plus the top 15 healthy processes, or
  `?search=<text>` to find up to 100 visible processes by name or PID.
- `GET /api/v1/events`: a server-sent event stream with aggregate counts and
  anomalies. Healthy process records are omitted unless requested.

Healthy means no configured anomaly rule matched the available data; it is not
a guarantee that a process is safe or working correctly. Healthy records are
sampled and counted but hidden from the default process cards. The toolbar keeps
the Healthy filter and search for inspecting them. Rogue count remains zero
until explicit rogue-detection rules exist.

Snapshots update once per second. To run the daemon manually or change the
sampling interval, use:

```sh
cargo run --manifest-path daemon/Cargo.toml -- --interval-ms 2000
```

For NDJSON on stdout instead of the dashboard server, add `--stdout`. Process
identity includes both PID and start time. Zombie state requires an OS-reported
zombie status. Orphan state requires a previously observed parent to disappear
while the child remains. A suspected leak requires five increasing samples over
at least four seconds and growth of at least 16 MiB or 10% of the starting
sample, whichever is greater. These are investigation signals, not diagnoses.

The API warns that the OS or current user may limit process visibility.
`sysinfo` does not expose field-level permission errors on every supported host,
so the daemon cannot identify every missing process or permission-limited
field. Windows and macOS builds still need verification.

Initially kept Spawn process buttons for testing.
<img width="374" height="89" alt="image" src="https://github.com/user-attachments/assets/d54edcb7-d46b-4ae1-8fd0-180e6c46720e" />

<img width="1446" height="900" alt="image" src="https://github.com/user-attachments/assets/0c282955-b576-4b1d-9a33-d0c8da39b6e9" />
