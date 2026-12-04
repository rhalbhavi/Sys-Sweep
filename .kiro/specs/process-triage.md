# Sys Sweep — Process Triage Specification

## Purpose
Explain process states and triage actions in clear, beginner-friendly language.
The current dashboard copy for the process action-guidance sections is in
`app.js`; this spec governs its meaning and behavior.

## Process States
- **Zombie**: Finished its work, but its parent has not removed its entry from the process list. So it remains among other active processes.
- **Orphan**: Its parent stopped, so the system took over the process. It may no longer have a program watching over it. It is abandoned.
- **Leaking**: Keeps using more memory without freeing it, which can slow down your computer.
- **Rogue**: An unexpected program that may be using more system resources than normal. Is a runaway process.
- **Dead**: Stopped and removed from the active process list. It is terminated/killed.
- **Healthy**: Running fine, no anomaly detected. This is not a guarantee that the process is safe or working correctly.

## Triage Actions
1. **Repair & Patch**: Offer advisory steps for fixing the program that started the process. The current dashboard action is simulated and does not create or apply a patch.
2. **Kill**: After explicit user confirmation, ask the local daemon to terminate the selected PID plus start-time identity. Show success only after the daemon confirms exit.
3. **Isolate**: Demo records use simulated network isolation. On Linux, real processes may be assigned to an identity-checked systemd scope with IPv4 and IPv6 traffic denied. This requires system-manager authorization and cgroup BPF support; report unsupported or denied operations explicitly. Unix-domain sockets are not blocked, and existing sockets may not inherit the new scope's policy.

## Description Writing
- Use short sentences and familiar words.
- Avoid technical terms unless they are explained in simple language.
- Address the user sparingly. Use "your computer" only when a personal reference is helpful; otherwise use neutral wording such as "the system" or explain the effect directly.
- A **Bio** says what a running process does.
- A **Cause of Death** says why a dead process stopped.
- Describe what happened and, when useful, how it may affect the system or the user's computer.
- Build the popup's **Why should I care?** and **Recommended action** from the
  observed state plus the daemon-provided role description and process
  category. Explain the likely impact on the application or system feature
  associated with that role, and give checks appropriate to its category
  (application, database, container, network, security, or system service).
- Treat role descriptions as stable explanations of purpose, not proof of the
  process's exact current work. Use resource values and anomaly evidence only
  when the snapshot supports the claim. For unknown roles, say the role is
  unknown and give cautious general guidance rather than guessing from a name.
- Keep runtime guidance deterministic and local. Kiro custom agents help
  developers maintain code and specs; they do not receive host-process events
  or generate live advice inside the shipped dashboard.

## Display Rules
- Sort active process cards from highest to lowest CPU use.
- Show **Cause of Death:** only for `dead` processes; show **Bio:** for every other state, including `zombie`.
- For non-dead process popups, show **MEMORY**, **CPU USAGE**, and **ALIVE** together on one line directly below the category and parent-process line.
- After the Bio, show **Why should I care?** and **Recommended action** with guidance relevant to that process state. Keep the guidance calm and non-alarmist; recommend investigation before intervention when a process is not necessarily harmful to the user's system/computer.
- Tailor that guidance to the process role and category as well as its state.
  Warn about service-specific effects such as interrupting database clients,
  container workloads, network connections, security coverage, or desktop/OS
  features. Do not recommend simulated isolation as if it were available, and
  do not suggest killing a core service as an initial diagnostic step.
- Orphan guidance should explain that orphans are not necessarily dangerous, but unexpected ones may mean an application did not shut down correctly. Recommend investigating the process purpose and resource use before intervening.
- Keep dead-process stats and graveyard-time details separate from non-dead process popup guidance.
- Hide Healthy process cards by default and show their count in the topbar. Keep the Healthy toolbar filter and search available for users who want to inspect them.
- Calculate the Health percentage from healthy process leaders divided by all visible process leaders in the latest complete snapshot. Do not calculate it from the currently rendered cards; do not include kernel tasks.
- Demo Mode adds visibly marked synthetic Rogue and Zombie records to the dashboard only. Use demo IDs rather than PIDs, exclude these records from daemon data, topbar host counts, and Health calculations. Demo actions may update synthetic state but must never call host process-control routes.
- Reset Demo removes the synthetic records and logs that no host process was created or changed. Keep topbar counts sourced only from the host snapshot while Demo Mode is active.

## Epitaphs Console
- Append a timestamped console line when a user action completes or fails. Include the action, PID, process name, and outcome when available.
- For demo-only actions, label the result as simulated and state that no host process was changed.
- For real actions, report success only after the daemon confirms the result. Log failures and denied permissions explicitly; never claim that a process was killed, patched, or isolated without confirmation.
- Repair & Patch is advisory unless a real patch workflow is implemented. Do not claim that a Kiro hook created a pull request.
- These state-specific explanations and action suggestions are product guidance, not autonomous Kiro-agent actions. Kiro Agent Hooks apply to development-session events and do not receive host process events.
