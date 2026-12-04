<div align="center">

  <img width="1919" height="485" alt="image" src="https://github.com/user-attachments/assets/6087465a-590d-4d6e-a6a2-a75e8be0e97b" />

  ## A system monitoring daemon that continuously hunts rogue processes, detects memory leaks, and identifies zombies and orphans while watching your system's health and resource usage.

  Combining **real-time monitoring, Kiro-powered AI process classification and anomaly detection, resource visualization, and interactive process management**, Sys Sweep makes the invisible activity beneath your OS **visible, understandable, and actionable.**

</div>

> Kiro helped shape the project through its specs, steering files, and development agents. At runtime, process classification and anomaly tracking are handled locally by the Rust daemon; the app does not need a Kiro service or API.

## Overview

Sys Sweep is a Linux desktop process monitor with a browser-based dashboard. A local Rust daemon samples system processes and streams snapshots to the dashboard. The interface groups processes by health and category, explains recognized processes, and provides charts and process action dialogs.

The dashboard is served locally at `http://127.0.0.1:8765/`. The monitor API is bound to loopback and rejects non-local requests. Sys Sweep is an experimental project: process termination and network isolation can affect running applications, and network isolation depends on host Linux and systemd capabilities.

----

## Key Features

### Feature 1 — Live process monitoring and health classification

The Rust daemon samples process identity, CPU and memory use, parent relationships, and uptime. The dashboard updates live process cards and system health counts, and classifies processes into healthy, leaking, rogue, zombie, and orphan states using local rules and observed process data.

Recognized process metadata gives context for common desktop, development, database, container, network, and system processes. Processes with incomplete metadata are identified as such rather than being presented as known threats.

Orphan process pop-up screenshot
<img width="813" height="767" alt="image" src="https://github.com/user-attachments/assets/aa337083-5b37-4e27-9e65-77795cc437fa" />

### Feature 2 — Charts, filters, and process actions

Use the CPU and memory charts, chart mode selector, process search, and category filters to explore the current snapshot. Process dialogs show identity and resource information and explain the available actions.

- **Kill** requests normal process termination after confirmation. Protected system and security processes cannot be killed through the dashboard.
- **Kill all** offers a separate confirmation for related processes of the same application.
- **Isolate** attempts to move a Linux process into a temporary systemd scope with IPv4 and IPv6 network blocking. It requires host authorization and compatible systemd and cgroup BPF support; existing connections and Unix-domain sockets are not blocked.
- **Repair & Patch** provides a guided action flow; it does not automatically rewrite arbitrary application files.
- **Demo mode** uses simulated processes and outcomes so the interface can be explored without targeting real process identities.

The daemon supports Linux and reports when an action is unsupported or the host denies it. Review every confirmation dialog before acting on a real process.

----

## Technology Stack

