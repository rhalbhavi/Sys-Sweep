// --- System Sweep Daemon --- //

// Samples system & process info at regular intervals and writes the data to stdout in JSON format.
// Output is then consumed by sys-sweep-collector, which forwards it to sys-sweep-server for storage/analysis.
// Intended to be run in a container, not directly on a host system.

use serde::Serialize;
use std::env;
use std::error::Error;
use std::io::{self, Write};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use sysinfo::{Process, System};

// Samples system/process info at regular intervals and writes JSON to stdout.
// JSON output structure:
// {
//   "sampled_at_unix_secs": 1_700_000_000,
//   "host_os": "linux",
//   "uptime_secs": 1_000_000,
//   "cpu_percent": 12.34,
//   "total_memory_bytes": 8_000_000_000,
//   "used_memory_bytes": 4_000_000_000,
//   "processes": [
//     {
//       "identity": {
//         "pid": 42,
//         "start_time_unix_secs": 1_700_000_000
//       }
//     }
//   ]
// }
#[derive(Debug, Serialize, PartialEq, Eq)]
struct ProcessIdentity {
    pid: u32,
    start_time_unix_secs: u64,
}
#[derive(Serialize)]
struct ProcessSnapshot {
    identity: ProcessIdentity,
    name: String,
    parent_pid: Option<u32>,
    cpu_percent: f32,
    memory_bytes: u64,
    os_status: String,
}
#[derive(Serialize)]
struct SystemSnapshot {
    sampled_at_unix_secs: u64,
    host_os: &'static str,
    uptime_secs: u64,
    cpu_percent: f32,
    total_memory_bytes: u64,
    used_memory_bytes: u64,
    processes: Vec<ProcessSnapshot>,
}

// -- Converts a sysinfo::Process into a ProcessSnapshot, for serialization/conversion to JSON later.
fn process_snapshot(pid: u32, process: &Process) -> ProcessSnapshot {
    ProcessSnapshot { // Note: sysinfo::Process::start_time() returns secs since boot, not seconds since epoch/start time (UNIX time).
        identity: ProcessIdentity {
            pid,
            start_time_unix_secs: process.start_time(),
        },

        // -- Return process data as owned types (String, Option<u32>, etc.) for later serialization.
        name: process.name().to_owned(), // Name - &str
        parent_pid: process.parent().map(|parent| parent.as_u32()), // PID - Option<Pid>
        cpu_percent: process.cpu_usage(), // %CPU used since last refresh - f32
        memory_bytes: process.memory(), // MEM usage in bytes - u64
        os_status: format!("{:?}", process.status()), // Status - ProcessStatus enum
    }
}

fn snapshot(system: &System) -> Result<SystemSnapshot, Box<dyn Error>> {
    let sampled_at_unix_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_secs();
    let mut processes = system
        .processes()
        .iter()
        .map(|(pid, process)| process_snapshot(pid.as_u32(), process))
        .collect::<Vec<_>>();
    processes.sort_by_key(|process| process.identity.pid);

    Ok(SystemSnapshot {
        sampled_at_unix_secs,
        host_os: env::consts::OS,
        uptime_secs: System::uptime(),
        cpu_percent: system.global_cpu_info().cpu_usage(),
        total_memory_bytes: system.total_memory(),
        used_memory_bytes: system.used_memory(),
        processes,
    })
}

fn sample_interval() -> Result<Duration, Box<dyn Error>> {
    let mut args = env::args().skip(1);
    match (args.next().as_deref(), args.next(), args.next()) {
        (None, None, None) => Ok(Duration::from_secs(1)),
        (Some("--interval-ms"), Some(value), None) => {
            let milliseconds = value.parse::<u64>()?;
            if milliseconds == 0 {
                return Err("--interval-ms must be greater than zero".into());
            }
            Ok(Duration::from_millis(milliseconds))
        }
        _ => Err("usage: sys-sweep-daemon [--interval-ms <positive integer>]".into()),
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let interval = sample_interval()?;
    let mut system = System::new_all();
    let stdout = io::stdout();
    let mut output = stdout.lock();

    loop {
        system.refresh_all();
        serde_json::to_writer(&mut output, &snapshot(&system)?)?;
        writeln!(output)?;
        output.flush()?;
        thread::sleep(interval);
    }
}

#[cfg(test)]
mod tests {
    use super::ProcessIdentity;

    #[test]
    fn process_identity_distinguishes_pid_reuse() {
        let original = ProcessIdentity {
            pid: 42,
            start_time_unix_secs: 1_700_000_000,
        };
        let reused_pid = ProcessIdentity {
            pid: 42,
            start_time_unix_secs: 1_700_000_001,
        };

        assert_ne!(original, reused_pid);
    }
}
