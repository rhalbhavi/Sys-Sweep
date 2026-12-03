# Sys Sweep — Process Triage Specification

## Purpose
Explain process states and triage actions in clear, beginner-friendly language.

## Process States
- **Zombie**: Finished its work, but its parent has not removed its entry from the process list.
- **Orphan**: Its parent stopped, so the system took over the process. It may no longer have a program watching over it. It is an abandoned process.
- **Leaking**: Keeps using more memory without freeing it, which can slow down your computer.
- **Rogue**: An unexpected program that may be using more system resources than normal.
- **Dead**: Stopped and removed from the active process list.
- **Healthy**: Working normally and staying within expected CPU and memory use.

## Triage Actions
1. **Repair & Patch**: Clean up the process and suggest a fix for the program that started it.
2. **Kill**: Stop the process and update the Crypt.
3. **Isolate**: Move a suspicious process into a separate container without stopping it.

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
- For non-dead process popups, show **MEMORY**, **CPU USAGE**, and **TIME SPENT** together on one line directly below the category and parent-process line. Do not call this **GRAVEYARD TIME**.
- After the Bio, show **Why should I care?** and **Recommended action** with guidance relevant to that process state. Keep the guidance calm and non-alarmist; recommend investigation before intervention when a process is not necessarily harmful.
- Orphan guidance should explain that orphans are not necessarily dangerous, but unexpected ones may mean an application did not shut down correctly. Recommend investigating the process purpose and resource use before intervening.
- Keep dead-process stats and graveyard-time details separate from non-dead process popup guidance.
