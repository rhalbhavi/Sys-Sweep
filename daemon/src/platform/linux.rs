use sysinfo::{Process, Signal};

pub(crate) fn classify_process_category(
    _executable_name: &str,
    _args: &[String],
) -> Option<&'static str> {
    None
}

pub(crate) fn describe_process_role(
    _executable_name: &str,
    _process_name: &str,
    _args: &[String],
) -> Option<String> {
    None
}

pub(crate) fn display_process_name(
    _executable_name: &str,
    _process_name: &str,
    _args: &[String],
) -> Option<String> {
    None
}

/// Request a graceful Linux termination; the server verifies the result.
pub(crate) fn request_termination(process: &Process) -> Option<bool> {
    process.kill_with(Signal::Term)
}
