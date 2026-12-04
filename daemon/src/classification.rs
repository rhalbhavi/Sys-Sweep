use crate::{ProcessIdentity, SystemSnapshot};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};

const LEAK_WINDOW_SAMPLES: usize = 30;
const LEAK_WINDOW_MIN_SECS: u64 = 29;
const LEAK_MIN_ABSOLUTE_GROWTH_BYTES: u64 = 64 * 1024 * 1024;
const LEAK_MIN_RELATIVE_GROWTH_PERCENT: u64 = 20;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ProcessClassification {
    Zombie,
    Orphan,
    SuspectedLeak,
    Healthy,
}

#[derive(Default)]
struct ProcessHistory {
    memory_samples: VecDeque<(u64, u64)>,
    previous_parent_pid: Option<u32>,
    orphaned: bool,
    suspected_leak: bool,
}

#[derive(Default)]
pub(crate) struct ClassificationTracker {
    histories: HashMap<ProcessIdentity, ProcessHistory>,
    previous_process_ids: HashSet<u32>,
}

impl ClassificationTracker {
    pub(crate) fn classify(&mut self, snapshot: &mut SystemSnapshot) {
        let current_process_ids = snapshot
            .processes
            .iter()
            .map(|process| process.identity.pid)
            .collect::<HashSet<_>>();
        let previous_process_ids = &self.previous_process_ids;
        let histories = &mut self.histories;

        for process in &mut snapshot.processes {
            let history = histories.entry(process.identity.clone()).or_default();
            let previous_parent_exited = history
                .previous_parent_pid
                .filter(|parent_pid| {
                    *parent_pid != 1 && previous_process_ids.contains(parent_pid)
                })
                .map(|parent_pid| !current_process_ids.contains(&parent_pid))
                .unwrap_or(false);

            history.orphaned |= previous_parent_exited;
            history
                .memory_samples
                .push_back((snapshot.sampled_at_unix_secs, process.memory_bytes));
            while history.memory_samples.len() > LEAK_WINDOW_SAMPLES {
                history.memory_samples.pop_front();
            }
            history.suspected_leak |= has_sustained_memory_growth(&history.memory_samples);

            let (classification, reason) = if process.os_status.eq_ignore_ascii_case("zombie") {
                (
                    ProcessClassification::Zombie,
                    Some("The operating system reports this process as a zombie.".to_owned()),
                )
            } else if history.orphaned {
                (
                    ProcessClassification::Orphan,
                    Some("A previously observed parent process exited while this process remained.".to_owned()),
                )
            } else if history.suspected_leak {
                (
                    ProcessClassification::SuspectedLeak,
                    Some("Memory rose substantially for at least 30 seconds and met the sustained-growth rule. This is a signal to investigate, not proof of a leak.".to_owned()),
                )
            } else {
                (ProcessClassification::Healthy, Some("No configured anomaly was detected in the available process data.".to_owned()))
            };

            process.classification = classification;
            process.classification_reason = reason;
            history.previous_parent_pid = process.parent_pid;
        }

        let current_identities = snapshot
            .processes
            .iter()
            .map(|process| process.identity.clone())
            .collect::<HashSet<_>>();
        self.histories
            .retain(|identity, _| current_identities.contains(identity));
        self.previous_process_ids = current_process_ids;
    }
}

fn has_sustained_memory_growth(samples: &VecDeque<(u64, u64)>) -> bool {
    if samples.len() < LEAK_WINDOW_SAMPLES {
        return false;
    }

    let Some((first_sampled_at, first_memory)) = samples.front() else {
        return false;
    };
    let Some((last_sampled_at, last_memory)) = samples.back() else {
        return false;
    };

    if last_sampled_at.saturating_sub(*first_sampled_at) < LEAK_WINDOW_MIN_SECS {
        return false;
    }

    let intervals = samples.len() - 1;
    let increasing_intervals = samples
        .iter()
        .zip(samples.iter().skip(1))
        .filter(|(previous, next)| next.1 > previous.1)
        .count();
    if increasing_intervals * 5 < intervals * 4 {
        return false;
    }

    let required_growth = LEAK_MIN_ABSOLUTE_GROWTH_BYTES
        .max(first_memory.saturating_mul(LEAK_MIN_RELATIVE_GROWTH_PERCENT) / 100);
    last_memory.saturating_sub(*first_memory) >= required_growth
}

#[cfg(test)]
mod tests {
    use super::{ClassificationTracker, ProcessClassification};
    use crate::{ProcessIdentity, ProcessSnapshot, SystemSnapshot};

    fn process(
        pid: u32,
        parent_pid: Option<u32>,
        memory_bytes: u64,
        os_status: &str,
    ) -> ProcessSnapshot {
        ProcessSnapshot {
            identity: ProcessIdentity {
                pid,
                start_time_unix_secs: 1_700_000_000 + u64::from(pid),
            },
            is_isolated: false,
            safety_note: "Confirm the process identity and save relevant work before requesting termination.".to_owned(),
            name: format!("process-{pid}"),
            display_name: format!("process-{pid}"),
            executable_name: format!("process-{pid}"),
            role_description: "Role unknown from available process metadata.".to_owned(),
            category: "App/Worker".to_owned(),
            parent_pid,
            cpu_percent: 0.0,
            memory_bytes,
            os_status: os_status.to_owned(),
            classification: ProcessClassification::Healthy,
            classification_reason: None,
        }
    }

