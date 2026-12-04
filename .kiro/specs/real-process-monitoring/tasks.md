# Real Process Monitoring Tasks

## Read-only core

- [x] Add portable host and process sampling with PID-plus-start-time identity.
- [x] Emit snapshots as NDJSON and document the sampling command.
- [x] Classify OS-reported zombies and only infer orphans after an observed
  parent disappears.
- [x] Flag suspected memory growth only after a sustained, thresholded sample
  window; classify other sampled processes as healthy only in the limited sense
  that no configured anomaly matched.
- [x] Add focused tests for identity, zombie/orphan evidence, sustained growth,
  and isolated spikes.
- [ ] Represent unavailable fields and permission-limited reads explicitly.
- [ ] Add Windows, Linux, and macOS build/test coverage.
- [x] Add stable process-role descriptions from executable basenames and
  allowlisted command-line flags. Keep the role catalog in the monitoring spec,
  never send raw arguments to the dashboard, and use an explicit unknown
  fallback instead of guessing.
- [x] Assign conservative process categories from executable names and
  allowlisted helper flags; use App/Worker as the broad unmatched category.
- [x] Bundle reviewed process descriptions, categories, aliases, source URLs,
  and safety notes locally; surface the safety note in process details.
- [x] Add a Kiro catalog-curator agent limited to researched catalogue edits;
  review and approve entries before shipping them.

## Local API and dashboard

- [x] Add a same-origin HTTP server bound exclusively to `127.0.0.1`.
- [x] Implement `GET /api/v1/snapshot`, `GET /api/v1/events`, and the confirmed
  local termination route with PID/start-time revalidation.
- [x] Surface sampling errors, visibility warnings, stale snapshots, and daemon
  disconnection distinctly in the dashboard.
- [x] Replace dashboard mock snapshots with the live read-only API and preserve
  process identity across updates.
- [x] Hide healthy process cards by default, show aggregate counts, and bound
  API search results. Keep explicit Healthy and category filters available.
- [ ] Add API integration coverage and verify behavior with large process lists.
- [x] Log confirmed termination, pending requests, permission denials, and
  failures with the targeted process identity.
- [x] Preserve reaped process cards across live snapshots so the same process
  identity cannot return to active cards.
- [x] Hide Repair & Patch for healthy processes and center the remaining
  actions.
- [x] Add a presentation-only Demo Mode with marked Rogue and Zombie examples,
  non-PID identifiers, no process actions, and unchanged host counts.

## Future actions

- [x] Require confirmation, no-elevation behavior, and process identity
  revalidation before termination.
- [ ] Define and report per-OS isolation support before offering isolation.
- [ ] Keep repair guidance advisory; do not modify programs automatically.
