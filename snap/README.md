# Sys Sweep Snap package

The `sys-sweep` Snap is published with strict confinement and `grade: devel`.
Its desktop launcher starts the daemon, opens the local dashboard in the
default browser, and keeps the daemon attached to the application lifecycle.
This guide covers local installation, testing, and current limitations.

## Build and install locally

Build from the repository root with Snapcraft 8 or newer (`core24`):

```sh
snapcraft pack
sudo snap install ./sys-sweep_0.1.0_amd64.snap --dangerous
```

Connect the interfaces for this local test. The first grants read access to
system process information; the second enables the daemon's confirmed Kill
operation:

```sh
sudo snap connect sys-sweep:system-observe
sudo snap connect sys-sweep:process-control
```

`network-bind` auto-connects. Launch the application from the desktop menu or
run the app from a terminal with:

```sh
snap run sys-sweep.sys-sweep
```

The launcher opens `http://127.0.0.1:8765/` in the default browser. Stop the
foreground command with Ctrl+C and uninstall the local Snap when finished.

## Current limits

- The package deliberately has no auto-starting system service. This keeps the
  development build from sampling continuously at boot while the app lifecycle is
  still being designed.
- `system-observe` and `process-control` are manually connected by users;
  neither auto-connects by default. Request Store review if you want to ask for
  automatic connection, and explain why each permission is needed.
- React, Babel, Chart.js, and the fonts are bundled under `assets/vendor/`, so
  the dashboard itself does not need a CDN connection. Third-party license
  notices are included in `assets/vendor/THIRD_PARTY_NOTICES.md`.
- Real-process network isolation is disabled in this strict Snap build. The
  Linux backend requires control of the host systemd manager, which strict
  confinement does not grant. Demo isolation opens a Yes/No confirmation and
  demo-only authorization prompt, then updates the simulated card and event
  log without using a real password or changing host processes or network
  settings. The daemon rejects real isolation requests from a Snap process
  instead of reporting a simulated success.
- The workflow at `.github/workflows/build-snap.yml` creates a downloadable
  build artifact on pushes and pull requests to `main`; it does not publish a
  Snap or update installed copies.
- The package remains at `grade: devel`, which limits releases to the edge
  channel. Move to `grade: stable` only after testing the installed Snap under
  confinement and deciding it is ready for candidate/stable channels. Prepare
  publisher details, screenshots, and Store listing text before that release.
