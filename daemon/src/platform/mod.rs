//! Operating-system specific process behavior.
//!
//! Process sampling and the dashboard API are shared. These modules contain
//! OS-specific process descriptions and action semantics.

#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod os;
#[cfg(target_os = "windows")]
#[path = "windows.rs"]
mod os;
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
#[path = "unsupported.rs"]
mod os;

use sysinfo::Process;

pub(crate) fn classify_process_category(
    executable_name: &str,
    args: &[String],
) -> Option<&'static str> {
    os::classify_process_category(executable_name, args)
}

pub(crate) fn describe_process_role(
    executable_name: &str,
    process_name: &str,
    args: &[String],
) -> Option<String> {
    os::describe_process_role(executable_name, process_name, args)
}

pub(crate) fn display_process_name(
    executable_name: &str,
    process_name: &str,
    args: &[String],
) -> Option<String> {
    os::display_process_name(executable_name, process_name, args)
}

pub(crate) fn request_termination(process: &Process) -> Option<bool> {
    os::request_termination(process)
}
