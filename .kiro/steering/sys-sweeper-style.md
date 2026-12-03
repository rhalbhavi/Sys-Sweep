# Sys Sweep — Steering Guidelines

- **Plain-English Diagnostics**: Write short, beginner-friendly Bios and Causes of Death. Use everyday words, avoid unexplained technical terms, and explain what happened and how it affects the process.
- **Addressing the User**: Address the user sparingly. Say "your computer" when a personal reference is helpful; otherwise prefer neutral wording such as "the system" or describe the effect directly.
- **Description Content**: Use Bio for what a running process does. Use Cause of Death only for a dead process, and explain why it stopped in simple terms.
- **Safe Triage**: Prefer non-destructive inspection and advisory repair guidance. `Repair & Patch` and `Isolate` are demo-only and must not be described as changing the host. `Kill` is a real, user-confirmed termination and should be recommended only when the evidence and user intent support it.
- **Aesthetic & Theme**: Keep a cute-gothic cemetery and Halloween-inspired aesthetic.
- **Typography & Layout**: Preserve `Varela Round` for headings, `Roboto` for body/UI/Crypt section text, and `Quintessential` for popup section labels (`Cause of Death:`, `Bio:`, `Why should I care?`, and `Recommended action`). Use `Ubuntu Mono` for the one-line non-dead-process stats and keep popup layouts responsive.