| Category | Technology | Role |
| --- | --- | --- |
| Daemon | ![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white) | Process sampling, local API, classification, and process actions |
| System data | ![sysinfo](https://img.shields.io/badge/sysinfo-process%20data-5E5E5E) | Read process and system resource information |
| Serialization | ![Serde](https://img.shields.io/badge/Serde-serialization-2C3E50) | JSON encoding for snapshots and action responses |
| Frontend | ![React](https://img.shields.io/badge/React-18-20232A?logo=react&logoColor=61DAFB) | Dashboard components and interaction state |
| Charts | ![Chart.js](https://img.shields.io/badge/Chart.js-4.4.7-FF6384?logo=chartdotjs&logoColor=white) | CPU and memory visualizations |
| Web | ![HTML5](https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white) ![CSS3](https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-dashboard-F7DF1E?logo=javascript&logoColor=black) | Dashboard structure, styling, and client logic |
| Transpilation | ![Babel](https://img.shields.io/badge/Babel-standalone-F9DC3E?logo=babel&logoColor=black) | JSX support in the current browser build |
| Linux actions | ![Linux](https://img.shields.io/badge/Linux-process%20control-FCC624?logo=linux&logoColor=black) ![systemd](https://img.shields.io/badge/systemd-network%20isolation-333333) | Process termination and experimental systemd-scope isolation |
| Packaging prototype | ![Snapcraft](https://img.shields.io/badge/Snapcraft-prototype-82BEA0?logo=snapcraft&logoColor=white) | Strict-confinement packaging experiment under `snap/` |

The current browser page loads React, Babel, Chart.js, and fonts from CDN URLs. It therefore needs network access for those dependencies. Bundle them locally before presenting the app as an offline-ready release.

----

## Project Structure

```text
Sys Sweep/
├── .kiro/                  # Kiro agents, hooks, specs, and project steering
├── assets/
│   ├── audio/              # Interface sounds and background music
│   └── images/             # Logo, process avatars, and tombstone artwork
├── daemon/
│   ├── Cargo.toml          # Rust package and dependencies
│   ├── Cargo.lock          # Locked Rust dependency versions
│   └── src/                # Monitoring, classification, and local HTTP server
├── snap/
│   ├── snapcraft.yaml      # Strict-confinement packaging prototype
│   └── README.md           # Prototype build and limitation notes
├── app.js                  # React dashboard and client-side behavior
├── index.html              # Dashboard entry point and browser dependencies
├── styles.css              # Dashboard styling
├── launch-sys-sweep.sh     # Build and run the local daemon, then open dashboard
├── Sys Sweep.desktop       # Desktop launcher entry
└── README.md               # Project guide
```

The `.kiro/` folder is part of the hackathon project source and documents the Kiro-assisted workflow. It is development guidance, not a runtime dependency of the daemon or dashboard.

----

## Working

### Run from source

Requirements: Linux, Rust and Cargo, and a modern browser. The launcher builds the daemon, starts it, waits for its local dashboard endpoint, then opens the page:

```sh
./launch-sys-sweep.sh
```

Open `http://127.0.0.1:8765/` if the browser does not open automatically. The launcher keeps the daemon attached to its session; closing the launcher stops it.

### Local architecture

1. The Rust daemon samples process data on a background thread.
2. The daemon binds its HTTP server to `127.0.0.1:8765` and serves the dashboard, snapshot API, and live event stream.
3. The browser renders cards, counts, filters, and charts from the local snapshots. Demo mode is generated in the dashboard and does not create host processes.
4. Confirmed process actions are sent to the local daemon, which checks the selected PID and start time against the latest snapshot before acting.

The app is designed for local use and does not provide a remote monitoring server. Process control and network isolation may require administrator authorization, and their success depends on host policy and capabilities.

### Snap Store work

The `snap/` directory is a strict-confinement prototype, not a finished Store release. It currently runs as a foreground daemon command, uses CDN-loaded frontend dependencies, and requires manual connection of process interfaces in local testing. Before release, finish a graphical launcher and lifecycle, bundle browser dependencies, validate the actions under confinement, and request Store review for any required interface auto-connections. Network isolation must be verified separately under Snap confinement.

----

## Testing

Initially kept Spawn process buttons for testing.

<img width="374" height="89" alt="image" src="https://github.com/user-attachments/assets/d54edcb7-d46b-4ae1-8fd0-180e6c46720e" />

<img width="1446" height="900" alt="image" src="https://github.com/user-attachments/assets/0c282955-b576-4b1d-9a33-d0c8da39b6e9" />

The dashboard can also be explored in Demo mode, which presents simulated process states and actions without creating or changing host processes.

Testing with my own system
running htop
<img width="1186" height="615" alt="image" src="https://github.com/user-attachments/assets/fcb355c4-6b44-4041-a172-6d1bc23ac4ae" />

----

## What I Learnt

This was my first time using Kiro. I learned to use project steering, specs, and agents to organize requirements and implementation work. I also learned more about Linux process metadata, Rust system monitoring, local web interfaces, and how operating-system permissions and confinement affect process management.

----

## Conclusion

Sys Sweep brings live process information into a visual dashboard and adds context to process activity through classification, metadata, and guided actions. Building it was a way to explore how a local monitoring tool can make system behavior easier to understand while keeping operating-system actions visible and confirmation-based.

It was a fun process overall

----

## Credits

### Images/Avatars
- Google Gemini

### Audio

**Sound Effects:**
- https://pixabay.com/sound-effects/film-special-effects-soft-app-button-tap-sound-5-547873/
- https://pixabay.com/sound-effects/technology-ui-tap-digital-513025/

**Music:**
- https://pixabay.com/music/lullabies-baby-ghosts-creepy-lullaby-ambience-365138/
- https://pixabay.com/music/lullabies-brahmx27s-lullaby-music-box-wet-170272/
