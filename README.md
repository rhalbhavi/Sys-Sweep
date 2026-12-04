<div align="center">
  
  <img width="1919" height="485" alt="image" src="https://github.com/user-attachments/assets/6087465a-590d-4d6e-a6a2-a75e8be0e97b" />

  ## A system monitoring daemon that continuously hunts rogue processes, detects memory leaks, and identifies zombies and orphans while watching your system's health and resource usage.

  Combining **real-time monitoring, Kiro-assisted development, local process classification, resource visualization, and interactive process management**, Sys Sweep makes the invisible activity beneath your OS **visible, understandable, and actionable.**

</div>

----

## Overview

Traditional system and process monitoring tools offer valuable detail, but their process names, counters, and technical tables can be **hard for beginners to interpret**. Sys Sweep bridges this gap with **plain-language process descriptions, health categories, visualizations, and guided explanations**, helping nontechnical users understand what is running and what may need attention without requiring them to know operating-system internals.

<div align="center">
  <img width="1871" height="960" alt="image" src="https://github.com/user-attachments/assets/e968593e-d7c9-4cff-8cc0-21ab9266df53" />
</div>
<br>

Sys Sweep is a **Linux and Windows desktop process monitor with a browser-based dashboard**. A **local Rust daemon** samples system processes and streams snapshots to the dashboard. The interface groups processes by health and category, explains recognized processes, and provides charts and process action dialogs. *macOS support is planned for future work and is not implemented yet.*

Monitoring stays on the user's computer. During source runs and in the published development-grade Snap, the daemon serves the browser dashboard and API at `http://127.0.0.1:8765/`, bound to loopback so they are not exposed as a public website. The Snap launcher starts the daemon and opens the dashboard. Process termination can affect running applications. Network isolation is Linux-only, depends on systemd and cgroup BPF capabilities, and is disabled in the strictly confined Snap build.

----

## Key Features

### Live process monitoring and health classification

The Rust daemon uses the shared `sysinfo` collector to sample process identity, CPU and memory use, parent relationships, and uptime on Linux and Windows. The dashboard updates live process cards and system health counts, and classifies processes into healthy, leaking, rogue, zombie, and orphan states using local rules and observed process data. It keeps anomaly cards prominent and shows up to 24 healthy process cards, ranked by resource use.

Kiro helped shape how I built this feature. I used Kiro specs and steering guidance to organize monitoring requirements and anomaly-triage behavior, and development agents to refine process-catalog descriptions, user guidance, and platform-specific implementation tasks. These are development-time tools: at runtime, the Rust daemon applies local rules and reads the checked-in `daemon/process-knowledge.json` catalog. The app does not call Kiro or send process data to an AI service.

Recognized process metadata gives context for common desktop, development, database, container, network, and system processes. Processes with incomplete metadata are identified as such rather than being presented as known threats.

### Charts, filters, and process actions

Use the CPU and memory charts, chart mode selector, process search, and category filters to explore the current snapshot. Process dialogs show identity and resource information and explain the available actions.

<div align="center">
  <img width="850" height=auto alt="image" src="https://github.com/user-attachments/assets/3da7f2a7-28b8-441f-bb40-8d96e15c9cc5" />
</div>

- **Kill** requests process termination after confirmation. Linux uses a termination signal; Windows uses the operating system's process termination API. Protected system and security processes cannot be killed through the dashboard.
- **Kill all** offers a separate confirmation for related processes of the same application.
- **Isolate** is currently Linux-only. It attempts to move a process into a temporary systemd scope with IPv4 and IPv6 network blocking. It requires host authorization and compatible systemd and cgroup BPF support; existing connections and Unix-domain sockets are not blocked.
- **Repair & Patch** provides a guided action flow; it does not automatically rewrite arbitrary application files.
- **Demo mode** uses simulated processes and outcomes so the interface can be explored without targeting real process identities.

