# Strict Snap prototype

This package checks whether the Rust daemon can run under strict confinement,
read process data through `system-observe`, and serve the bundled dashboard
files. It includes a desktop launcher that starts the daemon, opens the local
dashboard in the default browser, and keeps the daemon attached to the
application lifecycle. It remains a development prototype, not a Store-ready
release.

## Build and install locally

Build from the repository root with Snapcraft 8 or newer (the Rust plugin uses
`core24`):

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
run the prototype from a terminal with:

```sh
snap run sys-sweep.sys-sweep
```

The launcher opens `http://127.0.0.1:8765/` in the default browser. Stop the
foreground command with Ctrl+C and uninstall the local Snap when finished.

## Current limits

- The package deliberately has no auto-starting system service. This keeps the
  development build from sampling continuously at boot while the app lifecycle is
  still being designed.
- `system-observe` and `process-control` are manually connected for local
  testing. They are sensitive interfaces that are not generally auto-connected;
  request Store review and explain why each is necessary before release.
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
- `sys-sweep` is registered to the project owner's Snapcraft account. The
  package remains at `grade: devel` until confinement behavior, interface
  access, and release metadata have been reviewed. Prepare publisher details,
  screenshots, and listing text before a stable release.
