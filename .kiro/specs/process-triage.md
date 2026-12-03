# Sys Sweep — Process Triage Specification

## Purpose
Explain process states and triage actions in clear, beginner-friendly language.
The current dashboard copy for the three action-guidance sections is in the
`TYPE_META` table in `index.html`; this spec governs its meaning and behavior.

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
3. **Isolate**: The current dashboard action is simulated. Do not claim the process was moved to a container or sandbox.

## Description Writing
- Use short sentences and familiar words.
- Avoid technical terms unless they are explained in simple language.
- Address the user sparingly. Use "your computer" only when a personal reference is helpful; otherwise use neutral wording such as "the system" or explain the effect directly.
- A **Bio** says what a running process does.
- A **Cause of Death** says why a dead process stopped.
- Describe what happened and, when useful, how it may affect the system or the user's computer.

## Display Rules
- Sort active process cards from highest to lowest CPU use.
- Show **Cause of Death:** only for `dead` processes; show **Bio:** for every other state, including `zombie`.
- For non-dead process popups, show **MEMORY**, **CPU USAGE**, and **ALIVE** together on one line directly below the category and parent-process line.
- After the Bio, show **Why should I care?** and **Recommended action** with guidance relevant to that process state. Keep the guidance calm and non-alarmist; recommend investigation before intervention when a process is not necessarily harmful to the user's system/computer.
- Orphan guidance should explain that orphans are not necessarily dangerous, but unexpected ones may mean an application did not shut down correctly. Recommend investigating the process purpose and resource use before intervening.
- Keep dead-process stats and graveyard-time details separate from non-dead process popup guidance.
- Hide Healthy process cards by default and show their count in the topbar. Keep the Healthy toolbar filter and search available for users who want to inspect them.
- Calculate the Health percentage from healthy process leaders divided by all visible process leaders in the latest complete snapshot. Do not calculate it from the currently rendered cards; do not include kernel tasks.

## Epitaphs Console
- Append a timestamped console line when a user action completes or fails. Include the action, PID, process name, and outcome when available.
- For demo-only actions, label the result as simulated and state that no host process was changed.
- For real actions, report success only after the daemon confirms the result. Log failures and denied permissions explicitly; never claim that a process was killed, patched, or isolated without confirmation.
- Repair & Patch is advisory unless a real patch workflow is implemented. Do not claim that a Kiro hook created a pull request.
- These state-specific explanations and action suggestions are product guidance, not autonomous Kiro-agent actions. Kiro Agent Hooks apply to development-session events and do not receive host process events.
