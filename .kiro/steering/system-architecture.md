---
inclusion: always
---

# System Architecture

- The Rust daemon owns OS sampling and classification; the browser dashboard
  presents daemon-provided snapshots and must not invent process classifications.
- Keep reviewed process aliases, categories, role descriptions, display names,
  source URLs, and safety notes in the daemon's bundled
  daemon/process-knowledge.json; document the schema and review policy in the
  monitoring spec. Keep argument-sensitive main, renderer, and background
  service variants in daemon logic using only allowlisted flags. The dashboard
  renders daemon-provided metadata generically. Never send raw command-line
  arguments to the dashboard. Do not claim a role description identifies the
  exact operation currently occurring.
- Include well-known foundational OS and desktop services in that catalog,
  including settings (`dconf`/`dconf-service`), session and device management,
  IPC, networking, authorization, login, audio/media, storage, power, and
  desktop credential services. Keep descriptions stable and conservative;
  distinguish on-demand services from services that are normally long-running
  where that behavior is known.
- Keep process identity as PID plus Unix-epoch start time across the daemon/API/UI.
- The API is same-origin and loopback-only. Snapshot and event routes are
  read-only. Process termination and Linux IP network isolation use confirmed,
  PID-plus-start-time-checked local routes. Network isolation requires a
  systemd system scope and cgroup BPF support, and must report denied or
  unsupported operation without claiming success. Do not add a remote listener
  or wildcard CORS.
- Report disconnected, stale, visibility-warning, and unsupported data states
  separately; never disguise them as an empty healthy process list.
- Disconnect closes the dashboard event stream and clears its live records;
  the local daemon keeps sampling and serving the dashboard so the user can
  reconnect. Do not describe dashboard disconnection as daemon shutdown.
- Calculate Health from aggregate counts in the full snapshot as healthy
  process leaders divided by total visible process leaders; omit cards and
  kernel tasks do not change this ratio.
- Classify processes with no configured anomaly as `healthy` only to mean that
  no configured rule matched. Summarize and omit these records by default; use
  bounded search or the Healthy filter to inspect a process.
- Keep Demo Mode synthetic process examples in dashboard presentation state
  only. Never merge them into daemon snapshots or host counts. Demo actions may
  update synthetic state but must never call process-control routes; use
  non-PID demo identifiers.
- Keep Epitaphs action entries timestamped and tied to the process identity and
  confirmed outcome. Label simulated actions clearly; report termination as
  pending until the OS confirms exit.
- Keep runtime process-event handling inside the daemon. Kiro Agent Hooks are
  for development-session automation such as tests and validation.
- Keep Kiro project agents separate from the shipped dashboard: the process
  issue planner is read-only, and the implementation agent may edit only
  allowlisted project source and documentation files. Neither agent may run
  shell commands or operate on monitored host processes. Live process repair
  requires a separately specified, explicitly confirmed product workflow.
- The process catalog curator may research and propose source-backed catalogue
  entries, but a human must review them before they ship. It may not inspect
  live process telemetry or make changes to runtime code.
