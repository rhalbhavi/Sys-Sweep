---
inclusion: always
---

# System Architecture

- The Rust daemon owns OS sampling and classification; the browser dashboard
  presents daemon-provided snapshots and must not invent process classifications.
- Keep process identity as PID plus Unix-epoch start time across the daemon/API/UI.
- The planned API is read-only, same-origin, and loopback-only. Do not add a
  remote listener, wildcard CORS, or process-control routes in the monitoring
  milestone.
- Report disconnected, stale, visibility-warning, and unsupported data states
  separately; never disguise them as an empty healthy process list.
- Classify processes with no configured anomaly as `healthy` only to mean that
  no configured rule matched. Summarize and omit these records by default; use
  bounded search or the Healthy filter to inspect a process.
- Keep Epitaphs action entries timestamped and tied to the process identity and
  confirmed outcome. Label simulated actions clearly and never claim an
  unconfirmed host-side effect.
- Keep runtime process-event handling inside the daemon. Kiro Agent Hooks are
  for development-session automation such as tests and validation.
