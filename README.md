<div align="center">
  
  ## Sys Sweep watches your system and hunts the rogues, leaks, zombies, and orphans.

</div>

## Read-only Rust sampler

The first daemon milestone samples system and process telemetry on Windows, Linux,
and macOS. It does not terminate, isolate, or modify processes. Each snapshot is
written as one JSON object per line (NDJSON), including process ID and start time
so a reused PID has a distinct identity.

Run it from the project root:

```sh
cargo run --manifest-path daemon/Cargo.toml
```

Snapshots are emitted once per second. To change the interval, pass a positive
number of milliseconds:

```sh
cargo run --manifest-path daemon/Cargo.toml -- --interval-ms 2000
```

The output includes each process's name, parent PID, CPU percentage, memory in
bytes, OS-reported status, and start time, as well as host CPU, memory, and uptime.
The dashboard still uses its existing sample data; connecting it to the daemon is
a later milestone.





Initially kept Spawn process buttons for testing.
<img width="374" height="89" alt="image" src="https://github.com/user-attachments/assets/d54edcb7-d46b-4ae1-8fd0-180e6c46720e" />

<img width="1446" height="900" alt="image" src="https://github.com/user-attachments/assets/0c282955-b576-4b1d-9a33-d0c8da39b6e9" />
