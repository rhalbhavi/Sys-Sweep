    const { useState, useEffect, useLayoutEffect, useRef } = React;

    // Default Mock Process Dataset with Sub-categories (retired; live data only).
    const INITIAL_PROCESSES = [];
    const MAX_REAPED_PROCESSES = 3;
    const MAX_HEALTHY_CARDS = 24;
    const UI_METRICS_INTERVAL_MS = 3000;

    function formatProcessDuration(value) {
      if (value === null || value === undefined || value === '') return '0 Mins';

      let totalMinutes;
      if (typeof value === 'number' && Number.isFinite(value)) {
        totalMinutes = Math.max(0, Math.floor(value / 60));
      } else {
        const match = String(value).trim().match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
        if (!match) return String(value);
        totalMinutes = Number(match[1]) * 60 + Number(match[2]);
      }

      const totalHours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      const minuteLabel = minutes === 1 ? 'Min' : 'Mins';

      if (totalHours >= 24) {
        const days = Math.floor(totalHours / 24);
        const hours = totalHours % 24;
        const dayUnit = days === 1 ? 'Day' : 'Days';
        const hourUnit = hours === 1 ? 'Hr' : 'Hrs';
        return `${days} ${dayUnit} ${hours} ${hourUnit} ${minutes} ${minuteLabel}`;
      }

      if (totalHours > 0) {
        const hourUnit = totalHours === 1 ? 'Hr' : 'Hrs';
        return `${totalHours} ${hourUnit} ${minutes} ${minuteLabel}`;
      }

      return `${minutes} ${minuteLabel}`;
    }

    function getDisplayProcessName(process) {
      const rawName = process.name || '';
      const executableName = process.executable_name || rawName;
      const normalizedName = executableName
        .replace(/\\/g, '/')
        .split('/')
        .pop()
        .toLowerCase()
        .replace(/\.exe$/, '');
      const roleDescription = process.role_description || '';

      if (['code', 'code-oss', 'code-insiders'].includes(normalizedName)) {
        const role = roleDescription.toLowerCase();
        if (role.includes('window renderer') || role.includes('renderer')) return 'vscode (window)';
        if (role.includes('node.js service') || role.includes('utility process') || role.includes('background service')) {
          return 'vscode (background service)';
        }
        if (role.includes('source-code editor')) return 'vscode (main process)';
        return 'vscode';
      }
      if (['chrome', 'chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'].includes(normalizedName)) {
        const role = roleDescription.toLowerCase();
        if (role.includes('web browser')) return 'chrome (browser)';
        if (role.includes('renderer')) return `${rawName || 'Chrome'} (renderer)`;
        if (role.includes('graphics process')) return `${rawName || 'Chrome'} (GPU service)`;
        if (role.includes('network service')) return `${rawName || 'Chrome'} (network service)`;
        if (role.includes('utility process')) {
          return `${rawName || 'Chrome'} (background service)`;
        }
      }
      if (normalizedName === 'gnome-shell' && roleDescription.toLowerCase().includes('desktop interface')) {
        return 'gnome-shell (desktop shell)';
      }
      if (['kiro', 'kiro-ide'].includes(normalizedName) && roleDescription.toLowerCase().includes('desktop ide')) {
        return 'kiro (desktop IDE)';
      }
      if (normalizedName.startsWith('codex')) return 'codex (coding agent)';
      if (normalizedName.startsWith('copilot')) return 'copilot (coding assistant)';
      if (normalizedName === 'uvicorn') return 'uvicorn (ASGI server)';
      if (normalizedName === 'dockerd') return 'dockerd (background service)';
      if (['sys-sweep-daemo', 'sys-sweep-daemon'].includes(normalizedName) || rawName === 'sys-sweep-daemo') return 'sys-sweep-daemon (background service)';
      if (['systemd', 'systemd-journald', 'dbus-daemon', 'dbus-broker'].includes(normalizedName)
        && roleDescription !== 'Role unknown from available process metadata.') {
        return `${rawName || executableName} (background service)`;
      }
      return rawName || executableName || '(name unavailable)';
    }

    function getProcessBio(process, includeMetrics = true) {
      const genericReason = 'No configured anomaly was detected in the available process data.';
      const anomalyReason = process.bio && process.bio !== genericReason ? process.bio : '';
      const category = process.category || 'App/Worker';
      const categoryArticle = /^[aeiou]/i.test(category) ? 'an' : 'a';
      const role = process.roleDescription && !process.roleDescription.toLowerCase().includes('role unknown')
        ? process.roleDescription
        : `The operating system lists “${process.osName || process.name}” - executable: ${process.executableName || 'path unavailable'}. It is ${categoryArticle} ${category} process, but its exact purpose is unclear.`;
      const activity = `Currently using ${Number(process.cpu || 0).toFixed(2)}% CPU and ${Number(process.mem || 0).toFixed(2)} MB of memory.`;
      const description = process.isDemo
        ? (process.bio || role)
        : [role, anomalyReason].filter(Boolean).join(' ');
      return includeMetrics ? `${description} ${activity}` : description;
    }

    function hasSpecificProcessInfo(process) {
      const genericReason = 'No configured anomaly was detected in the available process data.';
      return Boolean(process.isDemo
        || (process.roleDescription && !process.roleDescription.toLowerCase().includes('role unknown'))
        || (process.bio && process.bio !== genericReason));
    }

    function getProcessGroupKey(process) {
      const executable = String(process.executableName || process.osName || process.name || '')
        .replace(/\\/g, '/')
        .split('/')
        .pop()
        .toLowerCase()
        .replace(/\.exe$/, '');
      if (['chrome', 'chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'brave', 'brave-browser'].includes(executable)
        || executable.startsWith('chrome_crashpad')) return 'family:chromium-browser';
      if (['code', 'code-oss', 'code-insiders'].includes(executable)) return 'family:vscode';
      if (['kiro', 'kiro-ide'].includes(executable)) return 'family:kiro';
      if (['pipewire', 'pipewire-pulse', 'wireplumber', 'pulseaudio'].includes(executable)) return 'family:audio-stack';
      if (['dockerd', 'containerd', 'containerd-shim', 'runc', 'conmon', 'docker-proxy'].includes(executable)
        || executable.startsWith('containerd-shim-') || executable.startsWith('docker-proxy')) return 'family:container-runtime';
      if (['mongod', 'mongodb', 'mongos', 'mongosh'].includes(executable)) return 'family:mongodb';
      if (executable === 'ibus' || executable.startsWith('ibus-')) return 'family:ibus';
      return `executable:${executable || String(process.name || process.id).trim().toLowerCase()}`;
    }

    function getProcessApplicationLabel(process) {
      const groupKey = getProcessGroupKey(process);
      const knownLabels = {
        'family:chromium-browser': 'Chrome',
        'family:vscode': 'VS Code',
        'family:kiro': 'Kiro',
        'family:audio-stack': 'audio',
        'family:container-runtime': 'container runtime',
        'family:mongodb': 'MongoDB',
        'family:ibus': 'IBus'
      };
      if (knownLabels[groupKey]) return knownLabels[groupKey];
      return String(process.name || process.osName || process.executableName || 'related')
        .replace(/(?:\s+\([^()]*\))+\s*$/, '')
        .trim();
    }

    function groupAndSortProcesses(processes) {
      if (processes.length < 2) return processes;
      const isPriorityProcess = process => ['rogue', 'leaking', 'zombie', 'orphan'].includes(process.type);
      const maxCpu = Math.max(0, ...processes.map(process => Number(process.cpu) || 0));
      const maxMemory = Math.max(0, ...processes.map(process => Number(process.mem) || 0));
      const usageScore = process => {
        const cpu = maxCpu > 0 ? (Number(process.cpu) || 0) / maxCpu : 0;
        const memory = maxMemory > 0 ? (Number(process.mem) || 0) / maxMemory : 0;
        return { cpu, memory, score: Math.max(cpu, memory) };
      };
      const compareUsage = (left, right) => {
        const leftUsage = usageScore(left);
        const rightUsage = usageScore(right);
        return rightUsage.score - leftUsage.score
          || rightUsage.cpu - leftUsage.cpu
          || rightUsage.memory - leftUsage.memory;
      };
      const compareCardOrder = (left, right) => Number(isPriorityProcess(right)) - Number(isPriorityProcess(left)) || compareUsage(left, right);
      const groups = new Map();
      for (const process of processes) {
        const key = getProcessGroupKey(process);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(process);
      }
      const rankedGroups = [...groups.values()].map(group => ({
        processes: group.sort(compareCardOrder),
        hasInfo: group.some(hasSpecificProcessInfo),
        hasPriority: group.some(isPriorityProcess)
      }));
      const priorityProcesses = processes.filter(isPriorityProcess);
      const highestUsageProcess = (priorityProcesses.length ? priorityProcesses : processes).slice().sort(compareUsage)[0];
      const highestUsageGroupKey = getProcessGroupKey(highestUsageProcess);
      const highestUsageGroup = rankedGroups.find(group => getProcessGroupKey(group.processes[0]) === highestUsageGroupKey);
      const remainingGroups = rankedGroups.filter(group => group !== highestUsageGroup);
      remainingGroups.sort((left, right) => {
        if (left.hasPriority !== right.hasPriority) return left.hasPriority ? -1 : 1;
        if (left.hasInfo !== right.hasInfo) return left.hasInfo ? -1 : 1;
        return compareUsage(left.processes[0], right.processes[0]);
      });
      return [
        ...highestUsageGroup.processes,
        ...remainingGroups.flatMap(group => group.processes)
      ];
    }

    function reapProcess(processes, processIdentity, epitaph = 'The process exited after a termination request.', fallbackProcess = null) {
      const lastReapedAt = processes.reduce(
        (latest, process) => process.type === 'dead' ? Math.max(latest, process.reapedAt || 0) : latest,
        0
      );
      const reapedAt = Math.max(Date.now(), lastReapedAt + 1);
      const updatedProcesses = processes.map(process => (process.identityKey || process.id) === processIdentity || process.id === processIdentity
        ? {
            ...process,
            previousType: process.type === 'dead' ? (process.previousType || 'healthy') : process.type,
            type: 'dead',
            terminationPending: false,
            cpuAtDeath: process.cpu,
            cpu: 0,
            memAtDeath: process.mem,
            mem: 0,
            epitaph,
            reapedAt
          }
        : process
      );
      if (fallbackProcess && !updatedProcesses.some(process => (process.identityKey || process.id) === processIdentity)) {
        updatedProcesses.push({
          ...fallbackProcess,
          previousType: fallbackProcess.type,
          type: 'dead',
          terminationPending: false,
          cpuAtDeath: fallbackProcess.cpu,
          cpu: 0,
          memAtDeath: fallbackProcess.mem,
          mem: 0,
          epitaph,
          reapedAt
        });
      }
      const retainedDeadIds = new Set(
        updatedProcesses
          .filter(process => process.type === 'dead')
          .sort((a, b) => (b.reapedAt || 0) - (a.reapedAt || 0))
          .slice(0, MAX_REAPED_PROCESSES)
          .map(process => process.identityKey || process.id)
      );

      return updatedProcesses.filter(process => process.type !== 'dead' || retainedDeadIds.has(process.identityKey || process.id));
    }

    function mergeSnapshotProcesses(previousProcesses, nextProcesses) {
      const deadProcesses = previousProcesses.filter(process => process.type === 'dead');
      const pendingProcesses = previousProcesses.filter(process => process.type !== 'dead' && process.terminationPending);
      const deadIdentities = new Set(deadProcesses.map(process => process.identityKey || process.id));
      const visibleNextProcesses = nextProcesses.filter(process => !deadIdentities.has(process.identityKey || process.id));
      const nextByIdentity = new Map(visibleNextProcesses.map(process => [process.identityKey || process.id, process]));
      const liveProcesses = visibleNextProcesses.map(process => {
        const previousPending = pendingProcesses.find(pending => (pending.identityKey || pending.id) === (process.identityKey || process.id));
        return previousPending ? { ...process, terminationPending: true } : process;
      });

      for (const pending of pendingProcesses) {
        const identity = pending.identityKey || pending.id;
        if (!nextByIdentity.has(identity)) liveProcesses.push(pending);
      }

      const retainedDead = deadProcesses
        .sort((a, b) => (b.reapedAt || 0) - (a.reapedAt || 0))
        .slice(0, MAX_REAPED_PROCESSES);
      return [...liveProcesses, ...retainedDead];
    }

    // Metadata configuration per process state
    const TYPE_META = {
      healthy: {
        label: 'HEALTHY',
        badgeBg: 'bg-emerald-950 text-emerald-400 border-emerald-700',
        border: 'border-emerald-500/40',
        whyCare: 'A healthy process is behaving as expected, but its resource use can change over time.',
        recommendedAction: 'No action is needed unless its CPU or memory use becomes unusual.'
      },
      zombie: {
        label: 'zombie',
        badgeBg: 'bg-lime-950 text-[#a1e335] border-lime-700',
        border: 'border-[#a1e335]/50',
        whyCare: 'A zombie has stopped running, but its parent has not cleared its record. Repeated zombies can point to a cleanup problem.',
        recommendedAction: 'Check the parent process and its application. If zombie entries accumulate, investigate or restart the parent; the zombie itself cannot be stopped again.'
      },
      dead: { label: 'dead', badgeBg: 'bg-slate-900 text-slate-400 border-slate-700', border: 'border-slate-700' },
      leaking: {
        label: 'leaking',
        badgeBg: 'bg-amber-950 text-[#fde68a] border-amber-700',
        border: 'border-[#fde68a]/50',
        whyCare: 'A process that keeps using memory without freeing it can leave less memory for other apps and slow the system down.',
        recommendedAction: 'Watch its memory use and investigate the app. Update or restart it if the growth continues.'
      },
      orphan: {
        label: 'orphan',
        badgeBg: 'bg-purple-950 text-purple-300 border-purple-700',
        border: 'border-purple-500/50',
        whyCare: "Orphan processes aren't necessarily dangerous. However, unexpected ones may indicate an application didn't shut down correctly.",
        recommendedAction: 'Investigate its purpose and resource usage before deciding whether intervention is necessary.'
      },
      rogue: {
        label: 'rogue',
        badgeBg: 'bg-pink-950 text-pink-300 border-pink-700',
        border: 'border-pink-500/50',
        whyCare: 'An unfamiliar process is not automatically harmful, but unexpected activity or high resource use may need a closer look.',
        recommendedAction: 'Verify the program and where it came from. Isolate it while investigating, and stop it only if you confirm it is unsafe.'
      }
    };

    function getProcessGuidance(process) {
      const category = process.category || 'App/Worker';

      if (process.type === 'healthy') {
        return {
          whyCare: 'Its resource use contributes to overall system load.',
          recommendedAction: 'No action is needed based on this snapshot. Check again if resource use rises or the related app or system feature behaves unexpectedly.'
        };
      }

      if (process.type === 'zombie') {
        return {
          whyCare: 'This process has exited, but its parent has not cleared the process record. One zombie usually uses little resource; many lingering entries can point to a parent cleanup problem.',
          recommendedAction: 'The zombie itself cannot be terminated again. Check whether its parent application is accumulating zombie entries; investigate or restart that parent only if there is a recurring problem and it is safe to do so.'
        };
      }

      if (process.type === 'leaking') {
        const impactByCategory = {
          'App/Worker': 'the application and other open work',
          Database: 'the database and applications that depend on it',
          Container: 'the affected container workloads and other applications',
          'Net/Web': 'the network service and applications relying on its connections',
          Security: 'the protection this security service provides',
          System: 'the desktop or operating-system feature this service supports'
        };
        const actionByCategory = {
          'App/Worker': 'Review the application’s own activity, open workspace, extensions, tabs, or workload as relevant to its role. Save work before considering an app restart.',
          Database: 'Review database workload, connections, and configured memory limits. Check the effect on client applications before considering a restart.',
          Container: 'Identify the container workloads using this service and inspect their resource use before changing or restarting container services.',
          'Net/Web': 'Review active requests, connections, and the service using this process. A restart may interrupt network activity.',
          Security: 'Review the security service’s health and logs. Avoid stopping or disabling it while investigating.',
          System: 'Review system logs and the desktop or OS feature using this service. Avoid terminating a core service as a first response.'
        };
        return {
          whyCare: `Continued memory growth can reduce memory available to ${impactByCategory[category] || 'other work'}.`,
          recommendedAction: `${actionByCategory[category] || 'Review the application’s workload and its own resource information.'} Confirm that memory continues to rise in later snapshots before intervening.`
        };
      }

      if (process.type === 'orphan') {
        return {
          whyCare: 'Orphans are not automatically harmful, but an unexpected one can indicate that an application did not clean up its child process.',
          recommendedAction: 'Check whether this process is expected to keep running independently and whether its resource use is changing. If it belongs to an app, close it through that app when possible; do not act on the orphan label alone.'
        };
      }

      if (process.type === 'rogue') {
        return {
          whyCare: 'The rogue label is a reason to verify the process, not proof by itself that it is malicious.',
          recommendedAction: 'Verify the executable, its source, parent, and observed behavior. Do not disable security or system services based only on this label. If you confirm it is unwanted, use the owning application or operating-system tools to address it.'
        };
      }

      return {
        whyCare: process.whyCare || `The daemon reports this process as ${process.type}.`,
        recommendedAction: process.recommendedAction || 'Review the process role and current resource use before taking action.'
      };
    }

    const FILTER_CATEGORY_TYPES = {
      ZOMBIES: 'zombie',
      LEAKS: 'leaking',
      ORPHANS: 'orphan',
      ROGUES: 'rogue',
      HEALTHY: 'healthy'
    };
    const FILTER_CATEGORY_LABELS = {
      ROGUES: 'Rogue',
      LEAKS: 'Leak',
      ZOMBIES: 'Zombie',
      ORPHANS: 'Orphan',
      HEALTHY: 'Healthy'
    };
    const PROCESS_CATEGORIES = ['Security', 'App/Worker', 'Database', 'Container', 'Net/Web', 'System'];
    const DEMO_PROCESS_RECORDS = [
      {
        id: 'ROGUE-01',
        identityKey: 'demo:rogue:01',
        name: 'demo-unknown-updater',
        osName: 'demo-unknown-updater',
        executableName: '/demo-only/demo-unknown-updater',
        roleDescription: 'Simulated unfamiliar background program used to demonstrate the Rogue state. It does not run on the host system.',
        category: 'App/Worker',
        type: 'rogue',
        cpu: 18.42,
        mem: 126.34,
        parent: null,
        time: 2840,
        bio: 'Simulated Rogue example for the dashboard demo. No executable was started and no real process was found.',
        osStatus: 'R',
        startTime: 0,
        isDemo: true
      },
      {
        id: 'ZOMBIE-01',
        identityKey: 'demo:zombie:01',
        name: 'demo-stale-worker',
        osName: 'demo-stale-worker',
        executableName: '/demo-only/demo-stale-worker',
        roleDescription: 'Simulated finished worker kept as an example of a Zombie process entry. It does not run on the host system.',
        category: 'App/Worker',
        type: 'zombie',
        cpu: 0,
        mem: 0.01,
        parent: 'DEMO ID: PARENT-01',
        time: 1260,
        bio: 'Simulated Zombie example for the dashboard demo. No zombie or other process was created on the host.',
        osStatus: 'Z',
        startTime: 0,
        isDemo: true
      },
      {
        id: 'LEAK-01',
        identityKey: 'demo:leak:01',
        name: 'demo-memory-worker',
        osName: 'demo-memory-worker',
        executableName: '/demo-only/demo-memory-worker',
        roleDescription: 'Simulated background worker whose memory use grows over successive samples to demonstrate the Suspected Leak state. It does not run on the host system.',
        category: 'App/Worker',
        type: 'leaking',
        cpu: 8.36,
        mem: 72.5,
        parent: null,
        time: 1860,
        bio: 'Simulated memory-growth example. Its memory reading rises over time in the demo; no executable or host process was created.',
        osStatus: 'R',
        startTime: 0,
        isDemo: true
      },
      {
        id: 'ORPHAN-01',
        identityKey: 'demo:orphan:01',
        name: 'demo-detached-worker',
        osName: 'demo-detached-worker',
        executableName: '/demo-only/demo-detached-worker',
        roleDescription: 'Simulated background worker that remains after its parent exits, demonstrating the Orphan state. It does not run on the host system.',
        category: 'App/Worker',
        type: 'orphan',
        cpu: 3.48,
        mem: 43.2,
        parent: 'DEMO ID: PARENT-02 (exited)',
        time: 3380,
        bio: 'Simulated orphan example. Its demo parent has exited, while the worker remains; no host process was created or changed.',
        osStatus: 'S',
        startTime: 0,
        isDemo: true
      }
    ];

    function getProcessIdLabel(process) {
      return process.isDemo ? `DEMO ID: ${process.id}` : `PID #${process.id}`;
    }

    function getProcessShortName(process) {
      return String(process?.name || '(unknown process)')
        .replace(/(?:\s+\([^()]*\))+\s*$/, '')
        .trim();
    }

    function isSysSweepDaemonProcess(process) {
      return [process.name, process.osName, process.executableName]
        .some(value => String(value || '').toLowerCase().includes('sys-sweep-daemo'));
    }

    function fromDaemonProcess(process, sampledAt) {
      const typeByClassification = {
        healthy: 'healthy',
        zombie: 'zombie',
        orphan: 'orphan',
        suspected_leak: 'leaking',
        rogue: 'rogue'
      };
      const startTime = Number(process.identity.start_time_unix_secs || sampledAt);
      const pid = String(process.identity.pid);
      const executableName = process.executable_name || process.name || '(executable unavailable)';
      const osName = process.name || '(name unavailable)';
      return {
        id: pid,
        identityKey: `${pid}:${startTime}`,
        name: process.display_name || getDisplayProcessName(process),
        osName,
        executableName,
        roleDescription: process.role_description || 'Role unknown from available process metadata.',
        safetyNote: process.safety_note || '',
        category: process.category || 'App/Worker',
        type: typeByClassification[process.classification] || 'healthy',
        isIsolated: Boolean(process.is_isolated),
        cpu: Number(process.cpu_percent || 0),
        mem: Number(process.memory_bytes || 0) / (1024 * 1024),
        parent: process.parent_pid == null ? null : `PID #${process.parent_pid}`,
        time: Math.max(0, sampledAt - startTime),
        bio: process.classification_reason || '',
        osStatus: process.os_status,
        startTime
      };
    }

    function getProcessBarColors(process) {
      const identity = String(process.identityKey || process.id);
      const hash = [...identity].reduce((value, character) => (value * 31 + character.charCodeAt(0)) % 360, 0);
      return {
        cpu: `hsl(${hash}, 76%, 56%)`,
        memory: `hsl(${hash}, 58%, 72%)`
      };
    }

    const PROCESS_CATEGORY_STYLES = {
      Security: { backgroundColor: '#45151b', color: '#fca5a5', borderColor: '#b91c1c' },
      'App/Worker': { backgroundColor: '#172554', color: '#93c5fd', borderColor: '#2563eb' },
      Database: { backgroundColor: '#123528', color: '#86efac', borderColor: '#16a34a' },
      Container: { backgroundColor: '#103a42', color: '#67e8f9', borderColor: '#0891b2' },
      'Net/Web': { backgroundColor: '#3b1d4c', color: '#e9d5ff', borderColor: '#9333ea' },
      System: { backgroundColor: '#49300f', color: '#fde68a', borderColor: '#d97706' }
    };

    function getProcessCategoryStyle(category) {
      return PROCESS_CATEGORY_STYLES[category] || PROCESS_CATEGORY_STYLES.System;
    }

    function isProtectedActionProcess(process) {
      return ['Security', 'System'].includes(process?.category || 'App/Worker');
    }

    function getScatterColorPalette(count) {
      const hotUsageHues = [350, 340, 0];
      const families = [[25, 65], [200, 250], [160, 195], [270, 310], [95, 150], [330, 359], [0, 15]];
      const colors = [];
      for (let index = 0; index < count; index += 1) {
        if (index < hotUsageHues.length) {
          colors.push(`hsl(${hotUsageHues[index]}, 82%, 58%)`);
          continue;
        }
        const familyIndex = (index - hotUsageHues.length) % families.length;
        const familyLayer = Math.floor((index - hotUsageHues.length) / families.length);
        const [start, end] = families[familyIndex];
        const familyHueCount = end - start + 1;
        const hue = start + (familyLayer % familyHueCount);
        const variation = Math.floor(familyLayer / familyHueCount);
        const saturation = Math.max(52, 82 - (variation % 5) * 6);
        const lightness = Math.min(76, 55 + Math.floor(variation / 5) * 3);
        colors.push(`hsl(${hue}, ${saturation}%, ${lightness}%)`);
      }
      return colors;
    }

    function getScatterColorMap(processes) {
      const maxCpu = Math.max(0, ...processes.map(process => Number(process.cpu) || 0));
      const maxMemory = Math.max(0, ...processes.map(process => Number(process.mem) || 0));
      const usageScore = process => Math.max(
        maxCpu > 0 ? (Number(process.cpu) || 0) / maxCpu : 0,
        maxMemory > 0 ? (Number(process.mem) || 0) / maxMemory : 0
      );
      const ranked = [...processes].sort((left, right) => usageScore(right) - usageScore(left)
        || (Number(right.cpu) || 0) - (Number(left.cpu) || 0)
        || (Number(right.mem) || 0) - (Number(left.mem) || 0));
      const colors = getScatterColorPalette(ranked.length);
      return new Map(ranked.map((process, index) => [String(process.identityKey || process.id), colors[index]]));
    }

    function buildProcessChartData(mode, processes) {
      if (mode === 'scatter') {
        const scatterColors = getScatterColorMap(processes);
        return {
          datasets: Object.keys(TYPE_META).map(type => ({
            label: TYPE_META[type].label,
            data: processes
              .filter(process => process.type === type)
              .map(process => ({
                x: process.cpu,
                y: process.mem,
                name: process.name,
                id: process.id,
                isDemo: Boolean(process.isDemo),
                time: process.time
              })),
            backgroundColor: processes
              .filter(process => process.type === type)
              .map(process => scatterColors.get(String(process.identityKey || process.id))),
            borderColor: processes
              .filter(process => process.type === type)
              .map(process => scatterColors.get(String(process.identityKey || process.id))),
            pointRadius: 7,
            pointHoverRadius: 9
          })).filter(dataset => dataset.data.length > 0)
        };
      }

      const cpuAxisMax = getCpuAxisMax(processes);
      const maxMemoryValue = processes.reduce((maximum, process) => Math.max(maximum, process.mem), 0);
      const maxMemory = Math.max(100, Math.ceil(maxMemoryValue / 50) * 50);
      const identityOf = process => process.identityKey || process.id;
      const stableProcesses = [...processes].sort((left, right) => identityOf(left).localeCompare(identityOf(right)));
      const rankedProcesses = [...processes].sort((left, right) => {
        const leftUsage = Math.max(left.cpu / cpuAxisMax, left.mem / maxMemory);
        const rightUsage = Math.max(right.cpu / cpuAxisMax, right.mem / maxMemory);
        return rightUsage - leftUsage || right.cpu - left.cpu || right.mem - left.mem;
      });
      return {
        // Keep each process at a stable data index; only its category position
        // changes when the resource ranking changes.
        labels: rankedProcesses.map(identityOf),
        datasets: [
          {
            label: 'CPU (%)',
            data: stableProcesses.map(process => ({
              x: process.cpu,
              y: identityOf(process),
              identityKey: identityOf(process),
              name: process.name,
              id: process.id,
              time: process.time,
              cpu: process.cpu,
              mem: process.mem
            })),
            parsing: { xAxisKey: 'x', yAxisKey: 'y' },
            backgroundColor: stableProcesses.map(process => getProcessBarColors(process).cpu),
            borderRadius: 3,
            barThickness: 8,
            grouped: true,
            xAxisID: 'xCpu',
            yAxisID: 'y'
          },
          {
            label: 'Memory (MB)',
            data: stableProcesses.map(process => ({
              x: process.mem,
              y: identityOf(process),
              identityKey: identityOf(process),
              name: process.name,
              id: process.id,
              time: process.time,
              cpu: process.cpu,
              mem: process.mem
            })),
            parsing: { xAxisKey: 'x', yAxisKey: 'y' },
            backgroundColor: stableProcesses.map(process => getProcessBarColors(process).memory),
            borderRadius: 3,
            barThickness: 8,
            grouped: true,
            xAxisID: 'xMemory',
            yAxisID: 'y'
          }
        ]
      };
    }

    function getCpuAxisMax(processes) {
      const highestCpu = processes.reduce((maximum, process) => Math.max(maximum, Number(process.cpu) || 0), 0);
      if (highestCpu <= 100) return 100;

      const rawStep = highestCpu / 5;
      const magnitude = 10 ** Math.floor(Math.log10(rawStep));
      const fraction = rawStep / magnitude;
      const step = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * magnitude;
      return Math.ceil(highestCpu / step) * step;
    }

    function getCpuAxisTicks(max) {
      const rawStep = max / 5;
      const magnitude = 10 ** Math.floor(Math.log10(rawStep));
      const fraction = rawStep / magnitude;
      const step = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * magnitude;
      const ticks = [];
      for (let tick = 0; tick < max; tick += step) ticks.push(tick);
      if (ticks[ticks.length - 1] !== max) ticks.push(max);
      return ticks;
    }

    function buildProcessChartOptions(mode, processes, isDarkMode = true) {
      const textColor = isDarkMode ? '#cbd5e1' : '#334155';
      const cpuAxisMax = getCpuAxisMax(processes);
      const maxMemoryValue = processes.reduce((maximum, process) => Math.max(maximum, process.mem), 0);
      const maxMemory = Math.max(100, Math.ceil(maxMemoryValue / 50) * 50);
      const axisFont = {
        family: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
        size: 12
      };
      const axisStyle = {
        ticks: { color: textColor, font: axisFont },
        grid: { color: isDarkMode ? 'rgba(148, 163, 184, 0.12)' : 'rgba(71, 85, 105, 0.18)' }
      };

      return {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 0 },
        animations: mode === 'grouped_bar'
          ? {
              x: { duration: 500, easing: 'easeOutQuart' },
              y: { duration: 500, easing: 'easeOutQuart' }
            }
          : {},
        color: textColor,
        indexAxis: mode === 'grouped_bar' ? 'y' : 'x',
        interaction: { mode: 'nearest', intersect: true },
        layout: {
          padding: mode === 'grouped_bar'
            ? { top: 0, right: 12, bottom: 0, left: 10 }
            : { top: 4, right: 8, bottom: 2, left: 2 }
        },
        plugins: {
          legend: {
            display: false,
            position: 'bottom',
            labels: { color: textColor, boxWidth: 7, boxHeight: 7, padding: 6, font: { size: 7 } }
          },
          tooltip: {
            enabled: mode !== 'scatter',
            external: mode === 'scatter' ? ({ chart, tooltip }) => {
              const parent = chart.canvas.parentElement;
              if (!parent) return;
              let tooltipElement = parent.querySelector('.process-chart-scatter-tooltip');
              if (!tooltipElement) {
                tooltipElement = document.createElement('div');
                tooltipElement.className = 'process-chart-bar-tooltip process-chart-scatter-tooltip';
                tooltipElement.setAttribute('role', 'tooltip');
                parent.appendChild(tooltipElement);
              }
              if (!tooltip || tooltip.opacity === 0) {
                tooltipElement.style.display = 'none';
                return;
              }

              tooltipElement.replaceChildren();
              const titleLines = tooltip.title || [];
              titleLines.forEach((line, index) => {
                const lineElement = document.createElement(index === 0 ? 'strong' : 'span');
                lineElement.textContent = line;
                tooltipElement.appendChild(lineElement);
              });
              (tooltip.body || []).flatMap(body => body.lines || []).forEach(line => {
                const lineElement = document.createElement('span');
                lineElement.textContent = line;
                tooltipElement.appendChild(lineElement);
              });

              tooltipElement.style.display = 'flex';
              const left = chart.canvas.offsetLeft + tooltip.caretX + 12;
              const top = chart.canvas.offsetTop + tooltip.caretY + 12;
              tooltipElement.style.left = `${Math.max(8, Math.min(left, parent.clientWidth - tooltipElement.offsetWidth - 8))}px`;
              tooltipElement.style.top = `${Math.max(8, Math.min(top, parent.clientHeight - tooltipElement.offsetHeight - 8))}px`;
            } : undefined,
            displayColors: false,
            position: 'nearest',
            animation: { duration: 0 },
            callbacks: {
              title(items) {
                const point = items[0]?.raw;
                if (mode === 'scatter') {
                  return point
                    ? [point.name, point.isDemo ? `DEMO ID: ${point.id}` : `PID #${point.id}`]
                    : '';
                }
                return point
                  ? [point.name, formatProcessDuration(point.time)]
                  : '';
              },
              label(context) {
                if (mode === 'scatter') return `CPU: ${context.raw.x.toFixed(2)}% · Memory: ${context.raw.y.toFixed(2)} MB`;
                return context.raw ? `(PID #${context.raw.id})` : '';
              },
              labelTextColor() {
                return mode === 'grouped_bar' ? '#c095fc' : textColor;
              },
              afterLabel(context) {
                if (mode !== 'grouped_bar') return '';
                const point = context.raw;
                return point ? `CPU: ${point.cpu.toFixed(2)}% | MEM: ${point.mem.toFixed(2)}MB` : '';
              }
            }
          }
        },
        scales: mode === 'grouped_bar'
          ? {
              y: {
                ...axisStyle,
                display: false,
                grid: { display: false },
                ticks: { ...axisStyle.ticks, autoSkip: false, display: false }
              },
              xCpu: {
                ...axisStyle,
                type: 'linear',
                position: 'bottom',
                min: 0,
                max: cpuAxisMax,
                display: false,
                grid: { display: false },
                ticks: { ...axisStyle.ticks, display: false },
                title: { display: false }
              },
              xMemory: {
                ...axisStyle,
                type: 'linear',
                position: 'top',
                min: 0,
                max: maxMemory,
                display: false,
                grid: { display: false },
                ticks: { ...axisStyle.ticks, display: false },
                title: { display: false }
              }
            }
          : {
              x: {
                ...axisStyle,
                min: 0,
                max: cpuAxisMax,
                title: { display: true, text: 'CPU %', color: textColor, font: axisFont }
              },
              y: {
                ...axisStyle,
                min: 0,
                max: maxMemory,
                title: { display: true, text: 'Memory (MB)', color: textColor, font: axisFont }
              }
            }
      };
    }

    const PROCESS_AVATAR_SOURCES = {
      healthy: 'assets/images/avatars/healthy.png',
      zombie: 'assets/images/avatars/zombie.png',
      orphan: 'assets/images/avatars/orphan.png',
      rogue: 'assets/images/avatars/rogue.png',
      leaking: 'assets/images/avatars/leaking.png'
    };
    const TOMBSTONE_AVATAR_SOURCES = {
      healthy: 'assets/images/avatars/tombstone-healthy.png',
      zombie: 'assets/images/avatars/tombstone-zombie.png',
      orphan: 'assets/images/avatars/tombstone-orphan.png',
      rogue: 'assets/images/avatars/tombstone-rogue.png',
      leaking: 'assets/images/avatars/tombstone-leaking.png'
    };
    const AMBIENT_MUSIC_SRC = 'assets/audio/music/lilliben-baby-ghosts-creepy-lullaby-ambience-365138.mp3';
    const DEAD_PROCESS_MUSIC_SRC = 'assets/audio/music/kitsunemusic-brahmx27s-lullaby-music-box-wet-170272.mp3';
    const DIGITAL_TAP_SOUND_SRC = 'assets/audio/sounds/soundshelfstudio-ui-tap-digital-513025.mp3';
    const SOFT_TAP_SOUND_SRC = 'assets/audio/sounds/vadim_makes_sound-soft-app-button-tap-sound-5-547873.mp3';

    function ProcessAvatar({ type, isDead = false, className = 'process-avatar-image' }) {
      const sources = isDead ? TOMBSTONE_AVATAR_SOURCES : PROCESS_AVATAR_SOURCES;
      const source = sources[type] || (isDead ? TOMBSTONE_AVATAR_SOURCES.healthy : undefined);
      if (!source) return null;

      return (
        <img
          src={source}
          alt=""
          draggable="false"
          className={className}
        />
      );
    }

    function removeAutoConnectParameter() {
      const cleanUrl = new URL(window.location.href);
      if (!cleanUrl.searchParams.has('connect')) return;
      cleanUrl.searchParams.delete('connect');
      window.history.replaceState(window.history.state, '', `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
    }

    function viewportMeetsMinimum() {
      const width = window.visualViewport?.width || window.innerWidth;
      const height = window.visualViewport?.height || window.innerHeight;
      return width >= 1024 && height >= 658 && width > height && width / height >= 14 / 9;
    }

    function App() {
      const pageParams = new URLSearchParams(window.location.search);
      const isHostedDemoPreview = pageParams.get('demo') === '1';
      const shouldAutoConnect = !isHostedDemoPreview && pageParams.get('connect') === '1';
      const [viewportMeetsMinimumSize, setViewportMeetsMinimumSize] = useState(viewportMeetsMinimum);
      const [showStartupSplash, setShowStartupSplash] = useState(!shouldAutoConnect && !isHostedDemoPreview);
      const [startupCountdown, setStartupCountdown] = useState(5);

      const [processes, setProcesses] = useState(INITIAL_PROCESSES);
      const [demoMode, setDemoMode] = useState(isHostedDemoPreview);
      const [demoProcesses, setDemoProcesses] = useState(DEMO_PROCESS_RECORDS);
      const [demoMetricTick, setDemoMetricTick] = useState(0);
      const [leavingProcesses, setLeavingProcesses] = useState([]);
      const [leavingProcessKeys, setLeavingProcessKeys] = useState([]);
      const [connectionStatus, setConnectionStatus] = useState('disconnected');
      const [connectionEnabled, setConnectionEnabled] = useState(shouldAutoConnect);
      const [hostOs, setHostOs] = useState(null);
      const [isolationSupported, setIsolationSupported] = useState(false);
      const [snapshotSummary, setSnapshotSummary] = useState({ total_visible: 0, kernel_tasks: 0, healthy: 0, zombie: 0, orphan: 0, suspected_leak: 0, rogue: 0 });
      const [snapshotWarning, setSnapshotWarning] = useState('');
      const [selectedProcess, setSelectedProcess] = useState(null);
      const [showKillConfirmation, setShowKillConfirmation] = useState(false);
      const [killAllConfirmationProcesses, setKillAllConfirmationProcesses] = useState(null);
      const [showRepairConfirmation, setShowRepairConfirmation] = useState(false);
      const [showIsolationConfirmation, setShowIsolationConfirmation] = useState(false);
      const [showDemoAuthorization, setShowDemoAuthorization] = useState(false);
      const [demoAuthorizationValue, setDemoAuthorizationValue] = useState('');
      const [filterCategories, setFilterCategories] = useState(['ALL']);
      const [processCategoryFilters, setProcessCategoryFilters] = useState([]);
      const [searchQuery, setSearchQuery] = useState('');
      const searchQueryRef = useRef('');
      const [isProcessScrolling, setIsProcessScrolling] = useState(false);
      const [isChartScrolling, setIsChartScrolling] = useState(false);
      const [chartMode, setChartMode] = useState('grouped_bar');
      const [chartLoadError, setChartLoadError] = useState('');
      const [barTooltip, setBarTooltip] = useState(null);
      const [hasReceivedSnapshot, setHasReceivedSnapshot] = useState(false);
      const [showInitialChartReveal, setShowInitialChartReveal] = useState(false);
      const [isDarkMode, setIsDarkMode] = useState(true);
      const [isAudioOn, setIsAudioOn] = useState(true);
      const [epitaphsHeight, setEpitaphsHeight] = useState(null);
      const [epitaphsMinHeight, setEpitaphsMinHeight] = useState(null);
      const isDeadProcessPopupOpen = selectedProcess?.type === 'dead';
      const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
      const eventSourceRef = useRef(null);
      const daemonProbeRef = useRef(null);
      const lastSampleAtRef = useRef(null);
      const lastUiUpdateAtRef = useRef(0);
      const hasConnectedRef = useRef(false);
      const connectionFailureLoggedRef = useRef(false);
      const samplingErrorLoggedRef = useRef(false);
      const staleLoggedRef = useRef(false);
      const visibilityWarningLoggedRef = useRef(false);
      const backgroundMusicRef = useRef(null);
      const deadProcessMusicRef = useRef(null);
      const activeProcessPresenceRef = useRef(new Map());
      const healthyCardIdentityRef = useRef([]);
      const cardOrderIdentityRef = useRef([]);
      const processExitTimersRef = useRef(new Map());
      const processChartCanvasRef = useRef(null);
      const processChartRef = useRef(null);
      const processScrollTimeoutRef = useRef(null);
      const chartScrollTimeoutRef = useRef(null);
      const chartRevealTimerRef = useRef(null);
      const initialChartRevealPlayedRef = useRef(false);
      const epitaphsSectionRef = useRef(null);
      const epitaphsConsoleRef = useRef(null);
      const epitaphsMinimumHeightRef = useRef(null);
      const epitaphsResizePointerRef = useRef(null);
      const [logs, setLogs] = useState([
        isHostedDemoPreview
          ? '[DEMO] Online preview loaded. All process cards and actions are simulated; no daemon is connected.'
          : '[SYSTEM READY] Read-only monitor ready. Press CONNECT to stream live process data.'
      ]);
      searchQueryRef.current = searchQuery;

      const playTapSound = (source) => {
        try {
          const sound = new Audio(source);
          sound.volume = 0.65;
          const playback = sound.play();
          playback?.catch(() => {});
        } catch (error) {}
      };

      useEffect(() => {
        const updateViewportConstraint = () => setViewportMeetsMinimumSize(viewportMeetsMinimum());
        window.addEventListener('resize', updateViewportConstraint);
        window.visualViewport?.addEventListener('resize', updateViewportConstraint);
        return () => {
          window.removeEventListener('resize', updateViewportConstraint);
          window.visualViewport?.removeEventListener('resize', updateViewportConstraint);
        };
      }, []);

      useEffect(() => {
        if (!showStartupSplash) return undefined;
        if (startupCountdown <= 0) {
          setShowStartupSplash(false);
          return undefined;
        }
        const timer = setTimeout(() => setStartupCountdown(current => current - 1), 1000);
        return () => clearTimeout(timer);
      }, [showStartupSplash, startupCountdown]);

      useEffect(() => {
        if (!shouldAutoConnect) return;
        removeAutoConnectParameter();
      }, []);

      const getEpitaphsMinimumHeight = () => {
        const section = epitaphsSectionRef.current;
        if (!section) return 0;
        if (epitaphsMinimumHeightRef.current === null) {
          const initialHeight = section.getBoundingClientRect().height;
          epitaphsMinimumHeightRef.current = initialHeight;
          setEpitaphsMinHeight(initialHeight);
        }
        return epitaphsMinimumHeightRef.current;
      };

      const startEpitaphsResize = (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const section = epitaphsSectionRef.current;
        if (!section) return;
        const minimumHeight = getEpitaphsMinimumHeight();
        const startHeight = epitaphsHeight ?? section.getBoundingClientRect().height;
        epitaphsResizePointerRef.current = {
          pointerId: event.pointerId,
          startY: event.clientY,
          startHeight,
          minimumHeight
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      };

      const moveEpitaphsResize = (event) => {
        const drag = epitaphsResizePointerRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const maximumHeight = Math.max(drag.minimumHeight, window.innerHeight - 58);
        const nextHeight = Math.min(maximumHeight, Math.max(drag.minimumHeight, drag.startHeight + drag.startY - event.clientY));
        setEpitaphsHeight(nextHeight);
      };

      const stopEpitaphsResize = (event) => {
        if (epitaphsResizePointerRef.current?.pointerId === event.pointerId) {
          epitaphsResizePointerRef.current = null;
        }
      };

      const handleEpitaphsResizeKeyDown = (event) => {
        const increments = { ArrowUp: 24, ArrowDown: -24, PageUp: 100, PageDown: -100 };
        if (event.key === 'Home') {
          event.preventDefault();
          setEpitaphsHeight(getEpitaphsMinimumHeight());
          return;
        }
        if (!increments[event.key]) return;
        event.preventDefault();
        const section = epitaphsSectionRef.current;
        if (!section) return;
        const minimumHeight = getEpitaphsMinimumHeight();
        const currentHeight = epitaphsHeight ?? section.getBoundingClientRect().height;
        const maximumHeight = Math.max(minimumHeight, window.innerHeight - 58);
        setEpitaphsHeight(Math.min(maximumHeight, Math.max(minimumHeight, currentHeight + increments[event.key])));
      };

      const clearLiveProcessData = () => {
        setProcesses([]);
        setHostOs(null);
        setIsolationSupported(false);
        setSnapshotSummary({ total_visible: 0, kernel_tasks: 0, healthy: 0, zombie: 0, orphan: 0, suspected_leak: 0, rogue: 0 });
        setHasReceivedSnapshot(false);
        setShowInitialChartReveal(false);
        initialChartRevealPlayedRef.current = false;
        clearTimeout(chartRevealTimerRef.current);
        healthyCardIdentityRef.current = [];
        cardOrderIdentityRef.current = [];
        lastSampleAtRef.current = null;
      };

      const applyDaemonSnapshot = (event) => {
          try {
            const payload = JSON.parse(event.data);
            setConnectionStatus('connected');
            setHostOs(payload.host_os || null);
            setIsolationSupported(Boolean(payload.isolation_supported));
            setHasReceivedSnapshot(true);
            if (!initialChartRevealPlayedRef.current) {
              initialChartRevealPlayedRef.current = true;
              setShowInitialChartReveal(true);
              chartRevealTimerRef.current = setTimeout(() => setShowInitialChartReveal(false), 550);
            }
            lastSampleAtRef.current = payload.sampled_at_unix_secs || null;
            samplingErrorLoggedRef.current = false;
            staleLoggedRef.current = false;
            const now = Date.now();
            if (now - lastUiUpdateAtRef.current < UI_METRICS_INTERVAL_MS) return;
            lastUiUpdateAtRef.current = now;
            setSnapshotSummary(payload.counts || {});
            const warnings = (payload.warnings || []).join(' ');
            setSnapshotWarning(warnings);
            if (warnings && !visibilityWarningLoggedRef.current) addLog(`[VISIBILITY NOTE] ${warnings}`);
            visibilityWarningLoggedRef.current = Boolean(warnings);
            if (!searchQueryRef.current.trim()) {
              const liveProcesses = (payload.processes || []).map(process => fromDaemonProcess(process, payload.sampled_at_unix_secs));
              setProcesses(previous => mergeSnapshotProcesses(previous, liveProcesses));
            }
          } catch (error) {
            setConnectionStatus('disconnected');
            setSnapshotWarning('The daemon sent a snapshot the dashboard could not read.');
          }
      };

      const connectToDaemon = () => {
        if (eventSourceRef.current || daemonProbeRef.current) return;
        const isDaemonOrigin = window.location.port === '8765'
          && ['127.0.0.1', 'localhost'].includes(window.location.hostname);
        if (!isDaemonOrigin) {
          setConnectionStatus('connecting');
          setSnapshotWarning('Locating the local Sys Sweep daemon.');
          const controller = new AbortController();
          daemonProbeRef.current = controller;
          const timeout = setTimeout(() => controller.abort('timeout'), 2500);
          fetch('http://127.0.0.1:8765/', {
            mode: 'no-cors',
            cache: 'no-store',
            signal: controller.signal,
            targetAddressSpace: 'loopback'
          })
            .then(() => window.location.assign('http://127.0.0.1:8765/?connect=1'))
            .catch(async () => {
              if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
              let loopbackPermission = 'unknown';
              try {
                const permission = await navigator.permissions?.query({ name: 'loopback-network' });
                loopbackPermission = permission?.state || 'unknown';
              } catch (error) {
                // Older browsers do not expose the Loopback Network permission.
              }
              const connectionProblem = loopbackPermission === 'denied'
                ? 'This browser has blocked local daemon access. Allow Loopback network access for this page in browser site settings.'
                : controller.signal.aborted
                  ? 'The local Sys Sweep daemon did not respond.'
                  : 'The local Sys Sweep daemon could not be reached.';
              const nextStep = loopbackPermission === 'denied'
                ? 'Then retry CONNECT.'
                : 'If a local-network permission prompt appears, allow it and retry CONNECT.';
              setConnectionStatus('disconnected');
              setSnapshotWarning(`${connectionProblem} ${nextStep}`);
              addLog(`[CONNECTION ERROR] ${connectionProblem} ${nextStep}`);
            })
            .finally(() => {
              clearTimeout(timeout);
              if (daemonProbeRef.current === controller) daemonProbeRef.current = null;
            });
          return;
        }
        setConnectionEnabled(true);
        setConnectionStatus('connecting');
        setSnapshotWarning('Waiting for the local daemon snapshot.');
        addLog('[CONNECT] Requesting a live connection to the local daemon.');
      };

      useEffect(() => {
        if (!connectionEnabled) return;
        const eventParams = new URLSearchParams();
        if (filterCategories.includes('HEALTHY')) eventParams.set('include_healthy', 'true');
        if (processCategoryFilters.length) eventParams.set('category', processCategoryFilters.join(','));
        const eventQuery = eventParams.toString();
        const source = new EventSource(`/api/v1/events${eventQuery ? `?${eventQuery}` : ''}`);
        eventSourceRef.current = source;
        source.addEventListener('open', () => {
          lastUiUpdateAtRef.current = 0;
          setConnectionStatus('connected');
          if (!hasConnectedRef.current) addLog('[CONNECTION] Connected to the local daemon.');
          hasConnectedRef.current = true;
          connectionFailureLoggedRef.current = false;
        });
        source.addEventListener('snapshot', applyDaemonSnapshot);
        source.addEventListener('sampling-error', (event) => {
          try {
            const payload = JSON.parse(event.data);
            setConnectionStatus('stale');
            setSnapshotWarning(payload.error?.message || 'The daemon could not sample process data.');
            if (!samplingErrorLoggedRef.current) addLog(`[SAMPLING WARNING] ${payload.error?.message || 'The daemon could not sample process data.'}`);
          } catch (error) {
            setConnectionStatus('stale');
            setSnapshotWarning('The daemon could not sample process data.');
            if (!samplingErrorLoggedRef.current) addLog('[SAMPLING WARNING] The daemon could not sample process data.');
          }
          samplingErrorLoggedRef.current = true;
        });
        source.onerror = () => {
          if (source.readyState === EventSource.CONNECTING) {
            setConnectionStatus('connecting');
            if (!connectionFailureLoggedRef.current) {
              if (hasConnectedRef.current) addLog('[CONNECTION] Stream interrupted; waiting for the daemon to reconnect.');
              else addLog('[CONNECTION] Could not reach the local Sys Sweep daemon. Open Sys Sweep and try CONNECT again.');
              connectionFailureLoggedRef.current = true;
            }
          } else {
            setConnectionStatus('disconnected');
            setConnectionEnabled(false);
          }
        };
        return () => {
          source.close();
          if (eventSourceRef.current === source) eventSourceRef.current = null;
        };
      }, [connectionEnabled, filterCategories, processCategoryFilters]);

      const disconnectFromDaemon = () => {
        removeAutoConnectParameter();
        daemonProbeRef.current?.abort();
        daemonProbeRef.current = null;
        eventSourceRef.current?.close();
        eventSourceRef.current = null;
        setConnectionEnabled(false);
        setConnectionStatus('disconnected');
        hasConnectedRef.current = false;
        connectionFailureLoggedRef.current = false;
        clearLiveProcessData();
        setSnapshotWarning('Disconnected by the user.');
        addLog('[DISCONNECT] Live dashboard connection closed. The daemon process is still running.');
      };

      useEffect(() => {
        if (connectionEnabled && connectionStatus !== 'disconnected') return;
        clearLiveProcessData();
        setDemoMode(false);
        setDemoProcesses(DEMO_PROCESS_RECORDS);
        setSelectedProcess(null);
        setShowKillConfirmation(false);
        setKillAllConfirmationProcesses(null);
        setShowRepairConfirmation(false);
        setShowIsolationConfirmation(false);
      }, [connectionEnabled, connectionStatus]);

      useEffect(() => () => {
        daemonProbeRef.current?.abort();
        eventSourceRef.current?.close();
        clearTimeout(chartRevealTimerRef.current);
      }, []);

      useEffect(() => {
        if (!searchQuery.trim() || !connectionEnabled) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
          try {
            const searchParams = new URLSearchParams({ search: searchQuery.trim() });
            if (processCategoryFilters.length) searchParams.set('category', processCategoryFilters.join(','));
            const response = await fetch(`/api/v1/snapshot?${searchParams}`, { signal: controller.signal });
            if (!response.ok) throw new Error(`Snapshot request failed (${response.status})`);
            const payload = await response.json();
            setSnapshotSummary(payload.counts || {});
            setHostOs(payload.host_os || null);
            setIsolationSupported(Boolean(payload.isolation_supported));
            setHasReceivedSnapshot(true);
            if (!initialChartRevealPlayedRef.current) {
              initialChartRevealPlayedRef.current = true;
              setShowInitialChartReveal(true);
              chartRevealTimerRef.current = setTimeout(() => setShowInitialChartReveal(false), 550);
            }
            lastSampleAtRef.current = payload.sampled_at_unix_secs || null;
            lastUiUpdateAtRef.current = Date.now();
            const warnings = (payload.warnings || []).join(' ');
            setSnapshotWarning(warnings);
            if (warnings && !visibilityWarningLoggedRef.current) addLog(`[VISIBILITY NOTE] ${warnings}`);
            visibilityWarningLoggedRef.current = Boolean(warnings);
            const liveProcesses = (payload.processes || []).map(process => fromDaemonProcess(process, payload.sampled_at_unix_secs));
            setProcesses(previous => mergeSnapshotProcesses(previous, liveProcesses));
          } catch (error) {
            if (error.name !== 'AbortError') {
              setConnectionStatus('disconnected');
              setConnectionEnabled(false);
              setSnapshotWarning('Search could not reach the local daemon.');
              addLog('[SEARCH ERROR] Search could not reach the local daemon.');
            }
          }
        }, 250);
        return () => {
          clearTimeout(timer);
          controller.abort();
        };
      }, [searchQuery, connectionEnabled, processCategoryFilters]);

      useEffect(() => {
        const timer = setInterval(() => {
          if (connectionEnabled && connectionStatus === 'connected' && lastSampleAtRef.current && Date.now() / 1000 - lastSampleAtRef.current > 4) {
            setConnectionStatus('stale');
            if (!staleLoggedRef.current) addLog('[STALE DATA] No fresh process snapshot has arrived for more than four seconds.');
            staleLoggedRef.current = true;
          }
        }, 1000);
        return () => clearInterval(timer);
      }, [connectionStatus, connectionEnabled]);

      useEffect(() => {
        document.body.classList.toggle('light-theme', !isDarkMode);
        return () => document.body.classList.remove('light-theme');
      }, [isDarkMode]);

      const playTone = (freq, duration = 0.15) => {
        if (!isAudioOn) return;
        try {
          const ctx = new (window.AudioContext || window.webkitAudioContext)();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, ctx.currentTime);
          gain.gain.setValueAtTime(0.08, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + duration);
        } catch (e) {}
      };

      const startAudioFromUserGesture = () => {
        const targetAudio = isDeadProcessPopupOpen ? deadProcessMusicRef.current : backgroundMusicRef.current;
        const otherAudio = isDeadProcessPopupOpen ? backgroundMusicRef.current : deadProcessMusicRef.current;
        if (!targetAudio || !otherAudio) return;

        otherAudio.pause();
        otherAudio.volume = 0;
        if (!targetAudio.dataset.sysSweepStarted) {
          try { targetAudio.currentTime = 0; } catch (error) {}
        }
        targetAudio.muted = false;
        targetAudio.volume = 0;
        const playback = targetAudio.play();
        playback.then(() => {
          targetAudio.dataset.sysSweepStarted = 'true';
          targetAudio.volume = 1;
          setAudioPlaybackBlocked(false);
        }).catch((error) => {
          if (error.name === 'NotAllowedError') setAudioPlaybackBlocked(true);
          else console.error('Background music playback failed.', error);
        });
      };

      const handleAudioToggle = () => {
        playTapSound(SOFT_TAP_SOUND_SRC);
        if (!isAudioOn || audioPlaybackBlocked) {
          setIsAudioOn(true);
          startAudioFromUserGesture();
          return;
        }
        setIsAudioOn(false);
      };

      useEffect(() => {
        const ambientAudio = backgroundMusicRef.current;
        const deadProcessAudio = deadProcessMusicRef.current;
        if (!ambientAudio || !deadProcessAudio) return;

        if (!isAudioOn) {
          ambientAudio.pause();
          deadProcessAudio.pause();
          ambientAudio.volume = 0;
          deadProcessAudio.volume = 0;
          setAudioPlaybackBlocked(false);
          return;
        }

        const targetAudio = isDeadProcessPopupOpen ? deadProcessAudio : ambientAudio;
        const otherAudio = isDeadProcessPopupOpen ? ambientAudio : deadProcessAudio;
        const targetSource = isDeadProcessPopupOpen ? DEAD_PROCESS_MUSIC_SRC : AMBIENT_MUSIC_SRC;

        let isCancelled = false;
        let animationFrame;
        let retryPlayback;
        let playbackAttempt = 0;
        const removeRetryHandlers = () => {
          if (!retryPlayback) return;
          document.removeEventListener('pointerdown', retryPlayback);
          document.removeEventListener('keydown', retryPlayback);
          retryPlayback = null;
        };
        const installRetryHandlers = () => {
          if (retryPlayback) return;
          retryPlayback = () => {
            removeRetryHandlers();
            startPlayback();
          };
          document.addEventListener('pointerdown', retryPlayback);
          document.addEventListener('keydown', retryPlayback);
        };
        const reportPlaybackError = (error) => {
          if (!isCancelled) {
            console.error(`Background music playback failed for ${targetSource}.`, error);
          }
        };

        const fadeDurationMs = isDeadProcessPopupOpen ? 1000 : 1500;

        const animateVolume = (audio, targetVolume, onComplete) => {
          if (isCancelled) return;
          const startingVolume = audio.volume;
          const startedAt = performance.now();
          const fadeFrame = (now) => {
            if (isCancelled) return;
            const progress = Math.min((now - startedAt) / fadeDurationMs, 1);
            audio.volume = Math.max(0, Math.min(1, startingVolume + (targetVolume - startingVolume) * progress));
            if (progress === 1) {
              audio.volume = targetVolume;
              onComplete?.();
              return;
            }
            animationFrame = requestAnimationFrame(fadeFrame);
          };
          animationFrame = requestAnimationFrame(fadeFrame);
        };

        const startPlayback = () => {
          if (isCancelled) return;
          otherAudio.pause();
          otherAudio.volume = 0;
          const attempt = ++playbackAttempt;
          if (!targetAudio.dataset.sysSweepStarted) {
            try { targetAudio.currentTime = 0; } catch (error) {}
          }
          // Start inaudibly so browsers that allow muted autoplay can begin playback,
          // then unmute and fade in after the play request succeeds.
          targetAudio.muted = true;
          targetAudio.volume = 0;

          const playback = targetAudio.play();
          playback.then(() => {
            if (isCancelled || attempt !== playbackAttempt) return;
            removeRetryHandlers();
            targetAudio.dataset.sysSweepStarted = 'true';
            targetAudio.muted = false;
            setAudioPlaybackBlocked(false);
            animateVolume(targetAudio, 1);
          }).catch((error) => {
            if (isCancelled || attempt !== playbackAttempt) return;
            if (error.name === 'NotAllowedError') {
              setAudioPlaybackBlocked(true);
              installRetryHandlers();
              return;
            }
            reportPlaybackError(error);
          });
        };

        const fadeOutOtherAudio = () => {
          if (otherAudio.paused || otherAudio.volume === 0) {
            otherAudio.pause();
            otherAudio.volume = 0;
            startPlayback();
            return;
          }

          animateVolume(otherAudio, 0, () => {
            otherAudio.pause();
            otherAudio.volume = 0;
            startPlayback();
          });
        };

        installRetryHandlers();
        const resumeVisiblePlayback = () => {
          if (isCancelled || document.visibilityState !== 'visible') return;
          if (targetAudio.paused) {
            startPlayback();
            return;
          }
          if (animationFrame) cancelAnimationFrame(animationFrame);
          animateVolume(targetAudio, 1);
        };
        document.addEventListener('visibilitychange', resumeVisiblePlayback);
        window.addEventListener('pageshow', resumeVisiblePlayback);
        fadeOutOtherAudio();
        return () => {
          isCancelled = true;
          if (animationFrame) cancelAnimationFrame(animationFrame);
          removeRetryHandlers();
          document.removeEventListener('visibilitychange', resumeVisiblePlayback);
          window.removeEventListener('pageshow', resumeVisiblePlayback);
        };
      }, [isAudioOn, isDeadProcessPopupOpen]);

      useEffect(() => {
        if (chartMode !== 'scatter') return;
        if (!processChartCanvasRef.current) return;
        if (!window.Chart) {
          setChartLoadError('Chart.js could not be loaded. Check your connection and reload the dashboard.');
          return;
        }

        processChartRef.current = new window.Chart(processChartCanvasRef.current, {
          type: 'scatter',
          data: { labels: [], datasets: [] },
          options: buildProcessChartOptions('scatter', [], isDarkMode)
        });
        setChartLoadError('');

        return () => {
          processChartRef.current?.destroy();
          processChartRef.current = null;
        };
      }, [chartMode, connectionEnabled, connectionStatus]);

      const activeCount = snapshotSummary.total_visible ?? 0;
      const kernelTaskCount = snapshotSummary.kernel_tasks ?? 0;
      const zombieCount = snapshotSummary.zombie ?? 0;
      const leakCount = snapshotSummary.suspected_leak ?? 0;
      const orphanCount = snapshotSummary.orphan ?? 0;
      const rogueCount = snapshotSummary.rogue ?? 0;
      const healthyCount = snapshotSummary.healthy ?? 0;
      const healthScore = activeCount > 0 ? Math.round((healthyCount / activeCount) * 100) : null;
      const isMonitoring = connectionEnabled && ['connected', 'stale'].includes(connectionStatus);
      const showDashboardContent = isMonitoring || (isHostedDemoPreview && demoMode);
      const selectedIsolationSupported = selectedProcess?.isDemo || isolationSupported;

      const getHealthColor = (value) => {
        if (value <= 30) return { textClass: 'text-[#e18e8e]', fillColor: '#e18e8e' };
        if (value <= 49) return { textClass: 'text-[#ffba65]', fillColor: '#ffba65' };
        if (value <= 79) return { textClass: 'text-[#fde68a]', fillColor: '#fde68a' };
        return { textClass: 'text-[#34d399]', fillColor: '#34d399' };
      };
      const healthColor = healthScore === null
        ? { textClass: 'text-gray-300', fillColor: '#cbd5e1' }
        : getHealthColor(healthScore);

      const getResourceColor = (value) => {
        if (value <= 30) return '#34d399';
        if (value <= 49) return '#fde68a';
        if (value <= 79) return '#ffba65';
        return '#e18e8e';
      };

      const addLog = (text) => {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
        setLogs(prev => [...prev, `[${time}] ${text}`].slice(-30));
      };

      const handleDemoModeToggle = () => {
        if (isHostedDemoPreview) {
          setDemoMetricTick(0);
          setDemoProcesses(DEMO_PROCESS_RECORDS);
          setSelectedProcess(null);
          setShowKillConfirmation(false);
          setKillAllConfirmationProcesses(null);
          setShowRepairConfirmation(false);
          setShowIsolationConfirmation(false);
          setShowDemoAuthorization(false);
          setDemoAuthorizationValue('');
          addLog('[DEMO] Online preview reset. Simulated examples restored; no host processes were changed.');
          setDemoMode(true);
          return;
        }
        if (demoMode) {
          if (selectedProcess?.isDemo) setSelectedProcess(null);
          setShowKillConfirmation(false);
          setKillAllConfirmationProcesses(null);
          setShowRepairConfirmation(false);
          addLog('[DEMO] Simulated process examples removed. No host processes were changed.');
        } else {
          setDemoMetricTick(0);
          setDemoProcesses(DEMO_PROCESS_RECORDS);
          addLog('[DEMO] Simulated Rogue, Zombie, Leak, and Orphan examples added. No host processes were created or changed.');
        }
        setDemoMode(!demoMode);
      };

      const handleRepair = (proc) => {
        setShowRepairConfirmation(false);
        playTone(520, 0.2);
        if (proc.isDemo) {
          const identity = proc.identityKey || proc.id;
          if (proc.type === 'zombie') {
            setDemoProcesses(prev => prev.filter(process => (process.identityKey || process.id) !== identity));
            addLog(`[SIMULATED] [REPAIR & PATCH] The simulated parent cleanup cleared stale zombie entry ${getProcessIdLabel(proc)} (${proc.name}). It was removed from the dashboard without entering the Crypt; no host process was changed.`);
          } else {
            healthyCardIdentityRef.current = [identity, ...healthyCardIdentityRef.current.filter(cardIdentity => cardIdentity !== identity)].slice(0, MAX_HEALTHY_CARDS);
            setFilterCategories(['ALL']);
            setDemoProcesses(prev => prev.map(process => (process.identityKey || process.id) === identity
              ? {
                  ...process,
                  type: 'healthy',
                  cpu: 1.24,
                  mem: 64.8,
                  isPatched: true,
                  roleDescription: 'Simulated background updater after a successful demo repair and patch.',
                  bio: 'The demo repair restored normal activity and reduced resource use. This simulated process remains on the dashboard as healthy; no host process or software was changed.',
                  osStatus: 'S'
                }
              : process));
            addLog(`[SIMULATED] [REPAIR & PATCH] ${getProcessIdLabel(proc)} (${proc.name}) restored to a healthy demo state with lower CPU and memory use. No host process or software was changed.`);
          }
          setSelectedProcess(null);
          return;
        }
        setProcesses(prev => reapProcess(prev, proc.identityKey || proc.id, 'Repair & Patch was simulated; the host process was not changed.'));
        addLog(`[SIMULATED] [REPAIR & PATCH] PID #${proc.id} (${proc.name}) moved to the Crypt in the demo. No patch was created.`);
        setSelectedProcess(null);
      };

      const waitForTermination = async (proc, epitaph = 'The process exited after Sys Sweep sent the termination signal.') => {
        const identity = proc.identityKey || proc.id;
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await new Promise(resolve => setTimeout(resolve, 1000));
          try {
            const response = await fetch(`/api/v1/snapshot?search=${encodeURIComponent(proc.id)}`);
            if (!response.ok) continue;
            const payload = await response.json();
            const sameProcessRemains = (payload.processes || []).some(process =>
              String(process.identity.pid) === String(proc.id)
              && Number(process.identity.start_time_unix_secs) === Number(proc.startTime)
              && process.classification !== 'zombie'
            );
            if (!sameProcessRemains) {
              setProcesses(previous => reapProcess(previous, identity, epitaph, proc));
              addLog(`[KILL CONFIRMED] PID #${proc.id} - ${proc.name} exited.`);
              return;
            }
          } catch (error) {
            if (error.name === 'AbortError') return;
          }
        }

        setProcesses(previous => previous.map(process => (process.identityKey || process.id) === identity
          ? { ...process, terminationPending: false }
          : process));
        addLog(`[KILL PENDING] PID #${proc.id} - ${proc.name} has not exited yet. It remains in the live process list.`);
      };

      const handleKill = async (proc, options = {}) => {
        const identity = proc.identityKey || proc.id;
        const epitaph = options.groupEpitaph || 'The process exited after Sys Sweep sent the termination signal.';
        if (proc.isDemo) {
          playTone(220, 0.25);
          const demoEpitaph = options.isKillAll
            ? `You simulated terminating all related ${getProcessApplicationLabel(proc)} processes. No host process was terminated.`
            : 'Demo kill simulated; the example was moved to the Crypt. No host process was terminated.';
          setDemoProcesses(previous => reapProcess(previous, identity, demoEpitaph, proc));
          addLog(`[SIMULATED] [KILL] ${getProcessIdLabel(proc)} (${proc.name}) moved to the Crypt. No host process was terminated.`);
          setSelectedProcess(null);
          return true;
        }
        try {
          const params = new URLSearchParams({
            pid: String(proc.id),
            start_time_unix_secs: String(proc.startTime)
          });
          const response = await fetch(`/api/v1/processes/terminate?${params}`, { method: 'POST' });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error?.message || 'The daemon could not terminate this process.');

          playTone(220, 0.25);
          setSelectedProcess(null);
          if (payload.status === 'termination_requested') {
            setProcesses(previous => previous.map(process => (process.identityKey || process.id) === identity
              ? { ...process, terminationPending: true }
              : process));
            addLog(`[KILL REQUESTED] PID #${proc.id} - ${proc.name}. Waiting for the operating system to confirm exit.`);
            void waitForTermination(proc, epitaph);
          } else {
            setProcesses(previous => reapProcess(previous, identity, epitaph, proc));
            addLog(`[KILL CONFIRMED] PID #${proc.id} - ${proc.name}. ${payload.message || 'The process exited.'}`);
            if (payload.status === 'daemon_stopping') {
              eventSourceRef.current?.close();
              eventSourceRef.current = null;
              setConnectionEnabled(false);
              setConnectionStatus('disconnected');
              setSnapshotWarning('The Sys Sweep daemon stopped because its process was terminated.');
            }
          }
          return true;
        } catch (error) {
          const processAlreadyGone = /already exited|already stopped|now belongs to a different process/i.test(error.message);
          if (!options.isKillAll) addLog(`[KILL FAILED] PID #${proc.id} (${proc.name}): ${error.message}`);
          if (options.isKillAll && processAlreadyGone) {
            setProcesses(previous => reapProcess(previous, identity, epitaph, proc));
          }
          setSnapshotWarning(error.message);
          setShowKillConfirmation(false);
          setKillAllConfirmationProcesses(null);
          setSelectedProcess(null);
          return Boolean(options.isKillAll && processAlreadyGone);
        }
      };

      const handleKillAllRelated = async (relatedProcesses) => {
        setKillAllConfirmationProcesses(null);
        const appLabel = getProcessApplicationLabel(relatedProcesses[0]);
        const groupEpitaph = `You terminated all related ${appLabel} processes.`;
        const failedProcesses = [];
        for (const process of relatedProcesses) {
          const succeeded = await handleKill(process, { isKillAll: true, groupEpitaph });
          if (!succeeded) failedProcesses.push(process);
        }
        if (failedProcesses.length) {
          addLog(`[KILL ALL INCOMPLETE] Termination could not be requested for ${failedProcesses.length} related ${appLabel} process${failedProcesses.length === 1 ? '' : 'es'}.`);
        }
        setSelectedProcess(null);
      };

      const handleIsolate = async (proc) => {
        playTone(440, 0.15);
        if (proc.isDemo) {
          const identity = proc.identityKey || proc.id;
          const nextIsolatedState = !proc.isIsolated;
          setDemoProcesses(previous => previous.map(process => (process.identityKey || process.id) === identity
            ? { ...process, isIsolated: nextIsolatedState }
            : process));
          setSelectedProcess(previous => previous && (previous.identityKey || previous.id) === identity
            ? { ...previous, isIsolated: nextIsolatedState }
            : previous);
          addLog(nextIsolatedState
            ? `[SIMULATED] [ISOLATE] ${getProcessIdLabel(proc)} (${proc.name}): IPv4/IPv6 network access blocked for this demo process. It remains running; CPU and memory are unchanged. No sandbox or host process was changed.`
            : `[SIMULATED] [ISOLATE] ${getProcessIdLabel(proc)} (${proc.name}): simulated IPv4/IPv6 network block released. The demo process remains running; no host process was changed.`);
          return;
        }
        const identity = proc.identityKey || proc.id;
        const endpoint = proc.isIsolated ? 'release-isolation' : 'isolate';
        try {
          const params = new URLSearchParams({
            pid: String(proc.id),
            start_time_unix_secs: String(proc.startTime)
          });
          const response = await fetch(`/api/v1/processes/${endpoint}?${params}`, { method: 'POST' });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error?.message || 'The system manager could not change this process network policy.');

          const isIsolated = endpoint === 'isolate';
          setProcesses(previous => previous.map(process => (process.identityKey || process.id) === identity
            ? { ...process, isIsolated }
            : process));
          setSelectedProcess(previous => previous && (previous.identityKey || previous.id) === identity
            ? { ...previous, isIsolated }
            : previous);
          addLog(`[${isIsolated ? 'ISOLATION CONFIRMED' : 'ISOLATION RELEASED'}] PID #${proc.id} (${proc.name}): ${payload.message}`);
        } catch (error) {
          addLog(`[ISOLATION FAILED] PID #${proc.id} (${proc.name}): ${error.message}`);
          setSnapshotWarning(error.message);
          setShowIsolationConfirmation(false);
          setSelectedProcess(null);
        }
      };

      const toggleFilterCategory = (category) => {
        setFilterCategories(current => {
          const next = current.includes(category)
            ? current.filter(selected => selected !== category)
            : [...current.filter(selected => selected !== 'ALL'), category];

          return next.length > 0 ? next : ['ALL'];
        });
      };

      const selectAllFilters = () => {
        setFilterCategories(['ALL']);
        setProcessCategoryFilters([]);
      };

      const toggleProcessCategory = (category) => {
        setProcessCategoryFilters(current => current.includes(category)
          ? current.filter(selected => selected !== category)
          : [...current, category]
        );
      };

      const handleProcessScroll = () => {
        setIsProcessScrolling(true);
        clearTimeout(processScrollTimeoutRef.current);
        processScrollTimeoutRef.current = setTimeout(() => setIsProcessScrolling(false), 700);
      };

      const handleChartScroll = () => {
        setIsChartScrolling(true);
        clearTimeout(chartScrollTimeoutRef.current);
        chartScrollTimeoutRef.current = setTimeout(() => setIsChartScrolling(false), 700);
      };

      useEffect(() => () => {
        clearTimeout(processScrollTimeoutRef.current);
        clearTimeout(chartScrollTimeoutRef.current);
        processExitTimersRef.current.forEach(timer => clearTimeout(timer));
        processExitTimersRef.current.clear();
      }, []);

      useEffect(() => {
        const consoleBody = epitaphsConsoleRef.current;
        if (consoleBody) consoleBody.scrollTop = consoleBody.scrollHeight;
      }, [logs]);

      useEffect(() => {
        if (!demoMode) return undefined;
        const timer = setInterval(() => setDemoMetricTick(tick => tick + 1), 1000);
        return () => clearInterval(timer);
      }, [demoMode]);

      useEffect(() => {
        if (!demoMode || demoMetricTick === 0) return;
        setDemoProcesses(previous => previous.map((process, index) => {
          if (process.type === 'dead') return process;
          const phase = demoMetricTick * 0.85 + index * 1.7;
          const cpuBase = process.type === 'zombie'
            ? 0
            : (process.isPatched ? 1.24 : (process.type === 'leaking' ? 8.36 : (process.type === 'orphan' ? 3.48 : 18.42)));
          const memoryBase = process.type === 'zombie'
            ? 0.03
            : (process.isPatched
              ? 64.8
              : (process.type === 'leaking' ? 72.5 + demoMetricTick * 0.18 : (process.type === 'orphan' ? 43.2 : 126.34)));
          const cpu = cpuBase === 0 ? 0 : Math.max(0.1, cpuBase + Math.sin(phase) * cpuBase * 0.18);
          const memoryVariation = process.type === 'leaking' ? 4.35 : Math.max(0.02, memoryBase * 0.12);
          const memory = Math.max(0.01, memoryBase + Math.cos(phase * 0.7) * memoryVariation);
          return { ...process, cpu, mem: memory, time: process.time + 1 };
        }));
      }, [demoMode, demoMetricTick]);

      useEffect(() => {
        const chart = processChartRef.current;
        if (!chart || chartMode !== 'scatter') return;
        chart.data = buildProcessChartData(chartMode, activeProcesses);
        chart.options = buildProcessChartOptions(chartMode, activeProcesses, isDarkMode);
        chart.update('none');
      }, [processes, demoProcesses, demoMode, filterCategories, processCategoryFilters, searchQuery, chartMode, isDarkMode]);

      // Filter non-dead processes and sort dynamically by CPU (Highest to Lowest)
      const dashboardProcessRecords = demoMode ? [...processes, ...demoProcesses] : processes;
      const filteredProcessCandidates = dashboardProcessRecords
        .filter(p => p.type !== 'dead')
        .filter(p => filterCategories.includes('ALL') || filterCategories.some(category => FILTER_CATEGORY_TYPES[category] === p.type))
        .filter(p => processCategoryFilters.length === 0 || processCategoryFilters.includes(p.category || 'App/Worker'))
        .filter(p => p.name.toLowerCase().includes(searchQuery.toLowerCase()) || p.osName.toLowerCase().includes(searchQuery.toLowerCase()) || p.executableName.toLowerCase().includes(searchQuery.toLowerCase()) || p.id.includes(searchQuery))
        .sort((a, b) => b.cpu - a.cpu);
      const healthyProcessCandidates = filteredProcessCandidates.filter(process => !process.isDemo && process.type === 'healthy');
      const healthyCandidatesByIdentity = new Map(healthyProcessCandidates.map(process => [process.identityKey || process.id, process]));
      const healthyCardIdentities = healthyCardIdentityRef.current.filter(identity => healthyCandidatesByIdentity.has(identity));
      for (const process of healthyProcessCandidates) {
        const identity = process.identityKey || process.id;
        if (healthyCardIdentities.length >= MAX_HEALTHY_CARDS) break;
        if (!healthyCardIdentities.includes(identity)) healthyCardIdentities.push(identity);
      }
      healthyCardIdentityRef.current = healthyCardIdentities;
      const demoCardProcesses = demoMode ? filteredProcessCandidates.filter(process => process.isDemo) : [];
      const activeProcesses = [
        ...demoCardProcesses,
        ...filteredProcessCandidates.filter(process => !process.isDemo && (process.type !== 'healthy'
          || healthyCardIdentities.includes(process.identityKey || process.id)))
      ];
      const activeProcessByIdentity = new Map(activeProcesses.map(process => [process.identityKey || process.id, process]));
      const activeCardIdentities = cardOrderIdentityRef.current.filter(identity => activeProcessByIdentity.has(identity));
      for (const process of activeProcesses) {
        const identity = process.identityKey || process.id;
        if (!activeCardIdentities.includes(identity)) activeCardIdentities.push(identity);
      }
      cardOrderIdentityRef.current = activeCardIdentities;
      const activeCardProcesses = [
        ...demoCardProcesses,
        ...groupAndSortProcesses(activeCardIdentities
          .map(identity => activeProcessByIdentity.get(identity))
          .filter(process => process && !process.isDemo))
      ];
      useLayoutEffect(() => {
        const current = new Map(activeProcesses.map(process => [process.identityKey || process.id, process]));
        const previous = activeProcessPresenceRef.current;
        const removed = [...previous.entries()].filter(([key]) => !current.has(key));

        if (removed.length) {
          const removedKeys = removed.map(([key]) => key);
          setLeavingProcesses(existing => {
            const byKey = new Map(existing.map(process => [process.identityKey || process.id, process]));
            removed.forEach(([key, process]) => byKey.set(key, process));
            return [...byKey.values()];
          });
          requestAnimationFrame(() => requestAnimationFrame(() => {
            setLeavingProcessKeys(existing => [...new Set([...existing, ...removedKeys])]);
          }));
          removedKeys.forEach(key => {
            clearTimeout(processExitTimersRef.current.get(key));
            const timer = setTimeout(() => {
              setLeavingProcesses(existing => existing.filter(process => (process.identityKey || process.id) !== key));
              setLeavingProcessKeys(existing => existing.filter(existingKey => existingKey !== key));
              processExitTimersRef.current.delete(key);
            }, 550);
            processExitTimersRef.current.set(key, timer);
          });
        }

        current.forEach((process, key) => {
          if (processExitTimersRef.current.has(key)) {
            clearTimeout(processExitTimersRef.current.get(key));
            processExitTimersRef.current.delete(key);
            setLeavingProcesses(existing => existing.filter(item => (item.identityKey || item.id) !== key));
            setLeavingProcessKeys(existing => existing.filter(existingKey => existingKey !== key));
          }
        });
        activeProcessPresenceRef.current = current;
      }, [activeProcesses]);
      const activeProcessKeys = new Set(activeProcesses.map(process => process.identityKey || process.id));
      const processCardsToRender = [
        ...activeCardProcesses.map(process => ({ process, isLeaving: false })),
        ...leavingProcesses
          .filter(process => !activeProcessKeys.has(process.identityKey || process.id))
          .map(process => ({ process, isLeaving: leavingProcessKeys.includes(process.identityKey || process.id) }))
      ];
      const isAllFilterSelected = filterCategories.includes('ALL') && processCategoryFilters.length === 0;
      const chartCpuMax = getCpuAxisMax(activeProcesses);
      const chartMemoryMax = Math.max(100, Math.ceil(activeProcesses.reduce((maximum, process) => Math.max(maximum, process.mem), 0) / 50) * 50);
      const chartRankedProcesses = [...activeProcesses].sort((left, right) => {
        const leftUsage = Math.max(left.cpu / chartCpuMax, left.mem / chartMemoryMax);
        const rightUsage = Math.max(right.cpu / chartCpuMax, right.mem / chartMemoryMax);
        return rightUsage - leftUsage || right.cpu - left.cpu || right.mem - left.mem;
      });
      const highestCpuProcess = [...activeProcesses].sort((left, right) => right.cpu - left.cpu || right.mem - left.mem)[0] || null;
      const highestMemoryProcess = [...activeProcesses].sort((left, right) => right.mem - left.mem || right.cpu - left.cpu)[0] || null;
      const rawMemoryTickStep = chartMemoryMax / 5;
      const memoryTickMagnitude = 10 ** Math.floor(Math.log10(rawMemoryTickStep));
      const memoryTickFraction = rawMemoryTickStep / memoryTickMagnitude;
      const memoryTickStep = (memoryTickFraction <= 1 ? 1 : memoryTickFraction <= 2 ? 2 : memoryTickFraction <= 5 ? 5 : 10) * memoryTickMagnitude;
      const memoryAxisTicks = [];
      for (let tick = 0; tick < chartMemoryMax; tick += memoryTickStep) memoryAxisTicks.push(tick);
      if (memoryAxisTicks[memoryAxisTicks.length - 1] !== chartMemoryMax) memoryAxisTicks.push(chartMemoryMax);
      const cpuAxisTicks = getCpuAxisTicks(chartCpuMax);
      const isGroupedBarChart = chartMode === 'grouped_bar';
      const chartCanvasHeight = isGroupedBarChart
        ? Math.max(114, activeProcesses.length * 38.5)
        : 292;

      // Dead processes resting in the Crypt column
      const deadProcesses = [...processes, ...(demoMode ? demoProcesses : [])]
        .filter(p => p.type === 'dead')
        .sort((a, b) => (b.reapedAt || 0) - (a.reapedAt || 0));
      const selectedProcessGuidance = selectedProcess && selectedProcess.type !== 'dead'
        ? getProcessGuidance(selectedProcess)
        : null;
      const selectedProcessHasProtectedActions = Boolean(selectedProcess && isProtectedActionProcess(selectedProcess));
      const relatedProcessesForSelection = selectedProcess && selectedProcess.type !== 'dead'
        ? dashboardProcessRecords.filter(process => process.type !== 'dead'
          && getProcessGroupKey(process) === getProcessGroupKey(selectedProcess))
        : [];
      const canKillAllRelated = relatedProcessesForSelection.length > 1
        && relatedProcessesForSelection.every(process => !isProtectedActionProcess(process));

      return (
        <div className={`min-h-screen fixed-landscape-root ${isDarkMode ? '' : 'light-theme'}`}>
          {showStartupSplash && (
            <div className="startup-countdown-splash" role="status" aria-live="polite">
              <div className="startup-countdown-card">
                <img className="startup-countdown-logo" src="assets/images/logo.png" alt="Sys Sweep logo" />
                <h1>SYS SWEEP</h1>
                <p>Initializing system daemon &amp; loading process telemetry…</p>
                <div className="startup-countdown-track" aria-hidden="true"><span style={{ width: `${((5 - startupCountdown) / 5) * 100}%` }} /></div>
                <p className="startup-countdown-label">Launching dashboard in {startupCountdown}s…</p>
              </div>
            </div>
          )}
          {!viewportMeetsMinimumSize && (
            <div className="viewport-size-gate" role="alertdialog" aria-modal="true" aria-labelledby="viewport-size-title">
              <div className="viewport-size-gate-content">
                <span className="material-icons" aria-hidden="true">screen_rotation</span>
                <h1 id="viewport-size-title">Sys Sweep needs a landscape window</h1>
                <p>Enlarge the window to at least 1024 × 658 px and a 14:9 aspect ratio, then continue.</p>
              </div>
            </div>
          )}
          {showKillConfirmation && selectedProcess && (
            <div
              className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-[14px]"
              onClick={() => setShowKillConfirmation(false)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="kill-confirmation-title"
                className="w-full max-w-[446px] bg-[#181824] border border-red-700/70 rounded-2xl p-[22px] shadow-2xl text-center"
                onClick={event => event.stopPropagation()}
              >
                <h2 id="kill-confirmation-title" className="font-heading font-bold text-[18px] text-white mb-3">
                  {selectedProcess.isDemo ? 'Confirm simulated kill' : 'Confirm process termination'}
                </h2>
                <p className="confirmation-dialog-copy text-gray-200 mb-6">
                  {selectedProcess.isDemo
                    ? `This will remove ${selectedProcess.name} from the simulated process list and move it to the Crypt. No host process will be touched.`
                    : `Are you sure you want to kill this process? This will terminate ${selectedProcess.name} (PID #${selectedProcess.id}) and cannot be undone.`}
                </p>
                {!selectedProcess.isDemo && (
                  <p className="confirmation-dialog-copy text-gray-400 text-[13px] mb-6">
                    {selectedProcess.executableName?.toLowerCase().startsWith('sys-sweep-daemon')
                      ? 'This will stop Sys Sweep monitoring and disconnect the dashboard.'
                      : 'Only this process identity will be targeted. Related application processes may also close if the operating system or application exits them.'}
                  </p>
                )}
                <div className="flex justify-center gap-3">
                  <button
                    onClick={() => {
                      handleKill(selectedProcess);
                      setShowKillConfirmation(false);
                    }}
                    className="process-action-button bg-red-700 hover:bg-red-600 text-white px-[22px] py-[6px] rounded-lg"
                  >
                    YES
                  </button>
                  <button
                    onClick={() => setShowKillConfirmation(false)}
                    className="process-action-button bg-slate-700 hover:bg-slate-600 text-white px-[22px] py-[6px] rounded-lg"
                  >
                    NO
                  </button>
                </div>
              </div>
            </div>
          )}

          {killAllConfirmationProcesses && killAllConfirmationProcesses.length > 1 && (
            <div
              className="kill-all-confirmation-overlay"
              onClick={() => setKillAllConfirmationProcesses(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="kill-all-confirmation-title"
                className="kill-all-confirmation-dialog"
                onClick={event => event.stopPropagation()}
              >
                <h2 id="kill-all-confirmation-title" className="font-heading font-bold text-[18px] text-white mb-3">
                  Kill all {getProcessApplicationLabel(killAllConfirmationProcesses[0])} processes?
                </h2>
                <p className="confirmation-dialog-copy text-gray-200 mb-4">
                  {killAllConfirmationProcesses[0].isDemo
                    ? `This will simulate closing all ${killAllConfirmationProcesses.length} related ${getProcessApplicationLabel(killAllConfirmationProcesses[0])} process cards and move them to the Crypt. No host process will be changed.`
                    : `This asks Linux to terminate all ${killAllConfirmationProcesses.length} related ${getProcessApplicationLabel(killAllConfirmationProcesses[0])} processes. All windows for this app may close, background services may stop, and unsaved work may be lost. Save your work first.`}
                </p>
                <div className="kill-all-process-list" aria-label="Processes that will be targeted">
                  {killAllConfirmationProcesses.map(process => (
                    <span key={process.identityKey || process.id}>
                      {process.name} · {getProcessIdLabel(process)}
                    </span>
                  ))}
                </div>
                <div className="flex justify-center gap-3 mt-5">
                  <button
                    onClick={() => { void handleKillAllRelated(killAllConfirmationProcesses); }}
                    className="process-action-button bg-red-700 hover:bg-red-600 text-white px-[22px] py-[6px] rounded-lg"
                  >
                    YES, KILL ALL
                  </button>
                  <button
                    onClick={() => setKillAllConfirmationProcesses(null)}
                    className="process-action-button bg-slate-700 hover:bg-slate-600 text-white px-[22px] py-[6px] rounded-lg"
                  >
                    NO
                  </button>
                </div>
              </div>
            </div>
          )}

          {showRepairConfirmation && selectedProcess && selectedProcess.type !== 'healthy' && (
            <div
              className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-[14px]"
              onClick={() => setShowRepairConfirmation(false)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="repair-confirmation-title"
                className="w-full max-w-[446px] bg-[#181824] border border-purple-700/70 rounded-2xl p-[22px] shadow-2xl text-center"
                onClick={event => event.stopPropagation()}
              >
                <h2 id="repair-confirmation-title" className="font-heading font-bold text-[18px] text-white mb-3">Confirm Repair &amp; Patch</h2>
                <p className="confirmation-dialog-copy text-gray-200 mb-6">
                  {selectedProcess.isDemo
                    ? selectedProcess.type === 'zombie'
                      ? `This clears the simulated stale entry for ${selectedProcess.name} from the dashboard.`
                      : `This restores the simulated ${selectedProcess.name} card to a healthy state with lower resource use.`
                    : `Repair & Patch is simulated for ${selectedProcess.name}. It moves this dashboard card to the Crypt; no patch is applied and the live process is not changed.`}
                </p>
                <div className="flex justify-center gap-3">
                  <button
                    onClick={() => handleRepair(selectedProcess)}
                    className="process-action-button bg-purple-700 hover:bg-purple-600 text-white px-[22px] py-[6px] rounded-lg"
                  >
                    YES
                  </button>
                  <button
                    onClick={() => setShowRepairConfirmation(false)}
                    className="process-action-button bg-slate-700 hover:bg-slate-600 text-white px-[22px] py-[6px] rounded-lg"
                  >
                    NO
                  </button>
                </div>
              </div>
            </div>
          )}

          {showIsolationConfirmation && selectedProcess && (
            <div
              className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-[14px]"
              onClick={() => setShowIsolationConfirmation(false)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="isolation-confirmation-title"
                className="w-full max-w-[446px] bg-[#181824] border border-blue-700/70 rounded-2xl p-[22px] shadow-2xl text-center"
                onClick={event => event.stopPropagation()}
              >
                <h2 id="isolation-confirmation-title" className="font-heading font-bold text-[18px] text-white mb-3">
                  {selectedProcess.isDemo
                    ? selectedProcess.isIsolated ? 'Release demo network block?' : 'Isolate this demo process?'
                    : selectedProcess.isIsolated ? 'Release network isolation?' : 'Isolate process network access?'}
                </h2>
                <div className="isolation-explanation text-left text-gray-200 mb-6">
                  {selectedProcess.isDemo ? <>
                    {selectedProcess.isIsolated
                      ? <p><strong className="isolation-what">What will happen:</strong> Sys Sweep will remove this simulated network block. The demo process will keep running, and no host process or network setting will change.</p>
                      : <>
                        <p><strong className="isolation-what">What will happen:</strong> Sys Sweep will mark this demo process as isolated and show a simulated IPv4/IPv6 network block. The demo process keeps running.</p>
                        <p><strong className="isolation-effects">Possible effects:</strong> The card will show its isolated state until you release the block or reset the demo. Its CPU and memory values will continue updating.</p>
                        <p><strong className="isolation-impact">System impact:</strong> None. This is only a demo; the next prompt accepts a demo-only value. No real system password is used or sent, no sandbox is created, and no host process or network setting is changed.</p>
                      </>}
                  </> : selectedProcess.isIsolated ? <>
                    <p><strong className="isolation-what">What will happen:</strong> Sys Sweep removes the temporary network block and returns this process to its previous systemd group.</p>
                    <p>IPv4 and IPv6 network access will be allowed again. This needs administrator authorization.</p>
                  </> : <>
                    <p><strong className="isolation-what">What will happen:</strong> Sys Sweep places this process, and processes it starts, in a temporary systemd group and asks Linux to block their IPv4 and IPv6 network traffic.</p>
                    <p><strong className="isolation-effects">Possible effects:</strong> Internet and other IP network features may stop working. Existing connections may keep working until they close. Unix-domain sockets are not blocked.</p>
                    <p><strong className="isolation-impact">System impact:</strong> Moving the process may affect how systemd tracks its service. Linux must allow administrator authorization and support cgroup BPF network filtering for the block to take effect.</p>
                  </>}
                </div>
                <div className="flex justify-center gap-3">
                  <button
                    onClick={() => {
                      setShowIsolationConfirmation(false);
                      if (selectedProcess.isDemo && !selectedProcess.isIsolated) {
                        setShowDemoAuthorization(true);
                      } else {
                        void handleIsolate(selectedProcess);
                      }
                    }}
                    className="process-action-button bg-blue-800 hover:bg-blue-700 text-white px-[22px] py-[6px] rounded-lg"
                  >
                    {selectedProcess.isDemo ? 'YES' : selectedProcess.isIsolated ? 'RELEASE' : 'ISOLATE'}
                  </button>
                  <button
                    onClick={() => setShowIsolationConfirmation(false)}
                    className="process-action-button bg-slate-700 hover:bg-slate-600 text-white px-[22px] py-[6px] rounded-lg"
                  >
                    {selectedProcess.isDemo ? 'NO' : 'CANCEL'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {showDemoAuthorization && selectedProcess?.isDemo && !selectedProcess.isIsolated && (
            <div
              className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-center justify-center p-[14px]"
              onClick={() => {
                setShowDemoAuthorization(false);
                setDemoAuthorizationValue('');
              }}
            >
              <form
                role="dialog"
                aria-modal="true"
                aria-labelledby="demo-authorization-title"
                className="w-full max-w-[446px] bg-[#181824] border border-purple-700/70 rounded-2xl p-[22px] shadow-2xl"
                onClick={event => event.stopPropagation()}
                onSubmit={event => {
                  event.preventDefault();
                  if (!demoAuthorizationValue.trim()) return;
                  setShowDemoAuthorization(false);
                  setDemoAuthorizationValue('');
                  void handleIsolate(selectedProcess);
                }}
              >
                <h2 id="demo-authorization-title" className="font-heading font-bold text-[18px] text-white mb-3">Demo authorization</h2>
                <p className="text-gray-200 mb-3">This demo will simulate the administrator authorization step before showing the isolation result.</p>
                <p className="text-purple-200 text-[13px] mb-4">Do not enter your Linux password. This field is only a demo input; it is not sent or saved.</p>
                <label className="block text-gray-200 text-[14px] mb-1" htmlFor="demo-authorization-value">Enter any demo value to continue</label>
                <input
                  id="demo-authorization-value"
                  type="password"
                  autoComplete="off"
                  value={demoAuthorizationValue}
                  onChange={event => setDemoAuthorizationValue(event.target.value)}
                  className="w-full rounded-lg border border-slate-600 bg-[#0b0b10] px-3 py-2 text-white mb-5"
                  autoFocus
                />
                <div className="flex justify-center gap-3">
                  <button type="submit" disabled={!demoAuthorizationValue.trim()} className="process-action-button bg-blue-800 hover:bg-blue-700 text-white px-[22px] py-[6px] rounded-lg disabled:opacity-50">AUTHORIZE DEMO</button>
                  <button type="button" onClick={() => { setShowDemoAuthorization(false); setDemoAuthorizationValue(''); }} className="process-action-button bg-slate-700 hover:bg-slate-600 text-white px-[22px] py-[6px] rounded-lg">CANCEL</button>
                </div>
              </form>
            </div>
          )}

          {/* FIXED TOPBAR */}
          <header className="fixed top-0 left-0 right-0 z-40 h-[58px] bg-[#8A2BE2] text-white px-[22px] py-0 shadow-lg flex items-center justify-between border-b border-purple-700/50">
            <div className="flex items-center gap-2">
              <img
                src="assets/images/logo-black.png"
                alt=""
                aria-hidden="true"
                draggable="false"
                className="topbar-logo-image"
              />
              <span className="text-[20px] font-heading font-bold title-glow tracking-wide">Sys Sweep</span>
              {isHostedDemoPreview ? (
                <span className="ml-px topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-sky-400/40 text-sky-200 px-2 py-1 text-[11px] font-bold">
                  SIMULATED PREVIEW · NO DAEMON
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound(DIGITAL_TAP_SOUND_SRC);
                    if (connectionEnabled) disconnectFromDaemon();
                    else connectToDaemon();
                  }}
                  disabled={!connectionEnabled && connectionStatus === 'connecting'}
                  aria-pressed={connectionEnabled}
                  className={`ml-px topbar-control topbar-stat-pill connect-toggle ${connectionEnabled ? 'is-connected' : 'is-disconnected'} bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 text-white px-2 py-1 text-[12px] font-bold`}
                >
                  <span className="material-icons connect-power-icon" aria-hidden="true">power_settings_new</span>
                  {connectionEnabled ? 'DISCONNECT' : connectionStatus === 'connecting' ? 'CONNECTING…' : 'CONNECT'}
                </button>
              )}
            </div>

            {isMonitoring && <div className="flex items-center gap-1">
              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center space-x-2.5 text-[13px] font-medium text-white">
                <span className="w-3 h-3 rounded-full bg-[#34d399] shadow-[0_0_8px_#34d399]"></span>
                <span>Active: <strong className="text-white">{activeCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center space-x-2.5 text-[13px] font-medium">
                <span className={`material-icons text-[18px] ${healthColor.textClass}`}>favorite</span>
                <span>Health: <strong className={healthColor.textClass}>{healthScore === null ? '—' : `${healthScore}%`}</strong>{' '}<span>({activeCount} processes)</span></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center text-[13px] font-medium text-white">
                <span>Kernel tasks: <strong className="text-white">{kernelTaskCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center gap-1 text-[13px] font-medium text-white">
                <span className="topbar-category-icon" aria-hidden="true">neurology</span>
                <span>Rogues: <strong className="text-white">{rogueCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center gap-1 text-[13px] font-medium text-white">
                <span className="topbar-category-icon" aria-hidden="true">water_drop</span>
                <span>Leaks: <strong className="text-white">{leakCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center gap-1 text-[13px] font-medium text-white">
                <span className="topbar-category-icon" aria-hidden="true">coronavirus</span>
                <span>Zombies: <strong className="text-white">{zombieCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center gap-1 text-[13px] font-medium text-white">
                <span className="topbar-category-icon" aria-hidden="true">crib</span>
                <span>Orphans: <strong className="text-white">{orphanCount}</strong></span>
              </div>

            </div>}
          </header>

          {/* MAIN CANVAS: Active Meadow Grid + Side Crypt Column */}
          <main className="dashboard-main pt-[58px] pb-0 px-[22px]">
            <div className="toolbar-bottom-glow -mx-[22px] sticky top-[58px] z-30 bg-dark-card bg-[#121218] p-[14px] rounded-none border border-slate-800 mb-6 flex flex-nowrap items-center justify-start gap-2 shadow-md">
              <div className="toolbar-search-container flex items-center space-x-3">
                <div className="relative w-full">
                  <span className="material-icons absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-[16px]">search</span>
                  <input
                    type="text"
                    placeholder="Search by process name or PID..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-[#1a1a24] text-white pl-[38px] pr-[14px] py-[6px] rounded-lg border border-slate-700 focus:outline-none focus:border-purple-500 text-[13px]"
                  />
                </div>
              </div>

              <div className="toolbar-filter-groups">
                <button
                  type="button"
                  onClick={selectAllFilters}
                  aria-pressed={isAllFilterSelected}
                  className={`filter-option font-heading px-2 py-1 rounded-lg text-[13px] font-bold transition-all ${
                    isAllFilterSelected
                      ? 'is-selected bg-purple-700 text-white shadow-md'
                      : 'bg-[#1a1a24] text-gray-300 hover:bg-slate-800'
                  }`}
                >
                  ALL
                </button>
                <div className="toolbar-category-options">
                  {PROCESS_CATEGORIES.map((category) => (
                    <button
                      key={category}
                      onClick={() => toggleProcessCategory(category)}
                      aria-pressed={processCategoryFilters.includes(category)}
                      className={`category-filter-option font-heading px-2 py-1 rounded-lg text-[13px] font-bold transition-all ${
                        processCategoryFilters.includes(category)
                          ? 'is-selected text-white shadow-md'
                          : 'bg-[#1a1a24] text-gray-300 hover:bg-slate-800'
                      }`}
                    >
                      {category}
                    </button>
                  ))}
                </div>
                <span className="toolbar-filter-divider" role="separator" aria-orientation="vertical"></span>
                <div className="flex items-center space-x-2">
                  {['ROGUES', 'LEAKS', 'ZOMBIES', 'ORPHANS', 'HEALTHY'].map((cat) => (
                    <button
                      key={cat}
                      onClick={() => toggleFilterCategory(cat)}
                      aria-pressed={filterCategories.includes(cat)}
                      className={`filter-option font-heading px-2 py-1 rounded-lg text-[13px] font-bold transition-all ${
                        filterCategories.includes(cat)
                          ? 'is-selected bg-purple-700 text-white shadow-md'
                          : 'bg-[#1a1a24] text-gray-300 hover:bg-slate-800'
                      }`}
                    >
                      {FILTER_CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleDemoModeToggle}
                disabled={!isMonitoring && !isHostedDemoPreview}
                aria-pressed={demoMode}
                aria-label={demoMode ? 'Reset demo mode' : 'Start demo mode'}
                className={`demo-mode-button font-heading px-2 py-1 rounded-lg text-[12px] font-bold ${demoMode ? 'is-active' : ''}`}
              >
                <span className="material-icons" aria-hidden="true">{demoMode ? 'pause' : 'play_arrow'}</span>
                <span>{demoMode ? 'RESET DEMO' : 'DEMO MODE'}</span>
              </button>

            </div>

            {/* Split Screen Grid Layout: Active Process Meadow (Left) & Crypt Column (Right) */}
            <div className={`process-crypt-layout grid gap-6 ${showDashboardContent ? '' : 'is-disconnected'}`}>
              {showDashboardContent ? <>
              {/* ACTIVE / ANOMALY PROCESS MEADOW (Sorted Highest to Lowest CPU) */}
              <div
                onScroll={handleProcessScroll}
                className={`active-process-scroll ${isProcessScrolling ? 'is-scrolling' : ''} grid grid-cols-2 xl:grid-cols-3 gap-5`}
              >
                <p className="process-description active-process-note text-gray-200 text-[14px] leading-relaxed">
                  Showing max. 24 healthy process cards with highest resource usage.
                  {demoMode && <span className="demo-mode-note">{isHostedDemoPreview
                    ? ' Online preview: cards and actions are simulated. No daemon or host process is accessed.'
                    : ' Demo mode shows simulated cards only; topbar counts remain separate from demo data. No host process is created or changed.'}</span>}
                </p>
                {processCardsToRender.map(({ process: proc, isLeaving }) => {
                  const meta = TYPE_META[proc.type] || TYPE_META.healthy;
                  const cpuColor = getResourceColor(proc.cpu);
                  const cpuFill = Math.min(100, Math.max(0, proc.cpu / chartCpuMax * 100));
                  const memoryFill = Math.min(100, (proc.mem / 500) * 100);
                  const memoryColor = getResourceColor(memoryFill);

                  return (
                    <div
                      key={proc.identityKey || proc.id}
                      onClick={() => {
                        playTapSound(DIGITAL_TAP_SOUND_SRC);
                        setSelectedProcess(proc);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          playTapSound(DIGITAL_TAP_SOUND_SRC);
                          setSelectedProcess(proc);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      aria-describedby={`process-tooltip-${proc.id}`}
                      className={`process-card ${isLeaving ? 'is-leaving' : ''} bg-[#121218] bg-dark-card border-2 ${meta.border} rounded-2xl px-[18px] cursor-pointer hover:scale-[1.02] transition-all shadow-xl relative overflow-hidden group flex flex-col justify-between`}
                    >
                      <div>
                        <div className="process-card-header">
                          <div className="process-card-header-row flex min-w-0 flex-nowrap items-start justify-between gap-1">
                            <div className="process-card-title-line min-w-0 flex-1 font-heading font-bold text-white group-hover:text-purple-300 transition-colors">
                              <h3 className="process-card-name inline min-w-0">
                                {proc.name}
                              </h3>
                              {' '}
                              <span className="process-card-pid whitespace-nowrap text-gray-subtle text-gray-300 text-[14px] font-ubuntu-mono">{getProcessIdLabel(proc)}</span>
                            </div>
                            <div className="flex shrink-0 flex-col process-card-header-pills gap-1">
                              {proc.isDemo && <span className="demo-process-pill">DEMO</span>}
                              {proc.isIsolated && <span className="demo-process-pill">{proc.isDemo ? 'NET BLOCKED' : 'NETWORK POLICY'}</span>}
                              {proc.isPatched && <span className="demo-process-pill">PATCHED</span>}
                              <span className={`shrink-0 whitespace-nowrap px-2 py-[2px] rounded-md text-[12px] font-ubuntu-mono font-semibold border ${meta.badgeBg}`}>
                                {meta.label}
                              </span>
                              <span className="process-category-pill process-card-category-pill whitespace-nowrap text-[12px] font-ubuntu-mono px-2 py-[2px] rounded-md border" style={getProcessCategoryStyle(proc.category || 'System')}>
                                {proc.category || 'System'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="process-card-avatar-row flex items-center justify-start">
                          <div className="process-card-avatar w-[40%] flex items-center animate-floaty p-0 m-0">
                            <ProcessAvatar type={proc.type} />
                          </div>

                          <div className="space-y-2.5">
                            <div>
                              <div className="flex justify-between text-[14px] text-gray-200 font-ubuntu-mono mb-1">
                                <span>CPU</span>
                                <span>{proc.cpu.toFixed(2)}%</span>
                              </div>
                              <div className="process-resource-bar w-full bg-slate-800 rounded-full overflow-hidden" title={`CPU usage: ${proc.cpu.toFixed(2)}%. 100% means one core is fully used; the meter is scaled to the chart range of ${chartCpuMax}%.`}>
                                <div className="progress-fill h-full" style={{ backgroundColor: cpuColor, width: `${cpuFill}%` }}></div>
                              </div>
                            </div>

                            <div>
                              <div className="flex justify-between text-[14px] text-gray-200 font-ubuntu-mono mb-1">
                                <span>MEMORY</span>
                                <span>{proc.mem.toFixed(2)}MB</span>
                              </div>
                              <div className="process-resource-bar w-full bg-slate-800 rounded-full overflow-hidden">
                                <div className="progress-fill h-full" style={{ backgroundColor: memoryColor, width: `${memoryFill}%` }}></div>
                              </div>
                            </div>
                            <div id={`process-tooltip-${proc.id}`} className="process-card-tooltip" role="tooltip">
                              <span className="font-bold text-purple-300">Bio:</span>
                              <span>{proc.epitaph || getProcessBio(proc)}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* DEDICATED CRYPT COLUMN (Dead / Reaped Processes) */}
              <div className="right-monitor-column">
                <section className="process-chart-section" aria-label="Process resource chart">
                  <div className="process-chart-heading">
                    <div className="process-chart-heading-title">
                      <span className="material-icons">analytics</span>
                      <h3>RESOURCE USAGE</h3>
                    </div>
                    <div className="chart-controls" role="group" aria-label="Chart View & Actions">
                      <div className="chart-control-buttons">
                        <button
                          type="button"
                          onClick={() => {
                            setBarTooltip(null);
                            setChartMode('grouped_bar');
                          }}
                          aria-pressed={chartMode === 'grouped_bar'}
                          className={`chart-mode-button font-heading px-2 py-1 rounded-lg text-[12px] font-bold transition-all ${
                            chartMode === 'grouped_bar'
                              ? 'is-active is-selected text-white shadow-md'
                              : 'bg-[#1a1a24] text-gray-300 hover:bg-slate-800'
                          }`}
                        >
                          <span className="material-icons">bar_chart</span>
                          <span>BAR</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBarTooltip(null);
                            setChartMode('scatter');
                          }}
                          aria-pressed={chartMode === 'scatter'}
                          className={`chart-mode-button font-heading px-2 py-1 rounded-lg text-[12px] font-bold transition-all ${
                            chartMode === 'scatter'
                              ? 'is-active is-selected text-white shadow-md'
                              : 'bg-[#1a1a24] text-gray-300 hover:bg-slate-800'
                          }`}
                        >
                          <span className="material-icons">scatter_plot</span>
                          <span>PLOT</span>
                        </button>
                      </div>
                    </div>
                  </div>
                  {activeProcesses.length > 0 && (
                    <div className="process-resource-leaders" aria-label="Highest resource use">
                      <div className="process-resource-leader">
                        <span className="process-resource-leader-title highest-cpu-title">Highest CPU: {highestCpuProcess.cpu.toFixed(2)}%</span>
                        <div className="process-resource-leader-detail">
                          <span className="process-resource-leader-name">{getProcessShortName(highestCpuProcess)}</span>
                        </div>
                      </div>
                      <div className="process-resource-leader">
                        <span className="process-resource-leader-title highest-memory-title">Highest MEM: {highestMemoryProcess.mem.toFixed(2)} MB</span>
                        <div className="process-resource-leader-detail">
                          <span className="process-resource-leader-name">{getProcessShortName(highestMemoryProcess)}</span>
                        </div>
                      </div>
                    </div>
                  )}
                  <p className="process-cpu-convention-note">
                    <span>A CPU core is one processing unit inside your processor. Using one core fully counts as 100%.</span>
                    <span>So, a process using multiple cores can exceed 100%.</span>
                  </p>
                  {!isGroupedBarChart && chartLoadError ? (
                    <p className="process-chart-error" role="alert">{chartLoadError}</p>
                  ) : (
                    <>
                    <div className={`process-chart-layout ${isGroupedBarChart ? 'is-grouped-bar' : 'is-scatter'}`}>
                      <div
                        className="process-chart-axis process-chart-axis-top"
                        aria-label={isGroupedBarChart ? 'Memory axis' : undefined}
                        aria-hidden={!isGroupedBarChart}
                      >
                        {isGroupedBarChart && (
                          <>
                            <div className="process-chart-axis-title">Memory MB</div>
                            <div className="process-chart-axis-ticks">
                              {memoryAxisTicks.map((tick, index) => (
                                <span
                                  key={tick}
                                  className={`process-chart-axis-tick ${index === 0 ? 'is-first' : ''} ${index === memoryAxisTicks.length - 1 ? 'is-last' : ''}`}
                                  style={{ left: `${tick / chartMemoryMax * 100}%` }}
                                >
                                  {tick}
                                </span>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                      <div
                        onScroll={handleChartScroll}
                        className={`process-chart-scroll ${isChartScrolling ? 'is-scrolling' : ''}`}
                      >
                        <div className={`process-chart-canvas ${hasReceivedSnapshot ? 'is-feed-active' : ''}`} style={{ height: `${chartCanvasHeight}px` }}>
                          {isGroupedBarChart ? (
                            <svg
                              className={`process-chart-bars-svg ${showInitialChartReveal ? 'is-initial-reveal' : ''}`}
                              viewBox={`0 0 1000 ${chartCanvasHeight}`}
                              preserveAspectRatio="none"
                              role="img"
                              aria-label="Process CPU and memory bars, sorted by highest relative resource usage"
                            >
                              {chartRankedProcesses.map((process, index) => {
                                const colors = getProcessBarColors(process);
                                const cpuWidth = Math.min(100, Math.max(0, process.cpu / chartCpuMax * 100));
                                const memoryWidth = Math.min(100, Math.max(0, process.mem / chartMemoryMax * 100));
                                return (
                                  <g
                                    key={process.identityKey || process.id}
                                    className="process-chart-bar-group"
                                    style={{ transform: `translateY(${index * 38.5}px)` }}
                                    onMouseEnter={event => {
                                      const rect = event.currentTarget.ownerSVGElement.parentElement.getBoundingClientRect();
                                      setBarTooltip({
                                        process,
                                        x: Math.max(8, Math.min(event.clientX - rect.left + 12, rect.width - 230)),
                                        y: Math.max(8, Math.min(event.clientY - rect.top + 12, rect.height - 112))
                                      });
                                    }}
                                    onMouseMove={event => {
                                      const rect = event.currentTarget.ownerSVGElement.parentElement.getBoundingClientRect();
                                      setBarTooltip({
                                        process,
                                        x: Math.max(8, Math.min(event.clientX - rect.left + 12, rect.width - 230)),
                                        y: Math.max(8, Math.min(event.clientY - rect.top + 12, rect.height - 112))
                                      });
                                    }}
                                    onMouseLeave={() => setBarTooltip(null)}
                                  >
                                    <rect
                                      className="process-chart-bar process-chart-bar-cpu"
                                      x="0"
                                      y="8"
                                      width={cpuWidth * 10}
                                      height="8"
                                      rx="3"
                                      fill={colors.cpu}
                                      style={{ width: `${cpuWidth}%` }}
                                    />
                                    <rect
                                      className="process-chart-bar process-chart-bar-memory"
                                      x="0"
                                      y="21"
                                      width={memoryWidth * 10}
                                      height="8"
                                      rx="3"
                                      fill={colors.memory}
                                      style={{ width: `${memoryWidth}%` }}
                                    />
                                  </g>
                                );
                              })}
                            </svg>
                          ) : (
                            <canvas ref={processChartCanvasRef} aria-label="Process CPU and memory scatterplot; hover a dot to see its name, process ID, CPU, and memory" role="img"></canvas>
                          )}
                          {isGroupedBarChart && barTooltip && (
                            <div
                              className="process-chart-bar-tooltip"
                              style={{ left: `${barTooltip.x}px`, top: `${barTooltip.y}px` }}
                              role="tooltip"
                            >
                              <strong>{barTooltip.process.name}</strong>
                              <span>{getProcessIdLabel(barTooltip.process)}</span>
                              <span>CPU: {barTooltip.process.cpu.toFixed(2)}%</span>
                              <span>Memory: {barTooltip.process.mem.toFixed(2)} MB</span>
                              <span>Live: {formatProcessDuration(barTooltip.process.time)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <div
                        className="process-chart-axis process-chart-axis-bottom"
                        aria-label={isGroupedBarChart ? 'CPU axis' : undefined}
                        aria-hidden={!isGroupedBarChart}
                      >
                        {isGroupedBarChart && (
                          <>
                            <div className="process-chart-axis-ticks">
                              {cpuAxisTicks.map((tick, index) => (
                                <span
                                  key={tick}
                                  className={`process-chart-axis-tick ${index === 0 ? 'is-first' : ''} ${index === cpuAxisTicks.length - 1 ? 'is-last' : ''}`}
                                  style={{ left: `${tick / chartCpuMax * 100}%` }}
                                >
                                  {tick}
                                </span>
                              ))}
                            </div>
                            <div className="process-chart-axis-title">CPU %</div>
                          </>
                        )}
                      </div>
                    </div>
                    </>
                  )}
                </section>

                <div className="crypt-panel bg-[#121218] bg-dark-card border-2 border-slate-800 rounded-2xl p-[14px] shadow-xl flex flex-col">
                  <div className="crypt-section-heading flex items-center justify-start border-b border-slate-800 pb-3 mb-4 text-purple-400">
                    <span className="crypt-section-icon">deceased</span>
                    <h3 className="crypt-section-title text-left font-heading font-bold text-[16px]">CRYPT</h3>
                    <span className="crypt-reaped-count text-[13px] font-epitaph text-white bg-slate-900 px-2 py-0.5 rounded-full">
                      Resting In Pieces
                    </span>
                  </div>

                  <div className="dead-process-list pr-1">
                    {deadProcesses.length === 0 ? (
                      <div className="text-center py-[30px] text-gray-500 font-ubuntu-mono text-[13px]">
                        No dead processes yet.
                      </div>
                    ) : (
                      deadProcesses.slice(0, 3).map((proc) => (
                        <div
                          key={proc.id}
                          onClick={() => {
                            playTapSound(DIGITAL_TAP_SOUND_SRC);
                            setShowKillConfirmation(false);
                            setKillAllConfirmationProcesses(null);
                            setShowRepairConfirmation(false);
                            setShowIsolationConfirmation(false);
                            setSelectedProcess({
                              ...proc,
                              type: 'dead',
                              name: proc.name || proc.osName || 'Unknown process',
                              category: proc.category || 'App/Worker',
                              previousType: proc.previousType || 'healthy',
                              cpuAtDeath: Number(proc.cpuAtDeath ?? proc.cpu) || 0,
                              memAtDeath: Number(proc.memAtDeath ?? proc.mem) || 0,
                              time: Number(proc.time) || 0
                            });
                          }}
                          className="dead-process-card bg-[#0e0e14] border border-slate-800 rounded-xl p-[10px] cursor-pointer hover:border-slate-600 transition-all flex items-center gap-3"
                        >
                          <div className="flex-shrink-0">
                            <div className="relative top-[1px]">
                              <ProcessAvatar
                                type={isSysSweepDaemonProcess(proc) ? 'healthy' : proc.previousType || proc.type}
                                isDead={true}
                                className="tombstone-avatar-image"
                              />
                            </div>
                          </div>
                          <div className="dead-process-card-content">
                            <h4 className="font-heading font-bold text-[13px] text-white truncate">
                              {proc.name} {proc.isDemo && <span className="demo-process-pill">DEMO</span>}
                            </h4>
                            <div className="flex items-center space-x-2 mt-0.5">
                              <span className="text-[14px] font-ubuntu-mono text-gray-300">{getProcessIdLabel(proc)}</span>
                              <span className="process-category-pill text-[13px] font-ubuntu-mono px-2 py-0.5 rounded-md border" style={getProcessCategoryStyle(proc.category || 'App/Worker')}>
                                {proc.category || 'App/Worker'}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
              </> : (
                <p className="process-disconnected-message">
                  {connectionEnabled && connectionStatus === 'connecting'
                    ? 'Connecting to the monitoring daemon…'
                    : 'Click the CONNECT button in the topbar to start the monitoring daemon!'}
                </p>
              )}
            </div>
          </main>

          {/* CLOSE-UP TOMBSTONE MODAL */}
          {selectedProcess && (
            <div
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-[14px]"
              onClick={() => {
                setSelectedProcess(null);
                setShowKillConfirmation(false);
                setKillAllConfirmationProcesses(null);
                setShowRepairConfirmation(false);
                setShowIsolationConfirmation(false);
                setShowDemoAuthorization(false);
                setDemoAuthorizationValue('');
              }}
            >
              <div
                className={`tombstone-window ${selectedProcess.type !== 'dead' ? 'alive-process-window' : 'dead-process-window'}`}
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  onClick={() => {
                    setSelectedProcess(null);
                    setShowKillConfirmation(false);
                    setKillAllConfirmationProcesses(null);
                    setShowRepairConfirmation(false);
                  }}
                  className={`absolute ${selectedProcess.type === 'dead' ? 'top-[8px]' : 'top-[21px]'} left-1/2 z-10 -translate-x-1/2 text-gray-200 hover:text-white bg-slate-800 border border-slate-600 rounded-full w-[34px] h-[34px] flex items-center justify-center`}
                  aria-label="Close process details"
                >
                  ✕
                </button>

                <div className={`tombstone-body ${selectedProcess.type === 'dead' ? 'dead-tombstone-body' : ''}`}>
                  {selectedProcess.type === 'dead' && (
                    <img
                      src={TOMBSTONE_AVATAR_SOURCES[selectedProcess.previousType || 'healthy'] || TOMBSTONE_AVATAR_SOURCES.healthy}
                      alt=""
                      aria-hidden="true"
                      draggable="false"
                      className="dead-tombstone-bg-image"
                    />
                  )}
                  <div className={selectedProcess.type === 'dead' ? 'dead-tombstone-overlay' : ''}>
                  {selectedProcess.type === 'dead' && (
                    <p className="dead-popup-status font-epitaph text-white">Resting In Pieces</p>
                  )}
                  <div className={selectedProcess.type === 'dead' ? 'dead-tombstone-center-group' : ''}>
                  {selectedProcess.type === 'dead' ? (
                    <div className="text-center">
                      <div className="dead-popup-name-highlight">
                        <h2 className="dead-popup-name font-heading font-bold text-[17px] text-white">
                          {selectedProcess.name}
                        </h2>
                      </div>
                      <div className="dead-popup-details-card dead-popup-line-highlight">
                        <p className="dead-popup-pid font-ubuntu-mono text-[17px]">
                          {selectedProcess.isDemo ? getProcessIdLabel(selectedProcess) : <>PID <span>#{selectedProcess.id}</span></>}
                        </p>
                        <p className="text-gray-300 font-ubuntu-mono text-[16px]">
                          <span className="process-category-pill rounded-md border px-2 py-[2px]" style={getProcessCategoryStyle(selectedProcess.category || 'App/Worker')}>{selectedProcess.category || 'Worker'}</span>
                          {selectedProcess.parent && (
                            <>
                              {' • '}
                              <span className="text-[#a1e335]">Parent:</span> <span className="text-white">{selectedProcess.parent}</span>
                            </>
                          )}
                        </p>
                        <div className="process-popup-stats font-ubuntu-mono">
                          <span><span className="text-gray-300">MEMORY</span> <span className="text-white font-bold">{(Number(selectedProcess.memAtDeath ?? selectedProcess.mem) || 0).toFixed(2)} MB</span></span>
                          <span aria-hidden="true" className="text-gray-500">•</span>
                          <span><span className="text-gray-300">CPU USAGE</span> <span className="text-white font-bold">{(Number(selectedProcess.cpuAtDeath ?? selectedProcess.cpu) || 0).toFixed(2)}%</span></span>
                          <span aria-hidden="true" className="text-gray-500">•</span>
                          <span><span className="text-gray-300">LIVED</span> <span className="text-white font-bold">{formatProcessDuration(selectedProcess.time)}</span></span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-center pb-4">
                      <div className="flex items-center justify-center gap-2 mb-2">
                        <span className={`shrink-0 whitespace-nowrap px-2 py-[2px] rounded-md text-[13px] font-ubuntu-mono font-semibold border ${TYPE_META[selectedProcess.type]?.badgeBg || 'bg-slate-800 text-gray-200 border-slate-700'}`}>
                          {TYPE_META[selectedProcess.type]?.label || selectedProcess.type}
                        </span>
                        {selectedProcess.isDemo && <span className="demo-process-pill">DEMO</span>}
                        {selectedProcess.isIsolated && <span className="demo-process-pill">{selectedProcess.isDemo ? 'NET BLOCKED' : 'NETWORK POLICY'}</span>}
                        {selectedProcess.isPatched && <span className="demo-process-pill">PATCHED</span>}
                        <span className="process-category-pill shrink-0 whitespace-nowrap text-[13px] font-ubuntu-mono px-2 py-[2px] rounded-md border" style={getProcessCategoryStyle(selectedProcess.category || 'App/Worker')}>
                          {selectedProcess.category || 'Worker'}
                        </span>
                      </div>
                      <div className="inline-block p-0 m-0 leading-none">
                        <ProcessAvatar type={selectedProcess.type} />
                      </div>
                      <h2 className="font-heading font-bold text-[17px] text-white">
                        {selectedProcess.name}
                      </h2>
                      <p className="text-gray-300 font-ubuntu-mono text-[16px] mt-[2px]">
                        <span className="text-white">{getProcessIdLabel(selectedProcess)}</span>
                      </p>
                      {selectedProcess.parent && <p className="text-gray-300 font-ubuntu-mono text-[16px] mt-[2px]">
                        <span className="text-[#a1e335]">Parent:</span> <span className="text-white">{selectedProcess.parent}</span>
                      </p>}
                      {selectedProcess.terminationPending && (
                        <p className="mt-1 text-amber-300 text-[13px] font-ubuntu-mono">Termination requested; waiting for process exit.</p>
                      )}
                      <div className="process-popup-stats font-ubuntu-mono">
                        <span><span className="text-gray-300">MEMORY</span> <span className="text-white font-bold">{selectedProcess.mem.toFixed(2)} MB</span></span>
                        <span aria-hidden="true" className="text-gray-500">•</span>
                        <span><span className="text-gray-300">CPU USAGE</span> <span className="text-white font-bold">{selectedProcess.cpu.toFixed(2)}%</span></span>
                        <span aria-hidden="true" className="text-gray-500">•</span>
                        <span><span className="text-gray-300">ALIVE</span> <span className="text-white font-bold">{formatProcessDuration(selectedProcess.time)}</span></span>
                      </div>
                    </div>
                  )}

                  <div className={`bg-[#101018] border border-slate-800 rounded-2xl p-[14px] ${selectedProcess.type === 'dead' ? 'dead-process-cause-box text-center mb-0' : 'text-left mb-[13px]'}`}>
                    {selectedProcess.type === 'dead' ? (
                      <h4 className="process-description-heading tombstone-section-heading font-epitaph text-[18px] text-center mb-2 border-b border-slate-800 pb-1">Cause of Death:</h4>
                    ) : (
                      <h4 className="process-description-heading tombstone-section-heading font-epitaph text-[18px] text-left mb-2 border-b border-slate-800 pb-1">Bio:</h4>
                    )}
                    <p className="process-description text-gray-200 text-[14px] leading-relaxed">
                      {selectedProcess.type === 'dead' ? (selectedProcess.epitaph || selectedProcess.bio) : (
                        <span>{getProcessBio(selectedProcess, false)}</span>
                      )}
                    </p>
                  </div>

                  {selectedProcess.type !== 'dead' && (
                    <div className="process-guidance-grid bg-[#101018] border border-slate-800 rounded-2xl p-[14px] mb-[17px] text-left">
                      <section className="process-guidance-section process-guidance-column process-guidance-column-first">
                        <h4 className="process-guidance-heading tombstone-section-heading font-epitaph mb-1">Why should I care?</h4>
                        <p className="process-guidance-copy text-gray-200 leading-relaxed">{selectedProcessGuidance?.whyCare}</p>
                      </section>
                      <section className="process-guidance-section process-guidance-column process-guidance-column-last">
                        <h4 className="process-guidance-heading tombstone-section-heading font-epitaph mb-1">Recommended action</h4>
                        <p className="process-guidance-copy text-gray-200 leading-relaxed">
                          {selectedProcessGuidance?.recommendedAction?.startsWith('No action is needed') ? (
                            <><strong>No action is needed</strong>{selectedProcessGuidance.recommendedAction.slice('No action is needed'.length)}</>
                          ) : selectedProcessGuidance?.recommendedAction}
                        </p>
                      </section>
                      {selectedProcess.safetyNote && (
                        <section className="process-guidance-section" style={{ gridColumn: '1 / -1' }}>
                          <h4 className="process-guidance-heading tombstone-section-heading font-epitaph mb-1">Safety note</h4>
                          <p className="process-guidance-copy text-gray-200 leading-relaxed">{selectedProcess.safetyNote}</p>
                        </section>
                      )}
                    </div>
                  )}

                  {selectedProcess.type !== 'dead' && (
                    <div
                      className={`grid gap-3 ${selectedProcessHasProtectedActions ? (selectedProcess.isIsolated ? 'grid-cols-2 max-w-[280px] mx-auto' : 'grid-cols-1 max-w-[180px] mx-auto') : canKillAllRelated ? 'grid-cols-3' : selectedProcess.type === 'healthy' ? 'grid-cols-2 max-w-[280px] mx-auto' : 'grid-cols-3'}`}
                      style={canKillAllRelated && !selectedProcessHasProtectedActions ? { gridTemplateColumns: `repeat(${selectedProcess.type === 'healthy' ? 3 : 4}, minmax(0, 1fr))` } : undefined}
                    >
                      {selectedProcess.type !== 'healthy' && !selectedProcessHasProtectedActions && (
                        <button
                          onClick={() => setShowRepairConfirmation(true)}
                          className="process-action-button bg-purple-700 hover:bg-purple-600 text-white py-[9px] px-[5px] rounded-xl flex flex-col items-center justify-center space-y-[3px] transition-all text-[15px]"
                        >
                          <span className="material-icons text-[18px]">cleaning_services</span>
                          <span>Repair & Patch</span>
                        </button>
                      )}

                      <button
                        onClick={() => setShowKillConfirmation(true)}
                        disabled={selectedProcess.terminationPending || selectedProcessHasProtectedActions}
                        title={selectedProcessHasProtectedActions ? 'Kill is disabled for Security and System processes to protect system and security services.' : undefined}
                        className={`process-action-button process-kill-button text-white py-[9px] px-[5px] rounded-xl flex flex-col items-center justify-center space-y-[3px] transition-all text-[15px] ${selectedProcess.terminationPending || selectedProcessHasProtectedActions ? 'opacity-50 cursor-not-allowed' : ''}`}
                      >
                        <span className="material-symbols-rounded text-[18px]" aria-hidden="true">skull</span>
                        <span>{selectedProcess.terminationPending ? 'Waiting' : 'Kill'}</span>
                      </button>

                      {canKillAllRelated && (
                        <button
                          onClick={() => setKillAllConfirmationProcesses(relatedProcessesForSelection)}
                          className="process-action-button process-kill-all-button text-white py-[9px] px-[5px] rounded-xl flex flex-col items-center justify-center space-y-[3px] transition-all text-[12px] leading-tight"
                          title={`Kill all ${getProcessApplicationLabel(selectedProcess)} processes (${relatedProcessesForSelection.length})`}
                        >
                          <span className="material-symbols-rounded text-[18px]" aria-hidden="true">deceased</span>
                          <span>Kill all {getProcessApplicationLabel(selectedProcess)} processes</span>
                        </button>
                      )}

                      {(!selectedProcessHasProtectedActions || selectedProcess.isIsolated) && <button
                        onClick={() => setShowIsolationConfirmation(true)}
                        disabled={!selectedIsolationSupported}
                        title={selectedIsolationSupported
                          ? (selectedProcess.isDemo ? undefined : 'Linux systemd network filtering; requires administrator authorization and cgroup BPF support.')
                          : hostOs === 'linux'
                            ? 'Real process isolation is disabled in the strictly confined Snap build.'
                            : 'Real process network isolation is currently supported only on Linux.'}
                        className={`process-action-button bg-blue-800 hover:bg-blue-700 text-white py-[9px] px-[5px] rounded-xl flex flex-col items-center justify-center space-y-[3px] transition-all text-[15px] ${selectedIsolationSupported ? '' : 'opacity-50 cursor-not-allowed'}`}
                      >
                          <span className="material-icons text-[18px]">{selectedProcess.isIsolated ? 'wifi' : 'wifi_off'}</span>
                          <span>{selectedProcess.isIsolated ? (selectedProcess.isDemo ? 'Release Isolation' : 'Release Network Block') : (selectedProcess.isDemo ? 'Isolate' : 'Isolate Network')}</span>
                      </button>}
                    </div>
                  )}
                  {selectedProcess.type !== 'dead' && selectedProcessHasProtectedActions && (
                    <p className="protected-process-action-note">
                      Kill is disabled for Security and System processes to protect system, desktop, networking, and security services. New isolation and Repair &amp; Patch are unavailable for these categories. If a network block is already active, use Release Network Block to restore access.
                    </p>
                  )}
                  {!selectedProcess.isDemo && selectedProcess.type !== 'dead' && hostOs === 'linux' && !isolationSupported && !selectedProcessHasProtectedActions && (
                    <p className="isolation-unavailable-note">
                      Isolate is disabled for real processes in this strict Snap build because it cannot control the host systemd manager. Demo isolation remains simulated.
                    </p>
                  )}
                  {selectedProcess.isDemo && selectedProcess.type !== 'dead' && (
                    <p className="demo-process-action-note">
                      {selectedProcess.isIsolated
                        ? 'Simulated isolation is active: network access is blocked for this example while it stays running. CPU and memory are unchanged; select Release Isolation to restore access.'
                        : selectedProcess.isPatched
                          ? 'Repair & Patch completed in the demo: this example is now healthy and its CPU and memory use are lower. Kill moves it to the Crypt; Isolate blocks simulated network access. No host process is affected.'
                        : selectedProcess.type === 'zombie'
                          ? 'Demo actions are simulated. Kill moves this stale entry to the Crypt; Repair & Patch clears it through simulated parent cleanup; Isolate blocks simulated network access. No host process is affected.'
                          : 'Demo actions are simulated. Kill moves this card to the Crypt; Repair & Patch restores it to a healthy state with lower resource use; Isolate blocks simulated network access. No host process is affected.'}
                    </p>
                  )}
                  {!selectedProcess.isDemo && selectedProcess.type !== 'dead' && selectedIsolationSupported && !selectedProcessHasProtectedActions && (
                    <p className="demo-process-action-note">
                      {selectedProcess.isIsolated
                        ? 'Systemd has applied an IPv4/IPv6 deny policy to this temporary process scope. Child processes share it; existing sockets may continue working, and Unix-domain sockets are not blocked. Release Network Block restores the original systemd cgroup.'
                        : 'Linux systemd can apply an IPv4/IPv6 deny policy to a temporary process scope. Child processes may share it; existing sockets may continue working. This requires administrator authorization and cgroup BPF support.'}
                    </p>
                  )}
                  </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* BOTTOM DRAWER: EPITAPHS */}
          <footer
            ref={epitaphsSectionRef}
            className={`epitaphs-section fixed bottom-0 left-0 right-0 z-30 border-t border-slate-800 px-[22px] py-[14px] shadow-2xl ${epitaphsHeight !== null ? 'is-resized' : ''}`}
            style={epitaphsHeight !== null ? { height: `${epitaphsHeight}px`, minHeight: `${epitaphsMinHeight}px` } : undefined}
          >
            <div
              className="epitaphs-resize-handle"
              role="separator"
              aria-label="Resize Epitaphs panel"
              aria-orientation="horizontal"
              aria-valuemin={epitaphsMinHeight ?? undefined}
              aria-valuemax={epitaphsMinHeight === null ? undefined : Math.max(epitaphsMinHeight, window.innerHeight - 58)}
              aria-valuenow={epitaphsHeight ?? epitaphsMinHeight ?? undefined}
              tabIndex={0}
              onPointerDown={startEpitaphsResize}
              onPointerMove={moveEpitaphsResize}
              onPointerUp={stopEpitaphsResize}
              onPointerCancel={stopEpitaphsResize}
              onKeyDown={handleEpitaphsResizeKeyDown}
            />
            <div className="epitaphs-content pr-[62px]">
              <div className="epitaphs-heading-row flex items-center justify-between mb-2">
                <div className="epitaphs-heading flex items-center space-x-2 text-purple-400">
                  <span className="material-icons epitaphs-icon">history_edu</span>
                  <h4 className="font-heading font-bold text-[16px]">EPITAPHS</h4>
                </div>
                <div className="epitaphs-feed-controls">
                  <button
                    type="button"
                    className="epitaph-clear-button"
                    onClick={() => setLogs([])}
                    title="Clear console text"
                    aria-label="Clear Epitaphs console"
                  >
                    CLEAR
                  </button>
                  <span className="text-[11px] text-gray-500 font-ubuntu-mono">LIVE PROCESS FEED</span>
                </div>
              </div>
              <div ref={epitaphsConsoleRef} className="epitaphs-console-body bg-[#07070a] p-[10px] rounded-xl border border-slate-900 h-[94px] overflow-y-auto font-ubuntu-mono text-[14px] space-y-1">
                {logs.map((log, idx) => {
                  const timestamp = log.match(/^(\[\d{2}:\d{2}\]\s*)/)?.[0] || '';
                  const message = log.slice(timestamp.length);
                  const tagSequence = message.match(/^(?:\[[^\]]+\]\s*)+/)?.[0] || '';
                  const tags = [...tagSequence.matchAll(/\[([^\]]+)\]/g)].map(match => match[0]);
                  const tagColor = tag => {
                    const label = tag.toUpperCase();
                    if (label === '[SIMULATED]' || label === '[DEMO]') return '#3a9bdb';
                    if (label === '[REPAIR & PATCH]') return '#34d399';
                    if (label === '[KILL]' || label === '[KILL CONFIRMED]') return '#ff4141';
                    if (label === '[ISOLATION FAILED]') return '#ff4141';
                    if (label === '[ISOLATE]' || label.includes('ISOLATION')) return '#fde68a';
                    if (label === '[STALE DATA]') return '#fde68a';
                    if (['[VISIBILITY NOTE]', '[CONNECT]'].includes(label)) return '#b495fc';
                    return undefined;
                  };
                  const logClass = message.startsWith('[CONNECTION] Connected to')
                    ? 'is-connected'
                    : (/^\[(?:CONNECTION ERROR|DISCONNECT)\]/.test(message)
                      || (message.startsWith('[CONNECTION]') && /interrupted|could not reach|disconnected|disconnect/i.test(message))
                      ? 'is-disconnected'
                      : '');
                  const logColor = logClass === 'is-connected' ? '#34d399' : (logClass === 'is-disconnected' ? '#f87171' : undefined);
                  return (
                    <div key={idx} className={`epitaph-log ${logClass}`} style={{ overflowWrap: 'anywhere', color: logColor }}>
                      {timestamp && <span className="epitaph-log-timestamp" style={{ color: '#fff' }}>{timestamp}</span>}
                      {tags.map((tag, tagIndex) => <span key={tagIndex} className="epitaph-log-tag" style={tagColor(tag) ? { color: tagColor(tag) } : undefined}>{tag}{' '}</span>)}
                      {tagSequence ? message.slice(tagSequence.length) : message}
                    </div>
                  );
                })}
              </div>
            </div>
          </footer>

          {/* FIXED BOTTOM-RIGHT TOGGLES (STACKED) */}
          <div className="theme-audio-toggle-stack fixed bottom-[22px] right-[22px] z-40 flex flex-col items-center">
            <button
              onClick={() => {
                playTapSound(SOFT_TAP_SOUND_SRC);
                setIsDarkMode(!isDarkMode);
              }}
              className="theme-audio-toggle w-[46px] h-[46px] bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-full shadow-lg border border-slate-700 flex items-center justify-center transition-all"
              title="Toggle Light/Dark Theme"
            >
              <span className="material-icons text-[22px]">{isDarkMode ? 'wb_sunny' : 'nightlight_round'}</span>
            </button>

            <button
              onClick={handleAudioToggle}
              className={`theme-audio-toggle w-[46px] h-[46px] rounded-full shadow-lg border flex items-center justify-center transition-all ${
                isAudioOn ? 'bg-purple-700 text-white border-purple-500' : 'bg-slate-800 text-gray-400 border-slate-700'
              }`}
              title={audioPlaybackBlocked ? 'Music enabled; interact with the page to start playback' : 'Toggle Background Music'}
            >
              <span className="material-icons text-[22px]">{isAudioOn ? 'volume_up' : 'volume_off'}</span>
            </button>
          </div>
          <audio className="hidden" ref={backgroundMusicRef} src={AMBIENT_MUSIC_SRC} loop={true} preload="auto" autoPlay={true} muted={true} />
          <audio className="hidden" ref={deadProcessMusicRef} src={DEAD_PROCESS_MUSIC_SRC} loop={true} preload="auto" />
          <audio className="hidden" src={DIGITAL_TAP_SOUND_SRC} preload="auto" />
          <audio className="hidden" src={SOFT_TAP_SOUND_SRC} preload="auto" />
        </div>
      );
    }

    ReactDOM.createRoot(document.getElementById('root')).render(<App />);
