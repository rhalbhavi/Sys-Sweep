---
inclusion: fileMatch
fileMatchPattern: ["daemon/**/*.rs", "daemon/Cargo.toml"]
---

# Rust Portability and Safety

- Keep sampling and classification read-only. Process control is limited to
  user-confirmed, PID-plus-start-time-checked termination and Linux network
  isolation through a systemd system scope. Do not add repair, patch, or other
  host-modification routes.
- Target Windows, Linux, and macOS. Prefer portable `sysinfo` APIs; isolate any
  unavoidable OS-specific behavior behind explicit platform checks and tests.
- Treat process status, parent visibility, and memory fields as platform- and
  permission-dependent. Missing information is unknown, not zero or healthy.
- Identify processes with both PID and `start_time_unix_secs`; never key
  long-lived sampling history by PID alone.
- Call a process a zombie only when the OS reports that state. Infer an orphan
  only from previously observed parent/child state. Do not label a process rogue
  from its name.
- Describe memory growth as a suspicion, not a diagnosis, and retain the
  evidence window and threshold in tests.
- Propagate sampling and serialization errors explicitly. Do not return an
  empty successful snapshot after a failed read.
- Avoid `unsafe` and shell interpreters for process control. The Linux network
  isolation adapter may invoke `busctl` with fixed arguments to call systemd's
  D-Bus API; it must not interpolate untrusted shell text. Add a dependency only
  when its portability and maintenance cost are justified.
