    const { useState, useEffect, useLayoutEffect, useRef } = React;

    // Default Mock Process Dataset with Sub-categories (retired; live data only).
    const INITIAL_PROCESSES = [];
    const MAX_REAPED_PROCESSES = 3;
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
      if (normalizedName === 'dockerd') return 'dockerd (background service)';
      if (['sys-sweep-daemo', 'sys-sweep-daemon'].includes(normalizedName) || rawName === 'sys-sweep-daemo') return 'sys-sweep-daemon (background service)';
      if (['systemd', 'systemd-journald', 'dbus-daemon', 'dbus-broker'].includes(normalizedName)
        && roleDescription !== 'Role unknown from available process metadata.') {
        return `${rawName || executableName} (background service)`;
      }
      return rawName || executableName || '(name unavailable)';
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

    const PROCESS_CHART_COLORS = {
      healthy: '#34d399',
      zombie: '#a1e335',
      dead: '#94a3b8',
      leaking: '#fde68a',
      orphan: '#c095fc',
      rogue: '#f9a8d4'
    };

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
        category: process.category || 'App/Worker',
        type: typeByClassification[process.classification] || 'healthy',
        cpu: Number(process.cpu_percent || 0),
        mem: Number(process.memory_bytes || 0) / (1024 * 1024),
        parent: process.parent_pid == null ? null : `PID #${process.parent_pid}`,
        time: Math.max(0, sampledAt - startTime),
        bio: process.classification_reason || 'No configured anomaly was detected in the available process data.',
        osStatus: process.os_status,
        startTime
      };
    }

    const scatterPointLabelsPlugin = {
      id: 'scatterPointLabels',
      afterDatasetsDraw(chart) {
        if (chart.config.type !== 'scatter') return;

        const { ctx, chartArea } = chart;
        ctx.save();
        ctx.beginPath();
        ctx.rect(chartArea.left, chartArea.top, chartArea.right - chartArea.left, chartArea.bottom - chartArea.top);
        ctx.clip();
        ctx.font = '6px "Varela Round", sans-serif';
        ctx.fillStyle = chart.options.color;
        ctx.textBaseline = 'bottom';

        chart.data.datasets.forEach((dataset, datasetIndex) => {
          const points = chart.getDatasetMeta(datasetIndex).data;
          dataset.data.forEach((point, pointIndex) => {
            const position = points[pointIndex].getProps(['x', 'y'], true);
            const label = `${point.name} (PID #${point.id})`;
            const maxWidth = chartArea.right - position.x - 6;
            if (maxWidth > 12) ctx.fillText(label, position.x + 5, position.y - 4, maxWidth);
          });
        });

        ctx.restore();
      }
    };

    function buildProcessChartData(mode, processes) {
      if (mode === 'scatter') {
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
                time: process.time
              })),
            backgroundColor: PROCESS_CHART_COLORS[type],
            borderColor: PROCESS_CHART_COLORS[type],
            pointRadius: 2,
            pointHoverRadius: 4
          })).filter(dataset => dataset.data.length > 0)
        };
      }

      const processBarColors = processes.map((_, index) => {
        const hue = index * 360 / Math.max(processes.length, 1);
        return {
          cpu: `hsl(${hue}, 76%, 56%)`,
          memory: `hsl(${hue}, 58%, 72%)`
        };
      });

      return {
        labels: processes.map(process => process.name),
        datasets: [
          {
            label: 'CPU (%)',
            data: processes.map(process => process.cpu),
            backgroundColor: processBarColors.map(colors => colors.cpu),
            borderRadius: 3,
            barThickness: 8,
            grouped: true,
            xAxisID: 'xCpu'
          },
          {
            label: 'Memory (MB)',
            data: processes.map(process => process.mem),
            backgroundColor: processBarColors.map(colors => colors.memory),
            borderRadius: 3,
            barThickness: 8,
            grouped: true,
            xAxisID: 'xMemory'
          }
        ]
      };
    }

    function buildProcessChartOptions(mode, processes, isDarkMode = true) {
      const textColor = isDarkMode ? '#cbd5e1' : '#334155';
      const maxMemoryValue = processes.reduce((maximum, process) => Math.max(maximum, process.mem), 0);
      const maxMemory = Math.max(100, Math.ceil(maxMemoryValue / 50) * 50);
      const axisFont = {
        family: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
        size: 7
      };
      const axisStyle = {
        ticks: { color: textColor, font: axisFont },
        grid: { color: isDarkMode ? 'rgba(148, 163, 184, 0.12)' : 'rgba(71, 85, 105, 0.18)' }
      };

      return {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 500, easing: 'easeOutQuart' },
        animations: mode === 'grouped_bar'
          ? {
              x: { duration: 500, easing: 'easeOutQuart' },
              backgroundColor: { from: 'rgba(0, 0, 0, 0)', duration: 500, easing: 'easeOutQuart' }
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
            displayColors: false,
            position: 'nearest',
            animation: { duration: 0 },
            callbacks: {
              title(items) {
                if (mode === 'scatter' && items.length) {
                  const point = items[0].raw;
                  return [`${point.name} (PID #${point.id})`, `Graveyard time: ${formatProcessDuration(point.time)}`];
                }
                const process = processes[items[0]?.dataIndex];
                return process
                  ? [process.name, formatProcessDuration(process.time)]
                  : '';
              },
              label(context) {
                if (mode === 'scatter') return `CPU: ${context.raw.x.toFixed(2)}% · Memory: ${context.raw.y.toFixed(2)} MB`;
                const process = processes[context.dataIndex];
                return process ? `(PID #${process.id})` : '';
              },
              labelTextColor() {
                return mode === 'grouped_bar' ? '#c095fc' : textColor;
              },
              afterLabel(context) {
                if (mode !== 'grouped_bar') return '';
                const process = processes[context.dataIndex];
                return process ? `CPU: ${process.cpu.toFixed(2)}% | MEM: ${process.mem.toFixed(2)}MB` : '';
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
                max: 100,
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
                max: 100,
                title: { display: true, text: 'CPU (%)', color: textColor, font: axisFont }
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

    function App() {
      const [showSplash, setShowSplash] = useState(true);
      const [splashTimer, setSplashTimer] = useState(5);

      const [processes, setProcesses] = useState(INITIAL_PROCESSES);
      const [leavingProcesses, setLeavingProcesses] = useState([]);
      const [leavingProcessKeys, setLeavingProcessKeys] = useState([]);
      const [connectionStatus, setConnectionStatus] = useState('disconnected');
      const [connectionEnabled, setConnectionEnabled] = useState(() => new URLSearchParams(window.location.search).get('connect') === '1');
      const [snapshotSummary, setSnapshotSummary] = useState({ total_visible: 0, kernel_tasks: 0, healthy: 0, zombie: 0, orphan: 0, suspected_leak: 0, rogue: 0 });
      const [snapshotWarning, setSnapshotWarning] = useState('');
      const [selectedProcess, setSelectedProcess] = useState(null);
      const [showKillConfirmation, setShowKillConfirmation] = useState(false);
      const [filterCategories, setFilterCategories] = useState(['ALL']);
      const [processCategoryFilters, setProcessCategoryFilters] = useState([]);
      const [searchQuery, setSearchQuery] = useState('');
      const searchQueryRef = useRef('');
      const [isProcessScrolling, setIsProcessScrolling] = useState(false);
      const [isChartScrolling, setIsChartScrolling] = useState(false);
      const [chartMode, setChartMode] = useState('grouped_bar');
      const [chartLoadError, setChartLoadError] = useState('');
      const [hasReceivedSnapshot, setHasReceivedSnapshot] = useState(false);
      const [isDarkMode, setIsDarkMode] = useState(true);
      const [isAudioOn, setIsAudioOn] = useState(true);
      const [epitaphsHeight, setEpitaphsHeight] = useState(null);
      const [epitaphsMinHeight, setEpitaphsMinHeight] = useState(null);
      const isDeadProcessPopupOpen = selectedProcess?.type === 'dead';
      const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
      const eventSourceRef = useRef(null);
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
      const epitaphsSectionRef = useRef(null);
      const epitaphsConsoleRef = useRef(null);
      const epitaphsMinimumHeightRef = useRef(null);
      const epitaphsResizePointerRef = useRef(null);
      const [logs, setLogs] = useState([
        '[SYSTEM READY] Read-only monitor ready. Press CONNECT to stream live process data.'
      ]);
      searchQueryRef.current = searchQuery;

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
        setSnapshotSummary({ total_visible: 0, kernel_tasks: 0, healthy: 0, zombie: 0, orphan: 0, suspected_leak: 0, rogue: 0 });
        setHasReceivedSnapshot(false);
        healthyCardIdentityRef.current = [];
        cardOrderIdentityRef.current = [];
        lastSampleAtRef.current = null;
      };

      const applyDaemonSnapshot = (event) => {
          try {
            const payload = JSON.parse(event.data);
            setConnectionStatus('connected');
            setHasReceivedSnapshot(true);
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
        if (eventSourceRef.current) return;
        const isDaemonOrigin = window.location.port === '8765'
          && ['127.0.0.1', 'localhost'].includes(window.location.hostname);
        if (!isDaemonOrigin) {
          setConnectionStatus('connecting');
          setSnapshotWarning('Locating the local Sys Sweep daemon.');
          addLog('[CONNECT] Locating the local daemon and opening its dashboard.');
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 2500);
          fetch('http://127.0.0.1:8765/', { mode: 'no-cors', cache: 'no-store', signal: controller.signal })
            .then(() => window.location.assign('http://127.0.0.1:8765/?connect=1'))
            .catch(() => {
              setConnectionStatus('disconnected');
              setSnapshotWarning('The local daemon is not running. Start Sys Sweep from its app launcher, then click CONNECT again.');
              addLog('[CONNECTION ERROR] The local daemon is not running. Start Sys Sweep from its app launcher, then retry.');
            })
            .finally(() => clearTimeout(timeout));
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
              else addLog('[CONNECTION] Could not reach the local daemon. Use the Sys Sweep launcher and retry.');
              connectionFailureLoggedRef.current = true;
            }
          } else {
            setConnectionStatus('disconnected');
          }
        };
        return () => {
          source.close();
          if (eventSourceRef.current === source) eventSourceRef.current = null;
        };
      }, [connectionEnabled, filterCategories, processCategoryFilters]);

      const disconnectFromDaemon = () => {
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

      useEffect(() => () => eventSourceRef.current?.close(), []);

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
            setHasReceivedSnapshot(true);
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
          if (targetAudio.paused) targetAudio.volume = 0;

          const playback = targetAudio.play();
          playback.then(() => {
            if (isCancelled || attempt !== playbackAttempt) return;
            removeRetryHandlers();
            targetAudio.dataset.sysSweepStarted = 'true';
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
        if (splashTimer > 0) {
          const timer = setTimeout(() => setSplashTimer(splashTimer - 1), 1000);
          return () => clearTimeout(timer);
        } else {
          setShowSplash(false);
        }
      }, [splashTimer]);

      useEffect(() => {
        if (!processChartCanvasRef.current) return;
        if (!window.Chart) {
          setChartLoadError('Chart.js could not be loaded. Check your connection and reload the dashboard.');
          return;
        }

        processChartRef.current = new window.Chart(processChartCanvasRef.current, {
          type: 'bar',
          data: { labels: [], datasets: [] },
          options: buildProcessChartOptions('grouped_bar', [], isDarkMode),
          plugins: [scatterPointLabelsPlugin]
        });
        setChartLoadError('');

        return () => {
          processChartRef.current?.destroy();
          processChartRef.current = null;
        };
      }, []);

      const activeCount = snapshotSummary.total_visible ?? 0;
      const kernelTaskCount = snapshotSummary.kernel_tasks ?? 0;
      const zombieCount = snapshotSummary.zombie ?? 0;
      const leakCount = snapshotSummary.suspected_leak ?? 0;
      const orphanCount = snapshotSummary.orphan ?? 0;
      const rogueCount = snapshotSummary.rogue ?? 0;
      const healthyCount = snapshotSummary.healthy ?? 0;
      const healthScore = activeCount > 0 ? Math.round((healthyCount / activeCount) * 100) : null;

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

      const handleRepair = (proc) => {
        playTone(520, 0.2);
        setProcesses(prev => reapProcess(prev, proc.identityKey || proc.id, 'Repair & Patch was simulated; the host process was not changed.'));
        addLog(`[SIMULATED] [REPAIR & PATCH] PID #${proc.id} (${proc.name}) moved to the Crypt in the demo. No patch was created.`);
        setSelectedProcess(null);
      };

      const waitForTermination = async (proc) => {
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
              setProcesses(previous => reapProcess(previous, identity, 'The process exited after Sys Sweep sent the termination signal.', proc));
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

      const handleKill = async (proc) => {
        const identity = proc.identityKey || proc.id;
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
            void waitForTermination(proc);
          } else {
            setProcesses(previous => reapProcess(previous, identity, payload.message || 'The process exited after a termination request.', proc));
            addLog(`[KILL CONFIRMED] PID #${proc.id} - ${proc.name}. ${payload.message || 'The process exited.'}`);
            if (payload.status === 'daemon_stopping') {
              eventSourceRef.current?.close();
              eventSourceRef.current = null;
              setConnectionEnabled(false);
              setConnectionStatus('disconnected');
              setSnapshotWarning('The Sys Sweep daemon stopped because its process was terminated.');
            }
          }
        } catch (error) {
          addLog(`[KILL FAILED] PID #${proc.id} (${proc.name}): ${error.message}`);
          setSnapshotWarning(error.message);
        }
      };

      const handleIsolate = (proc) => {
        playTone(440, 0.15);
        addLog(`[SIMULATED] [ISOLATE] PID #${proc.id} (${proc.name}) recorded in the demo. No sandbox was created.`);
        setSelectedProcess(null);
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
        const chart = processChartRef.current;
        if (!chart) return;

        chart.config.type = chartMode === 'scatter' ? 'scatter' : 'bar';
        chart.data = buildProcessChartData(chartMode, activeProcesses);
        chart.options = buildProcessChartOptions(chartMode, activeProcesses, isDarkMode);
        chart.update();
      }, [processes, filterCategories, processCategoryFilters, searchQuery, chartMode, isDarkMode]);

      // Filter non-dead processes and sort dynamically by CPU (Highest to Lowest)
      const filteredProcessCandidates = processes
        .filter(p => p.type !== 'dead')
        .filter(p => filterCategories.includes('ALL') || filterCategories.some(category => FILTER_CATEGORY_TYPES[category] === p.type))
        .filter(p => processCategoryFilters.length === 0 || processCategoryFilters.includes(p.category || 'App/Worker'))
        .filter(p => p.name.toLowerCase().includes(searchQuery.toLowerCase()) || p.osName.toLowerCase().includes(searchQuery.toLowerCase()) || p.executableName.toLowerCase().includes(searchQuery.toLowerCase()) || p.id.includes(searchQuery))
        .sort((a, b) => b.cpu - a.cpu);
      const healthyProcessCandidates = filteredProcessCandidates.filter(process => process.type === 'healthy');
      const healthyCandidatesByIdentity = new Map(healthyProcessCandidates.map(process => [process.identityKey || process.id, process]));
      const healthyCardIdentities = healthyCardIdentityRef.current.filter(identity => healthyCandidatesByIdentity.has(identity));
      for (const process of healthyProcessCandidates) {
        const identity = process.identityKey || process.id;
        if (healthyCardIdentities.length >= 6) break;
        if (!healthyCardIdentities.includes(identity)) healthyCardIdentities.push(identity);
      }
      healthyCardIdentityRef.current = healthyCardIdentities;
      const activeProcesses = filteredProcessCandidates
        .filter(process => process.type !== 'healthy' || healthyCardIdentities.includes(process.identityKey || process.id));
      const activeProcessByIdentity = new Map(activeProcesses.map(process => [process.identityKey || process.id, process]));
      const activeCardIdentities = cardOrderIdentityRef.current.filter(identity => activeProcessByIdentity.has(identity));
      for (const process of activeProcesses) {
        const identity = process.identityKey || process.id;
        if (!activeCardIdentities.includes(identity)) activeCardIdentities.push(identity);
      }
      cardOrderIdentityRef.current = activeCardIdentities;
      const activeCardProcesses = activeCardIdentities.map(identity => activeProcessByIdentity.get(identity));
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
      const chartMemoryMax = Math.max(100, Math.ceil(activeProcesses.reduce((maximum, process) => Math.max(maximum, process.mem), 0) / 50) * 50);
      const rawMemoryTickStep = chartMemoryMax / 5;
      const memoryTickMagnitude = 10 ** Math.floor(Math.log10(rawMemoryTickStep));
      const memoryTickFraction = rawMemoryTickStep / memoryTickMagnitude;
      const memoryTickStep = (memoryTickFraction <= 1 ? 1 : memoryTickFraction <= 2 ? 2 : memoryTickFraction <= 5 ? 5 : 10) * memoryTickMagnitude;
      const memoryAxisTicks = [];
      for (let tick = 0; tick < chartMemoryMax; tick += memoryTickStep) memoryAxisTicks.push(tick);
      if (memoryAxisTicks[memoryAxisTicks.length - 1] !== chartMemoryMax) memoryAxisTicks.push(chartMemoryMax);
      const cpuAxisTicks = [0, 20, 40, 60, 80, 100];
      const isGroupedBarChart = chartMode === 'grouped_bar';
      const chartCanvasHeight = isGroupedBarChart
        ? Math.max(114, activeProcesses.length * 38.5)
        : 292;

      // Dead processes resting in the Crypt column
      const deadProcesses = processes
        .filter(p => p.type === 'dead')
        .sort((a, b) => (b.reapedAt || 0) - (a.reapedAt || 0));

      return (
        <div className={`min-h-screen fixed-landscape-root ${isDarkMode ? '' : 'light-theme'}`}>
          {showSplash && (
            <div className="fixed inset-0 z-50 bg-black flex flex-col items-center justify-center text-white transition-opacity duration-1000">
              <div className="text-center p-[30px]">
                <div className="mb-6 flex justify-center">
                  <div className="w-[109px] h-[109px] flex items-center justify-center animate-pulse">
                    <img
                      src="assets/images/logo.png"
                      alt="Sys Sweep logo"
                      draggable="false"
                      className="splash-logo-image"
                    />
                  </div>
                </div>
                <h1 className="text-[42px] font-heading font-bold mb-3 tracking-wide text-purple-300">Sys Sweep</h1>
                <p className="text-gray-400 text-[24px] mb-8 max-w-[900px] mx-auto">Initializing system daemon & loading procfs process telemetry...</p>
                <div className="flex items-center justify-center space-x-2">
                  <div className="w-[10px] h-[10px] bg-purple-500 rounded-full animate-bounce"></div>
                  <div className="w-[10px] h-[10px] bg-purple-400 rounded-full animate-bounce splash-bounce-delay-200"></div>
                  <div className="w-[10px] h-[10px] bg-purple-300 rounded-full animate-bounce splash-bounce-delay-400"></div>
                </div>
                <div className="mt-6 text-[21px] text-purple-400 font-ubuntu-mono">Launching dashboard in {splashTimer}s...</div>
              </div>
            </div>
          )}

          {showKillConfirmation && selectedProcess && (
            <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-[14px]">
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="kill-confirmation-title"
                className="w-full max-w-[446px] bg-[#181824] border border-red-700/70 rounded-2xl p-[22px] shadow-2xl text-center"
              >
                <h2 id="kill-confirmation-title" className="font-heading font-bold text-[18px] text-white mb-3">
                  Confirm process termination
                </h2>
                <p className="text-gray-200 mb-6">
                  Are you sure you want to kill this process? This will terminate {selectedProcess.name} (PID #{selectedProcess.id}) and cannot be undone.
                </p>
                <p className="text-gray-400 text-[13px] mb-6">
                  {selectedProcess.executableName?.toLowerCase().startsWith('sys-sweep-daemon')
                    ? 'This will stop Sys Sweep monitoring and disconnect the dashboard.'
                    : 'Only this process identity will be targeted. Related application processes may also close if the operating system or application exits them.'}
                </p>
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
              <button
                type="button"
                onClick={connectionEnabled ? disconnectFromDaemon : connectToDaemon}
                aria-pressed={connectionEnabled}
                className={`ml-px topbar-control topbar-stat-pill connect-toggle ${connectionEnabled ? 'is-connected' : 'is-disconnected'} bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 text-white px-2 py-1 text-[12px] font-bold`}
              >
                <span className="material-icons connect-power-icon" aria-hidden="true">power_settings_new</span>
                {connectionEnabled ? 'DISCONNECT' : 'CONNECT'}
              </button>
            </div>

            <div className="flex items-center gap-1">
              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center space-x-2.5 text-[13px] font-medium text-white">
                <span className="w-3 h-3 rounded-full bg-[#34d399] shadow-[0_0_8px_#34d399]"></span>
                <span>Active: <strong className="text-white">{activeCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full flex items-center text-[13px] font-medium text-white">
                <span>Kernel tasks: <strong className="text-white">{kernelTaskCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center space-x-2.5 text-[13px] font-medium">
                <span className={`material-icons text-[18px] ${healthColor.textClass}`}>favorite</span>
                <span>Health: <strong className={healthColor.textClass}>{healthScore === null ? '—' : `${healthScore}%`}</strong> ({activeCount} processes)</span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center text-[13px] font-medium text-white">
                <span>Rogues: <strong className="text-white">{rogueCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center text-[13px] font-medium text-white">
                <span>Leaks: <strong className="text-white">{leakCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center text-[13px] font-medium text-white">
                <span>Zombies: <strong className="text-white">{zombieCount}</strong></span>
              </div>

              <div className="topbar-control topbar-stat-pill bg-[#25252b]/65 backdrop-blur-md rounded-full border border-purple-400/30 flex items-center text-[13px] font-medium text-white">
                <span>Orphans: <strong className="text-white">{orphanCount}</strong></span>
              </div>

            </div>
          </header>

          {/* MAIN CANVAS: Active Meadow Grid + Side Crypt Column */}
          <main className="dashboard-main pt-[58px] pb-0 px-[22px]">
            <div className="toolbar-bottom-glow -mx-[22px] sticky top-[58px] z-30 bg-dark-card bg-[#121218] p-[14px] rounded-none border border-slate-800 mb-6 flex flex-nowrap items-center justify-between gap-4 shadow-md">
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

            </div>

            {/* Split Screen Grid Layout: Active Process Meadow (Left) & Crypt Column (Right) */}
            <div className="process-crypt-layout grid gap-6">
              {/* ACTIVE / ANOMALY PROCESS MEADOW (Sorted Highest to Lowest CPU) */}
              <div
                onScroll={handleProcessScroll}
                className={`active-process-scroll ${isProcessScrolling ? 'is-scrolling' : ''} grid grid-cols-2 xl:grid-cols-3 gap-5`}
              >
                <p className="process-description active-process-note text-gray-200 text-[14px] leading-relaxed">
                  Showing max. 6 healthy processes with highest resource usage.
                </p>
                {processCardsToRender.map(({ process: proc, isLeaving }) => {
                  const meta = TYPE_META[proc.type] || TYPE_META.healthy;
                  const cpuColor = getResourceColor(proc.cpu);
                  const cpuFill = Math.min(100, Math.max(0, proc.cpu));
                  const memoryFill = Math.min(100, (proc.mem / 500) * 100);
                  const memoryColor = getResourceColor(memoryFill);

                  return (
                    <div
                      key={proc.identityKey || proc.id}
                      onClick={() => setSelectedProcess(proc)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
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
                              <span className="process-card-pid whitespace-nowrap text-gray-subtle text-gray-300 text-[14px] font-ubuntu-mono">PID #{proc.id}</span>
                            </div>
                            <div className="flex shrink-0 flex-col process-card-header-pills gap-1">
                              <span className={`shrink-0 whitespace-nowrap px-2 py-[2px] rounded-md text-[12px] font-ubuntu-mono font-semibold border ${meta.badgeBg}`}>
                                {meta.label}
                              </span>
                              <span className="process-card-category-pill whitespace-nowrap text-[12px] font-ubuntu-mono px-2 py-[2px] rounded-md bg-slate-800 text-gray-300 border border-slate-700">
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
                              <div className="process-resource-bar w-full bg-slate-800 rounded-full overflow-hidden">
                                <div className="progress-fill h-full transition-all duration-500" style={{ backgroundColor: cpuColor, width: `${cpuFill}%` }}></div>
                              </div>
                            </div>

                            <div>
                              <div className="flex justify-between text-[14px] text-gray-200 font-ubuntu-mono mb-1">
                                <span>MEMORY</span>
                                <span>{proc.mem.toFixed(2)}MB</span>
                              </div>
                              <div className="process-resource-bar w-full bg-slate-800 rounded-full overflow-hidden">
                                <div className="progress-fill h-full transition-all duration-500" style={{ backgroundColor: memoryColor, width: `${memoryFill}%` }}></div>
                              </div>
                            </div>
                            <div id={`process-tooltip-${proc.id}`} className="process-card-tooltip" role="tooltip">
                              <span className="font-bold text-purple-300">Bio:</span>
                              <span>{proc.epitaph || proc.bio}</span>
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
                          onClick={() => setChartMode('grouped_bar')}
                          aria-pressed={chartMode === 'grouped_bar'}
                          className={`chart-mode-button font-heading px-2 py-1 rounded-lg text-[12px] font-bold transition-all ${
                            chartMode === 'grouped_bar'
                              ? 'is-active is-selected text-white shadow-md'
                              : 'bg-[#1a1a24] text-gray-300 hover:bg-slate-800'
                          }`}
                        >
                          <span className="material-icons">bar_chart</span>
                          <span>CPU &amp; MEM</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartMode('scatter')}
                          aria-pressed={chartMode === 'scatter'}
                          className={`chart-mode-button font-heading px-2 py-1 rounded-lg text-[12px] font-bold transition-all ${
                            chartMode === 'scatter'
                              ? 'is-active is-selected text-white shadow-md'
                              : 'bg-[#1a1a24] text-gray-300 hover:bg-slate-800'
                          }`}
                        >
                          <span className="material-icons">scatter_plot</span>
                          <span>CPU vs MEM</span>
                        </button>
                      </div>
                    </div>
                  </div>
                  {chartLoadError ? (
                    <p className="process-chart-error" role="alert">{chartLoadError}</p>
                  ) : (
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
                          <canvas ref={processChartCanvasRef} aria-label="Filtered process CPU and memory chart" role="img"></canvas>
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
                                  style={{ left: `${index * 20}%` }}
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
                          onClick={() => setSelectedProcess(proc)}
                          className="dead-process-card bg-[#0e0e14] border border-slate-800 rounded-xl p-[10px] cursor-pointer hover:border-slate-600 transition-all flex items-center gap-3"
                        >
                          <div className="flex-shrink-0">
                            <div className="relative top-[1px]">
                              <ProcessAvatar
                                type={proc.previousType || proc.type}
                                isDead={true}
                                className="tombstone-avatar-image"
                              />
                            </div>
                          </div>
                          <div className="dead-process-card-content">
                            <h4 className="font-heading font-bold text-[13px] text-white truncate">{proc.name}</h4>
                            <div className="flex items-center space-x-2 mt-0.5">
                              <span className="text-[14px] font-ubuntu-mono text-gray-300">PID #{proc.id}</span>
                              <span className="text-[13px] font-ubuntu-mono px-2 py-0.5 rounded-md bg-slate-900 text-gray-300 border border-slate-800">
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
            </div>
          </main>

          {/* CLOSE-UP TOMBSTONE MODAL */}
          {selectedProcess && (
            <div
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-[14px]"
              onClick={() => {
                setSelectedProcess(null);
                setShowKillConfirmation(false);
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
                      <div className="dead-popup-details-card">
                        <h2 className="dead-popup-name dead-popup-line-highlight font-heading font-bold text-[17px] text-white">
                          {selectedProcess.name}
                        </h2>
                        <p className="dead-popup-pid dead-popup-line-highlight font-ubuntu-mono text-[16px]">
                          <span>PID</span> <span>#{selectedProcess.id}</span>
                        </p>
                        <p className="dead-popup-line-highlight text-gray-300 font-ubuntu-mono text-[16px]">
                          <span className="text-[#fde68a]">{selectedProcess.category || 'Worker'}</span>
                          {selectedProcess.parent && (
                            <>
                              {' • '}
                              <span className="text-[#a1e335]">Parent:</span> <span className="text-white">{selectedProcess.parent}</span>
                            </>
                          )}
                        </p>
                        <div className="process-popup-stats dead-popup-line-highlight font-ubuntu-mono">
                          <span><span className="text-gray-300">MEMORY</span> <span className="text-white font-bold">{Number(selectedProcess.memAtDeath ?? selectedProcess.mem).toFixed(2)} MB</span></span>
                          <span aria-hidden="true" className="text-gray-500">•</span>
                          <span><span className="text-gray-300">CPU USAGE</span> <span className="text-white font-bold">{(selectedProcess.cpuAtDeath ?? selectedProcess.cpu).toFixed(2)}%</span></span>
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
                        <span className="shrink-0 whitespace-nowrap text-[13px] font-ubuntu-mono px-2 py-[2px] rounded-md bg-slate-800 text-gray-300 border border-slate-700">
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
                        PID <span className="text-white">#{selectedProcess.id}</span>
                      </p>
                      <p className="text-gray-300 font-ubuntu-mono text-[16px] mt-[2px]">
                        <span className="text-[#fde68a]">{selectedProcess.category || 'Worker'}</span>
                        {selectedProcess.parent && (
                          <>
                            {' • '}
                            <span className="text-[#a1e335]">Parent:</span> <span className="text-white">{selectedProcess.parent}</span>
                          </>
                        )}
                      </p>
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

                  <div className={`bg-[#101018] border border-slate-800 rounded-2xl p-[14px] ${selectedProcess.type === 'dead' ? 'text-center mb-0' : 'text-left mb-[13px]'}`}>
                    <h4 className="process-description-heading tombstone-section-heading font-epitaph text-[18px] text-center mb-2 border-b border-slate-800 pb-1">
                      {selectedProcess.type === 'dead' ? 'Cause of Death:' : 'Bio:'}
                    </h4>
                    <p className="process-description text-gray-200 text-[14px] leading-relaxed">
                      {selectedProcess.type === 'dead' ? (selectedProcess.epitaph || selectedProcess.bio) : (
                        <>
                          {selectedProcess.roleDescription}
                          <span className="block mt-2 text-gray-400 text-[12px] font-ubuntu-mono">Executable: {selectedProcess.executableName}</span>
                          <span className="block mt-2">{selectedProcess.bio}</span>
                        </>
                      )}
                    </p>
                  </div>

                  {selectedProcess.type !== 'dead' && (
                    <div className="process-guidance-grid bg-[#101018] border border-slate-800 rounded-2xl p-[14px] mb-[17px] text-left">
                      <section className="process-guidance-section process-guidance-column process-guidance-column-first">
                        <h4 className="process-guidance-heading tombstone-section-heading font-epitaph mb-1">Why should I care?</h4>
                        <p className="process-guidance-copy text-gray-200 leading-relaxed">{TYPE_META[selectedProcess.type]?.whyCare}</p>
                      </section>
                      <section className="process-guidance-section process-guidance-column process-guidance-column-last">
                        <h4 className="process-guidance-heading tombstone-section-heading font-epitaph mb-1">Recommended action</h4>
                        <p className="process-guidance-copy text-gray-200 leading-relaxed">{TYPE_META[selectedProcess.type]?.recommendedAction}</p>
                      </section>
                    </div>
                  )}

                  {selectedProcess.type !== 'dead' && (
                    <div className={`grid gap-3 ${selectedProcess.type === 'healthy' ? 'grid-cols-2 max-w-[280px] mx-auto' : 'grid-cols-3'}`}>
                      {selectedProcess.type !== 'healthy' && (
                        <button
                          onClick={() => handleRepair(selectedProcess)}
                          className="process-action-button bg-purple-700 hover:bg-purple-600 text-white py-[9px] px-[5px] rounded-xl flex flex-col items-center justify-center space-y-[3px] transition-all text-[15px]"
                        >
                          <span className="material-icons text-[18px]">cleaning_services</span>
                          <span>Repair & Patch</span>
                        </button>
                      )}

                      <button
                        onClick={() => setShowKillConfirmation(true)}
                        disabled={selectedProcess.terminationPending}
                        className={`process-action-button bg-red-700 hover:bg-red-600 text-white py-[9px] px-[5px] rounded-xl flex flex-col items-center justify-center space-y-[3px] transition-all text-[15px] ${selectedProcess.terminationPending ? 'opacity-50 cursor-not-allowed' : ''}`}
                      >
                        <span className="material-icons text-[18px]">skull</span>
                        <span>{selectedProcess.terminationPending ? 'Waiting' : 'Kill'}</span>
                      </button>

                      <button
                        onClick={() => handleIsolate(selectedProcess)}
                        className="process-action-button bg-blue-800 hover:bg-blue-700 text-white py-[9px] px-[5px] rounded-xl flex flex-col items-center justify-center space-y-[3px] transition-all text-[15px]"
                      >
                        <span className="material-icons text-[18px]">shield</span>
                        <span>Isolate</span>
                      </button>
                    </div>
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
                <span className="text-[11px] text-gray-500 font-ubuntu-mono">LIVE PROCESS FEED</span>
              </div>
              <div ref={epitaphsConsoleRef} className="epitaphs-console-body bg-[#07070a] p-[10px] rounded-xl border border-slate-900 h-[94px] overflow-y-auto font-ubuntu-mono text-[14px] space-y-1">
                {logs.map((log, idx) => {
                  const timestamp = log.match(/^(\[\d{2}:\d{2}\]\s*)/)?.[0] || '';
                  const message = log.slice(timestamp.length);
                  const tag = message.match(/^\[(KIRO HOOK|SYSTEM READY|STALE DATA|VISIBILITY NOTE|CONNECT|KILL CONFIRMED)\]/)?.[0] || '';
                  const tagColor = tag === '[STALE DATA]'
                    ? '#fde68a'
                    : (['[VISIBILITY NOTE]', '[CONNECT]'].includes(tag)
                      ? '#b495fc'
                      : (tag === '[KILL CONFIRMED]' ? '#ffba65' : undefined));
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
                      {tag && <span className="epitaph-log-tag" style={tagColor ? { color: tagColor } : undefined}>{tag}</span>}
                      {tag ? message.slice(tag.length) : message}
                    </div>
                  );
                })}
              </div>
            </div>
          </footer>

          {/* FIXED BOTTOM-RIGHT TOGGLES (STACKED) */}
          <div className="theme-audio-toggle-stack fixed bottom-[22px] right-[22px] z-40 flex flex-col items-center">
            <button
              onClick={() => setIsDarkMode(!isDarkMode)}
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
          <audio className="hidden" ref={backgroundMusicRef} src={AMBIENT_MUSIC_SRC} loop={true} preload="auto" autoPlay={true} />
          <audio className="hidden" ref={deadProcessMusicRef} src={DEAD_PROCESS_MUSIC_SRC} loop={true} preload="auto" />
        </div>
      );
    }

    ReactDOM.createRoot(document.getElementById('root')).render(<App />);
