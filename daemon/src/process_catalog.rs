//! Locally shipped, reviewed process descriptions and safety guidance.
//!
//! Keep this catalogue independent of runtime telemetry. Every entry records
//! its upstream or vendor documentation source so descriptions can be audited.

use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Debug, Deserialize)]
pub(crate) struct ProcessKnowledge {
    aliases: Vec<String>,
    #[serde(default)]
    platforms: Vec<String>,
    pub(crate) category: String,
    pub(crate) display_name: String,
    pub(crate) description: String,
    pub(crate) safety_note: String,
    #[allow(dead_code)]
    source: String,
}

#[derive(Deserialize)]
struct CatalogFile {
    schema_version: u32,
    entries: Vec<ProcessKnowledge>,
}

fn entries() -> &'static [ProcessKnowledge] {
    static CATALOG: OnceLock<Vec<ProcessKnowledge>> = OnceLock::new();
    CATALOG
        .get_or_init(|| {
            let mut catalog: CatalogFile = serde_json::from_str(include_str!("../process-knowledge.json"))
                .expect("bundled process knowledge catalogue must be valid JSON");
            assert_eq!(catalog.schema_version, 1, "unsupported process catalogue version");
            for entry in &mut catalog.entries {
                for alias in &mut entry.aliases {
                    *alias = normalize_name(alias);
                }
                for platform in &mut entry.platforms {
                    *platform = platform.to_ascii_lowercase();
                }
            }
            catalog.entries
        })
        .as_slice()
}

fn normalize_name(value: &str) -> String {
    let name = value
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(value)
        .trim()
        .to_ascii_lowercase();
    name.strip_suffix(".exe").unwrap_or(&name).to_owned()
}

pub(crate) fn lookup(
    executable_name: &str,
    process_name: &str,
    platform: &str,
) -> Option<&'static ProcessKnowledge> {
    let executable_name = normalize_name(executable_name);
    let process_name = normalize_name(process_name);
    entries().iter().find(|entry| {
        (entry.platforms.is_empty()
            || entry
                .platforms
                .iter()
                .any(|supported_platform| supported_platform == platform))
            && entry
                .aliases
                .iter()
                .any(|alias| alias == &executable_name || alias == &process_name)
    })
}

pub(crate) fn default_safety_note(category: &str) -> &'static str {
    match category {
        "Security" => "Avoid stopping or isolating security software. Check its service status and official troubleshooting guidance first.",
        "System" => "Avoid terminating operating-system or desktop services; doing so may affect sign-in, the desktop, or dependent services.",
        "Database" => "Stopping a database can interrupt connected applications and ongoing work. Check its service and shutdown procedure first.",
        "Container" => "Stopping a container service can interrupt containers and their workloads. Check which applications depend on it.",
        "Net/Web" => "Stopping a network or web service can interrupt connectivity, remote access, or hosted applications.",
        _ => "Confirm the process identity and save relevant work before requesting termination.",
    }
}