    fn sample(sampled_at_unix_secs: u64, processes: Vec<ProcessSnapshot>) -> SystemSnapshot {
        SystemSnapshot {
            sampled_at_unix_secs,
            host_os: "linux",
            uptime_secs: 100,
            kernel_task_count: 0,
            cpu_percent: 0.0,
            total_memory_bytes: 1024,
            used_memory_bytes: 512,
            processes,
        }
    }

    #[test]
    fn only_marks_zombie_when_the_os_reports_zombie() {
        let mut tracker = ClassificationTracker::default();
        let mut snapshot = sample(10, vec![process(20, Some(1), 1024, "Zombie")]);

        tracker.classify(&mut snapshot);

        assert_eq!(
            snapshot.processes[0].classification,
            ProcessClassification::Zombie
        );
    }

    #[test]
    fn marks_orphan_only_after_an_observed_parent_exits() {
        let mut tracker = ClassificationTracker::default();
        let parent = process(10, Some(1), 1024, "Run");
        let child = process(20, Some(10), 1024, "Run");
        let mut first_sample = sample(10, vec![parent, child]);
        tracker.classify(&mut first_sample);

        let child_after_reparenting = process(20, Some(1), 1024, "Run");
        let mut second_sample = sample(11, vec![child_after_reparenting]);
        tracker.classify(&mut second_sample);

        assert_eq!(
            second_sample.processes[0].classification,
            ProcessClassification::Orphan
        );
    }

    #[test]
    fn does_not_infer_orphan_from_an_unobserved_parent() {
        let mut tracker = ClassificationTracker::default();
        let mut first_sample = sample(10, vec![process(20, Some(99), 1024, "Run")]);
        tracker.classify(&mut first_sample);

        let mut second_sample = sample(11, vec![process(20, Some(99), 1024, "Run")]);
        tracker.classify(&mut second_sample);

        assert_eq!(
            second_sample.processes[0].classification,
            ProcessClassification::Healthy
        );
    }

    #[test]
    fn leak_requires_sustained_growth_over_thirty_seconds() {
        let mut tracker = ClassificationTracker::default();
        let start_memory = 100 * 1024 * 1024;

        for offset in 0..30 {
            let mut snapshot = sample(
                10 + offset,
                vec![process(
                    20,
                    Some(1),
                    start_memory + offset * 3 * 1024 * 1024,
                    "Run",
                )],
            );
            tracker.classify(&mut snapshot);

            if offset < 29 {
                assert_eq!(snapshot.processes[0].classification, ProcessClassification::Healthy);
            }

            if offset == 29 {
                assert_eq!(snapshot.processes[0].classification, ProcessClassification::SuspectedLeak);
            }
        }
    }

    #[test]
    fn a_single_memory_spike_does_not_count_as_sustained_growth() {
        let mut tracker = ClassificationTracker::default();
        let start_memory = 100 * 1024 * 1024;
        let mut final_snapshot = None;
        for offset in 0..30 {
            let memory = if offset == 1 {
                start_memory + 80 * 1024 * 1024
            } else {
                start_memory
            };
            let mut snapshot = sample(
                10 + offset as u64,
                vec![process(20, Some(1), memory, "Run")],
            );
            tracker.classify(&mut snapshot);
            final_snapshot = Some(snapshot);
        }

        assert_eq!(
            final_snapshot.unwrap().processes[0].classification,
            ProcessClassification::Healthy
        );
    }

    #[test]
    fn growth_must_span_thirty_seconds_and_meet_the_minimum_threshold() {
        let start_memory = 100 * 1024 * 1024;
        let mut tracker = ClassificationTracker::default();
        let mut final_snapshot = None;

        for offset in 0..30 {
            let mut snapshot = sample(
                10 + (offset as u64 / 2),
                vec![process(
                    20,
                    Some(1),
                    start_memory + offset as u64 * 3 * 1024 * 1024,
                    "Run",
                )],
            );
            tracker.classify(&mut snapshot);
            final_snapshot = Some(snapshot);
        }

        assert_eq!(
            final_snapshot.unwrap().processes[0].classification,
            ProcessClassification::Healthy
        );

        let mut tracker = ClassificationTracker::default();
        let mut final_snapshot = None;

        for offset in 0..30 {
            let mut snapshot = sample(
                10 + offset,
                vec![process(
                    20,
                    Some(1),
                    start_memory + offset * 1024 * 1024,
                    "Run",
                )],
            );
            tracker.classify(&mut snapshot);
            final_snapshot = Some(snapshot);
        }

        assert_eq!(
            final_snapshot.unwrap().processes[0].classification,
            ProcessClassification::Healthy
        );
    }

    #[test]
    fn suspected_leak_remains_visible_after_growth_stops() {
        let mut tracker = ClassificationTracker::default();
        let start_memory = 100 * 1024 * 1024;

        for offset in 0..30 {
            let mut snapshot = sample(
                10 + offset,
                vec![process(20, Some(1), start_memory + offset * 3 * 1024 * 1024, "Run")],
            );
            tracker.classify(&mut snapshot);
        }

        let mut settled_snapshot = sample(40, vec![process(20, Some(1), start_memory, "Run")]);
        tracker.classify(&mut settled_snapshot);

        assert_eq!(settled_snapshot.processes[0].classification, ProcessClassification::SuspectedLeak);
    }
}