The daemon currently supports monitoring on Linux and Windows and reports when an action is unsupported or the host denies it. macOS support is future work. Review every confirmation dialog before acting on a real process.
  
<div align="center">
  
  <img width="440" height=auto alt="image" src="https://github.com/user-attachments/assets/85e8f131-25d4-4e71-8c20-afd03d369edb" /><br>
  
  <img width="480" height=auto alt="image" src="https://github.com/user-attachments/assets/ac13aa13-f4ec-498f-b3d4-7341c246f634" /><br>
  
  <img width="440" height=auto alt="image" src="https://github.com/user-attachments/assets/d8dc9b55-be89-4535-a129-a9946c9f5e3b" /><br>
  
  <img width="440" height=auto alt="image" src="https://github.com/user-attachments/assets/702d7250-3965-4134-a8ba-3ff3ad64d293" />
</div>

### Plain-language process context

Process cards and detail windows show recognized process roles, live CPU and memory use, process age, and parent information when available. Detail windows also explain why a process may matter and suggest a next step. System and security processes are protected from the Kill action in the interface.

<div align="center">
  <img width="919" height="465" alt="image" src="https://github.com/user-attachments/assets/bb7c7baa-a971-4075-9762-0b3dced4cfc4" />
  <img width="610" height=auto alt="image" src="https://github.com/user-attachments/assets/aa337083-5b37-4e27-9e65-77795cc437fa" />
</div>

### Epitaphs activity feed and Crypt history

The Epitaphs console records monitoring observations and process-action outcomes. The Crypt keeps recently terminated processes available for review, including their process details and recorded cause of death.

<div align="center">
  <img width="1248" height="316" alt="image" src="https://github.com/user-attachments/assets/1acb7daa-da30-469e-af77-3b8dead4ddd0" />
  <img width="902" height="230" alt="image" src="https://github.com/user-attachments/assets/6efc5c12-2982-4da2-9041-debb81d71fe9" />
</div>

### Interactive demo and dashboard preferences

Demo mode includes simulated healthy, rogue, leaking, zombie, and orphan processes. It lets people explore process cards, charts, and confirmation dialogs without creating or changing host processes. The dashboard also includes light and dark themes and audio controls.

<div align="center">
  <img width="600" height=auto alt="image" src="https://github.com/user-attachments/assets/0765e93e-889f-4f49-8768-f8bc51526883" />
</div>

----

## Technology Stack

