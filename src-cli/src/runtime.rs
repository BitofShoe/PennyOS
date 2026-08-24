use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeManifest {
    pub schema: String,
    pub protocol_version: String,
    pub product_version: String,
    pub boot_id: String,
    pub pid: u32,
    pub host: String,
    pub port: u16,
    pub endpoint: String,
}

#[derive(Debug, Clone)]
pub struct InstalledRuntime {
    pub node: PathBuf,
    pub root: PathBuf,
    pub host_script: PathBuf,
}

pub fn discover_from(executable: &Path) -> Result<InstalledRuntime, String> {
    if let (Some(node), Some(root)) = (env::var_os("PENNY_CLI_NODE"), env::var_os("PENNY_CLI_RUNTIME_ROOT")) {
        let root = PathBuf::from(root);
        return Ok(InstalledRuntime { node: PathBuf::from(node), host_script: root.join("scripts").join("penny-runtime-host.js"), root });
    }
    let bin = executable.parent().ok_or_else(|| "penny executable has no parent directory".to_string())?;
    let node = bin.join(if cfg!(windows) { "penny-node.exe" } else { "penny-node" });
    let root = bin.join("penny-runtime");
    let host_script = root.join("scripts").join("penny-runtime-host.js");
    if !node.is_file() { return Err(format!("bundled Penny runtime executable is missing: {}", node.display())); }
    if !host_script.is_file() { return Err(format!("bundled Penny runtime host is missing: {}", host_script.display())); }
    Ok(InstalledRuntime { node, root, host_script })
}

pub fn invoke_host(runtime: &InstalledRuntime, action: &str, force: bool) -> Result<Value, String> {
    invoke_host_with_args(runtime, action, force, &[])
}

pub fn invoke_host_with_args(runtime: &InstalledRuntime, action: &str, force: bool, extra: &[String]) -> Result<Value, String> {
    let mut command = Command::new(&runtime.node);
    command.arg(&runtime.host_script).arg(action).arg("--json").current_dir(&runtime.root);
    if force { command.arg("--force"); }
    command.args(extra);
    let output = command.output().map_err(|error| format!("could not run Penny runtime host: {error}"))?;
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text.lines().filter(|line| !line.trim().is_empty()).last().ok_or_else(|| "Penny runtime host returned no result".to_string())?;
    let value: Value = serde_json::from_str(line).map_err(|error| format!("Penny runtime host returned invalid JSON: {error}"))?;
    if !output.status.success() || value.get("ok") == Some(&Value::Bool(false)) {
        return Err(value.pointer("/error/message").and_then(Value::as_str).unwrap_or("Penny runtime host failed").to_string());
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn installed_discovery_is_relative_to_penny_binary() {
        let value = discover_from(Path::new(if cfg!(windows) { "C:/Apps/PennyOS/penny.exe" } else { "/opt/pennyos/penny" })).unwrap_err();
        assert!(value.contains("penny-node"));
    }
}
