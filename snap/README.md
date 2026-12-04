# Strict Snap prototype

This package only checks whether the Rust daemon can run under strict
confinement, read process data through `system-observe`, and serve the bundled
dashboard files. It is a development prototype, not the release launcher or
service design.

## Build and install locally

Build from the repository root with Snapcraft 8 or newer (the Rust plugin uses
`core24`):

```sh
snapcraft pack
sudo snap install ./sys-sweep-prototype_0.1.0_amd64.snap --dangerous
```

Connect the interfaces for this local test. The first grants read access to
system process information; the second enables the daemon's confirmed Kill
operation:

```sh
sudo snap connect sys-sweep-prototype:system-observe
sudo snap connect sys-sweep-prototype:process-control
```

`network-bind` auto-connects. Run the foreground prototype with:

```sh
snap run sys-sweep-prototype.sys-sweep
```

Then open `http://127.0.0.1:8765/` in a browser. Stop the foreground command
with Ctrl+C and remove the local prototype when finished.

## Current limits

- The package deliberately has no auto-starting system service. This keeps the
  prototype from sampling continuously at boot while the app lifecycle is
  still being designed.
- `system-observe` and `process-control` are manually connected for local
  testing. A Snap Store release that auto-connects them needs Store review.
- The browser libraries and fonts are still fetched from their current CDN
  URLs. Bundle them locally before treating this as an offline-ready release.
- The app is a foreground daemon command, not yet a graphical Snap launcher.
