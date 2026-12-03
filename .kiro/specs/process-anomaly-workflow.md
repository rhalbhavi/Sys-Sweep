# Process Anomaly Workflow (Concept Only)

This file preserves the intent of the earlier `on_process_anomaly.json` draft.
It is a product-workflow note, not a Kiro Agent Hook and not executable daemon
configuration.

The daemon should report evidence-backed process states. The dashboard may then
show a plain-English explanation and advisory next steps. It must not generate
an automatic repair, kill, or isolation request from a process name or a
classification alone.

Kiro Agent Hooks automate Kiro development-session events such as running tests
when an agent stops. They do not receive operating-system process events.

In the current application, state-specific “Why should I care?” and
“Recommended action” copy is stored in `TYPE_META` in `index.html`; this spec
defines the policy that copy should follow. There is no autonomous Kiro agent
handling user processes. Repair & Patch and Isolate are simulated dashboard
actions. Kill is handled by the local daemon only after explicit user
confirmation and PID/start-time validation.
