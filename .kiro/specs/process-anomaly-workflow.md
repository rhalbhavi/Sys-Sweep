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