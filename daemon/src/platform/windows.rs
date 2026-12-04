use sysinfo::Process;

pub(crate) fn classify_process_category(
    executable_name: &str,
    _args: &[String],
) -> Option<&'static str> {
    match executable_name {
        "antimalware service executable"
        | "lsaiso"
        | "lsass"
        | "mssense"
        | "msmpeng"
        | "securityhealthservice"
        | "securityhealthsystray"
        | "smartscreen" => Some("Security"),
        "audiodg"
        | "conhost"
        | "csrss"
        | "dwm"
        | "fontdrvhost"
        | "registry"
        | "runtimebroker"
        | "searchindexer"
        | "services"
        | "sihost"
        | "smss"
        | "spoolsv"
        | "svchost"
        | "system"
        | "system idle process"
        | "taskhostw"
        | "wininit"
        | "winlogon"
        | "wmi prvse"
        | "wmiprvse"
        | "explorer" => Some("System"),
        _ => None,
    }
}

pub(crate) fn describe_process_role(
    executable_name: &str,
    process_name: &str,
    _args: &[String],
) -> Option<String> {
    let name = if executable_name.is_empty() {
        process_name
    } else {
        executable_name
    };
    let description = match name {
        "antimalware service executable" | "msmpeng" => {
            "Microsoft Defender Antivirus service scans files and monitors the system for malware."
        }
        "lsaiso" => {
            "Local Security Authority isolation process protects sensitive Windows security credentials."
        }
        "lsass" => {
            "Local Security Authority process handles Windows sign-in, security policy, and authentication."
        }
        "mssense" => {
            "Microsoft Defender for Endpoint service provides security monitoring and threat detection."
        }
        "securityhealthservice" | "securityhealthsystray" => {
            "Windows Security health component reports antivirus, firewall, and device protection status."
        }
        "smartscreen" => {
            "Microsoft Defender SmartScreen checks apps and files for reputation-based security risks."
        }
        "system" => {
            "Windows System process hosts kernel work and system threads; it is not a regular user application."
        }
        "system idle process" => {
            "Windows uses this entry to report CPU time when a processor core has no work to run."
        }
        "registry" => {
            "Windows Registry process represents memory used to hold system registry data."
        }
        "smss" => {
            "Session Manager starts and coordinates Windows sessions and essential startup processes."
        }
        "csrss" => {
            "Client/Server Runtime Subsystem supports core Windows processes such as console handling and thread startup."
        }
        "wininit" => {
            "Windows Initialization starts essential background services during system startup."
        }
        "services" => {
            "Service Control Manager starts, stops, and coordinates Windows background services."
        }
        "svchost" => {
            "Service Host runs one or more Windows services. The command line can identify the hosted service group."
        }
        "winlogon" => {
            "Windows Logon manages sign-in and secure desktop interactions."
        }
        "dwm" => {
            "Desktop Window Manager composes application windows and desktop visual effects."
        }
        "explorer" => {
            "Windows Explorer provides the desktop shell, taskbar, Start menu, and file manager."
        }
        "fontdrvhost" => {
            "Windows font driver host isolates font processing used to display text."
        }
        "audiodg" => {
            "Windows Audio Device Graph isolates audio processing and effects for playback devices."
        }
        "conhost" => {
            "Console Window Host supports command-line applications and their console sessions."
        }
        "runtimebroker" => {
            "Runtime Broker helps manage permissions for Windows applications."
        }
        "searchindexer" => {
            "Windows Search Indexer catalogs files and other content to make searches faster."
        }
        "spoolsv" => {
            "Print Spooler queues and manages print jobs for local and network printers."
        }
        "sihost" => {
            "Shell Infrastructure Host supports parts of the Windows desktop shell and user interface."
        }
        "taskhostw" => {
            "Task Host runs Windows tasks and components that use background DLL-based services."
        }
        "wmiprvse" | "wmi prvse" => {
            "WMI Provider Host runs providers that expose Windows system information to management tools."
        }
        _ => return None,
    };
    Some(description.to_owned())
}

pub(crate) fn display_process_name(
    executable_name: &str,
    process_name: &str,
    _args: &[String],
) -> Option<String> {
    let name = if executable_name.is_empty() {
        process_name
    } else {
        executable_name
    };
    let label = match name {
        "antimalware service executable" | "msmpeng" => "MsMpEng (Defender Antivirus)",
        "lsaiso" => "LSAIso (security isolation)",
        "lsass" => "LSASS (security authority)",
        "mssense" => "MsSense (Defender for Endpoint)",
        "securityhealthservice" => "SecurityHealthService (Windows Security)",
        "securityhealthsystray" => "SecurityHealthSystray (Windows Security)",
        "smartscreen" => "smartscreen (Defender SmartScreen)",
        "system" => "System (Windows kernel process)",
        "system idle process" => "System Idle Process (CPU idle time)",
        "registry" => "Registry (Windows system data)",
        "smss" => "smss (Session Manager)",
        "csrss" => "csrss (Windows subsystem)",
        "wininit" => "wininit (Windows initialization)",
        "services" => "services (Service Control Manager)",
        "svchost" => "svchost (Windows service host)",
        "winlogon" => "winlogon (Windows sign-in)",
        "dwm" => "dwm (Desktop Window Manager)",
        "explorer" => "explorer (Windows desktop shell)",
        "fontdrvhost" => "fontdrvhost (font processing)",
        "audiodg" => "audiodg (Windows audio)",
        "conhost" => "conhost (console support)",
        "runtimebroker" => "RuntimeBroker (app permissions)",
        "searchindexer" => "SearchIndexer (Windows Search)",
        "spoolsv" => "spoolsv (Print Spooler)",
        "sihost" => "sihost (shell infrastructure)",
        "taskhostw" => "taskhostw (Windows task host)",
        "wmiprvse" | "wmi prvse" => "WmiPrvSE (WMI Provider Host)",
        _ => return None,
    };
    Some(label.to_owned())
}

/// Windows process termination is forceful; the server confirms whether the
/// process actually exits and reports permission failures from sysinfo.
pub(crate) fn request_termination(process: &Process) -> Option<bool> {
    Some(process.kill())
}
