use sysinfo::Process;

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

pub(crate) fn request_termination(_process: &Process) -> Option<bool> {
    None
}