| Category | Technology | Role |
| --- | --- | --- |
| Daemon | ![Rust](https://img.shields.io/badge/Rust-CE5A24?logo=rust&logoColor=white) | Process sampling, local API, classification, and process actions |
| System data | ![sysinfo](https://img.shields.io/badge/sysinfo-process%20data-0891B2) | Read process and system resource information |
| Serialization | ![Serde](https://img.shields.io/badge/Serde-serialization-8B5CF6) | JSON encoding for snapshots and action responses |
| Frontend | ![React](https://img.shields.io/badge/React-18-149ECA?logo=react&logoColor=white) | Dashboard components and interaction state |
| Charts | ![Chart.js](https://img.shields.io/badge/Chart.js-4.4.7-FF6384?logo=chartdotjs&logoColor=white) | CPU and memory visualizations |
| Web | ![HTML5](https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white) ![CSS3](https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-dashboard-F7DF1E?logo=javascript&logoColor=black) | Dashboard structure, styling, and client logic |
| Transpilation | ![Babel](https://img.shields.io/badge/Babel-standalone-F9DC3E?logo=babel&logoColor=black) | JSX support in the current browser build |
| Platform support | ![Linux](https://img.shields.io/badge/Linux-supported-FCC624?logo=linux&logoColor=black) ![Windows](https://img.shields.io/badge/Windows-supported-0078D4?logo=windows&logoColor=white) | Shared process sampling with platform-specific process handling |
| Development workflow | ![Kiro](https://img.shields.io/badge/Kiro-specs%20%26%20agents-7257FF) | Development-time specs, steering, and agents for requirements, process guidance, and implementation planning; not used at runtime |
| Linux isolation | ![systemd](https://img.shields.io/badge/systemd-network%20isolation-3D78C0) | Experimental systemd-scope IPv4/IPv6 isolation on compatible Linux hosts; unavailable in the strict Snap build |
| Snap Store | ![Snapcraft](https://img.shields.io/badge/Snapcraft-development%20release-3A9B75?logo=snapcraft&logoColor=white) | Published strict-confinement `devel` package under `snap/` |

React, Babel, Chart.js, and the dashboard fonts are bundled locally under `assets/vendor/`, so the dashboard does not need a CDN connection to render. Third-party license notices are summarized in the root [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), with full license texts under `assets/vendor/licenses/`.

----

## Project Structure

```text
Sys Sweep/
├── .github/workflows/      # GitHub Actions Snap and Pages deployment workflows
├── .kiro/                  # Kiro agents, hooks, specs, and project steering
├── assets/
│   ├── audio/              # Interface sounds and background music
│   ├── images/             # Logo, process avatars, and tombstone artwork
│   └── vendor/             # Bundled browser libraries, fonts, and licenses
├── daemon/
│   ├── Cargo.toml          # Rust package and dependencies
│   ├── Cargo.lock          # Locked Rust dependency versions
│   ├── process-knowledge.json # Recognized process descriptions and guidance
│   └── src/
│       ├── platform/       # Linux, Windows, and unsupported-platform behavior
│       ├── classification.rs # Shared process anomaly tracking
│       ├── main.rs         # Shared cross-platform process sampling
│       ├── process_catalog.rs # Process metadata lookup
│       └── server.rs       # Loopback HTTP API and Linux isolation
├── snap/
│   ├── gui/                # Snap desktop launcher and icon
│   ├── snapcraft.yaml      # Strict-confinement Snap build and metadata
│   ├── sys-sweep-launcher  # Starts daemon and opens dashboard
│   └── README.md           # Snap build, installation, and limitations
├── app.js                  # React dashboard and client-side behavior
├── index.html              # Dashboard entry point
├── styles.css              # Dashboard styling
├── launch-sys-sweep.sh     # Build and run the local daemon, then open dashboard
├── Sys Sweep.desktop       # Source-run desktop launcher entry
├── sys_sweep.iml           # IDE project configuration
├── .gitignore              # Excludes local build and Snap artifacts
├── LICENSE                 # MIT License for project source
└── README.md               # Project guide
```

The `.kiro/` folder contains Kiro agents, hooks, specs, and steering documents used to plan and refine development. It is not a runtime dependency. Runtime classification and process explanations use local Rust code and `daemon/process-knowledge.json`.

----

## Working

### Local architecture

1. The Rust daemon samples process data on a background thread using the shared cross-platform `sysinfo` collector.
2. The daemon binds its HTTP server to `127.0.0.1:8765` and serves the dashboard, snapshot API, and live event stream.
3. The browser renders cards, counts, filters, and charts from the local snapshots. Demo mode is generated in the dashboard and does not create host processes.
4. Confirmed process actions are sent to the local daemon, which checks the selected PID and start time against the latest snapshot before acting. Platform-specific modules handle Linux signals and Windows process termination.

The app is designed for local use and does not provide a remote monitoring server. Process control and Linux network isolation may require administrator authorization, and their success depends on host policy and capabilities.

### Snap Store work

- **Package:** Sys Sweep is published on the Snap Store as `sys-sweep` with `grade: devel` for development releases. It will move to `grade: stable` after the remaining changes, confinement checks, and Store review are complete.
- **Launcher:** starts the daemon and opens the local dashboard in the default browser. Dashboard dependencies are bundled with the package.
- **GitHub Actions:** builds a Snap artifact for pushes and pull requests targeting `main`; it does not publish the package or update installed copies.
- **Process access:** `system-observe` and `process-control` are not auto-connected by default. Users can connect them manually; Store review is needed if requesting automatic connection.
- **Network isolation:** real-process isolation is unavailable in this strict Snap build because it cannot control the host systemd manager.
- **Before stable release:** validate monitoring and termination under confinement, complete Store review for required interfaces, and prepare publisher and listing details.
- **Licensing:** project source uses the MIT License. Bundled third-party components retain their own licenses, summarized in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Online demo

The GitHub Pages workflow publishes a static preview containing only the dashboard and its assets; it does not package the Rust daemon or connect to a visitor's computer. Once Pages is enabled with **Settings → Pages → Source: GitHub Actions** and the workflow completes, the simulated preview will be available at [rhalbhavi.github.io/Sys-Sweep/?demo=1](https://rhalbhavi.github.io/Sys-Sweep/?demo=1). The `demo=1` mode starts with simulated cards, hides the daemon connection control, and keeps all demo actions local to the page.

----

## Running the Project

### Run from source

Requirements: Linux or Windows, Rust and Cargo, and a modern browser.

On Linux, the launcher builds the daemon, starts it, waits for its local dashboard endpoint, then opens the page:

```sh
./launch-sys-sweep.sh
```

Open `http://127.0.0.1:8765/` if the browser does not open automatically. The launcher keeps the daemon attached to its session; closing the launcher stops it.

On Windows, run the daemon from the repository root with PowerShell:

```powershell
cargo run --manifest-path .\daemon\Cargo.toml
```

Then open `http://127.0.0.1:8765/`. Windows process monitoring and confirmed termination are implemented; network isolation remains Linux-only.

### Starting Connection to the Daemon

On the dashboard, the daemon is disconnected by default. Click the 'CONNECT' button in the topbar to start monitoring your system.

<div align="center">
  <img width="800" height=auto alt="image" src="https://github.com/user-attachments/assets/1a590e1d-4162-4c55-83f8-c632ef3f75c3" />
</div>

----

## Development and Testing

I initially added buttons for spawning dummy processes for testing, which I later deleted.

<div align="center">
  <img width="350" height=auto alt="image" src="https://github.com/user-attachments/assets/d54edcb7-d46b-4ae1-8fd0-180e6c46720e" />
</div>

While testing the accuracy of monitoring logic, I verified the stats against my own system's process table (by running htop):

<div align="center">
  <img width="440" height=auto alt="Untitled Design" src="https://github.com/user-attachments/assets/08e284c9-5e1f-446f-89ed-034ca6615e11" />
</div>

----

## Project Challenges and Reflections

### How I built it

I built the monitoring daemon in Rust using `sysinfo`, with a local HTTP API that serves snapshots and process events to a React dashboard. The interface uses JavaScript, HTML, CSS, and Chart.js. Kiro helped me organize requirements and implementation through project specs, steering files, and development agents. Runtime process classification is handled locally by the daemon.

### Challenges

A key challenge was connecting a browser interface to live operating-system process data while keeping the API local. Process actions also depend on operating-system permissions and host capabilities. Linux network isolation in particular relies on systemd and cgroup BPF support, so it needs to be tested on each supported packaging environment.

### What I Learnt

This was my first time using Kiro. I learned to use project steering, specs, and agents to organize requirements and implementation work. I also learned more about Linux and Windows process metadata, Rust system monitoring, local web interfaces, and how operating-system permissions and confinement affect process management.

----

## Future Additions

Add macOS process monitoring and platform-specific process actions in a later iteration. macOS is not currently a supported or tested target.

----

## Conclusion

Sys Sweep brings live process information into a visual dashboard and adds context to process activity through classification, metadata, and guided actions. Building it was a way to explore how a local monitoring tool can make system behavior easier to understand while keeping operating-system actions visible and confirmation-based.

It was a fun process overall.

----

## License

The Sys Sweep project source is available under the MIT License; see [LICENSE](LICENSE). Bundled third-party assets retain their own licenses, summarized in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), with full license texts under `assets/vendor/licenses/`.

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
