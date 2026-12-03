---
inclusion: fileMatch
fileMatchPattern: ["daemon/**/*.rs", "daemon/Cargo.toml"]
---

# Testing Guidance

- Run `cargo test --manifest-path daemon/Cargo.toml` after Rust changes.
- Add focused tests for behavior, especially PID reuse, missing parent
  observations, short or noisy memory windows, and platform-dependent status.
- Keep classifier tests deterministic; do not depend on the host's live process
  list or timing.
- Validate serialized snapshot fields when changing the daemon output contract.
- Before claiming Windows, Linux, and macOS support, run the relevant builds and
  tests on each target or in CI. A local Linux test is not cross-platform
  verification.
- Never make tests kill or mutate unrelated host processes.
