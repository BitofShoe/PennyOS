use serde_json::{json, Value};
use std::env;
use std::path::{Path, PathBuf};

fn normalized(value: &str) -> String {
    value.trim().trim_matches('"').replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase()
}

pub fn update_value(current: &str, install_dir: &Path, enable: bool) -> (String, bool) {
    let target = install_dir.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_string();
    let target_normalized = normalized(&target);
    let mut entries = Vec::new();
    let mut found = false;
    for entry in current.split(';').map(str::trim).filter(|value| !value.is_empty()) {
        if normalized(entry) == target_normalized {
            if enable && !found { entries.push(target.clone()); }
            found = true;
        } else { entries.push(entry.to_string()); }
    }
    if enable && !found { entries.push(target); }
    let updated = entries.join(";");
    (updated.clone(), updated != current.trim_matches(';'))
}

#[cfg(windows)]
fn wide(value: &str) -> Vec<u16> { value.encode_utf16().chain(std::iter::once(0)).collect() }

#[cfg(windows)]
fn read_user_path() -> Result<(String, u32), String> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_EXPAND_SZ};
    let mut key: HKEY = std::ptr::null_mut();
    let subkey = wide("Environment");
    let open = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_QUERY_VALUE | KEY_SET_VALUE, &mut key) };
    if open != ERROR_SUCCESS { return Err(format!("could not open current-user Environment registry key: {open}")); }
    let name = wide("Path");
    let mut value_type = REG_EXPAND_SZ;
    let mut bytes = 0u32;
    let query = unsafe { RegQueryValueExW(key, name.as_ptr(), std::ptr::null_mut(), &mut value_type, std::ptr::null_mut(), &mut bytes) };
    if query != ERROR_SUCCESS {
        unsafe { RegCloseKey(key); }
        return Ok((String::new(), REG_EXPAND_SZ));
    }
    let mut buffer = vec![0u16; (bytes as usize / 2).max(1)];
    let query = unsafe { RegQueryValueExW(key, name.as_ptr(), std::ptr::null_mut(), &mut value_type, buffer.as_mut_ptr().cast(), &mut bytes) };
    unsafe { RegCloseKey(key); }
    if query != ERROR_SUCCESS { return Err(format!("could not read current-user PATH: {query}")); }
    let length = buffer.iter().position(|value| *value == 0).unwrap_or(buffer.len());
    Ok((String::from_utf16_lossy(&buffer[..length]), value_type))
}

#[cfg(windows)]
fn write_user_path(value: &str, value_type: u32) -> Result<(), String> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ};
    use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE};
    let mut key: HKEY = std::ptr::null_mut();
    let subkey = wide("Environment");
    let open = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_SET_VALUE, &mut key) };
    if open != ERROR_SUCCESS { return Err(format!("could not open current-user Environment registry key: {open}")); }
    let name = wide("Path");
    let encoded = wide(value);
    let kind = if value_type == REG_SZ { REG_SZ } else { REG_EXPAND_SZ };
    let write = unsafe { RegSetValueExW(key, name.as_ptr(), 0, kind, encoded.as_ptr().cast(), (encoded.len() * 2) as u32) };
    unsafe { RegCloseKey(key); }
    if write != ERROR_SUCCESS { return Err(format!("could not update current-user PATH: {write}")); }
    let environment = wide("Environment");
    let mut result = 0usize;
    unsafe { SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, environment.as_ptr() as isize, SMTO_ABORTIFHUNG, 5_000, &mut result); }
    Ok(())
}

pub fn apply(action: &str) -> Result<Value, String> {
    let executable = env::current_exe().map_err(|error| error.to_string())?;
    let install_dir = executable.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    #[cfg(windows)]
    {
        let (current, value_type) = read_user_path()?;
        let registered = current.split(';').any(|entry| normalized(entry) == normalized(&install_dir.to_string_lossy()));
        if action == "status" { return Ok(json!({"schema":"penny.cli-path.v1","ok":true,"action":action,"registered":registered,"changed":false,"installDir":install_dir,"scope":"current-user"})); }
        let enable = match action { "enable" => true, "disable" => false, _ => return Err("path action must be status, enable, or disable".into()) };
        let (updated, changed) = update_value(&current, &install_dir, enable);
        if changed { write_user_path(&updated, value_type)?; }
        return Ok(json!({"schema":"penny.cli-path.v1","ok":true,"action":action,"registered":enable,"changed":changed,"installDir":install_dir,"scope":"current-user"}));
    }
    #[cfg(not(windows))]
    { let _ = action; Err("automatic PATH registration is currently supported on Windows only".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_path_updates_preserve_unrelated_entries_and_remove_duplicates() {
        let target = Path::new("C:/Program Files/PennyOS");
        let (enabled, changed) = update_value(r"C:\Windows;C:\Program Files\PennyOS\;C:\Tools;C:\PROGRAM FILES\PENNYOS", target, true);
        assert!(changed);
        assert_eq!(enabled, r"C:\Windows;C:\Program Files\PennyOS;C:\Tools");
        let (disabled, changed) = update_value(&enabled, target, false);
        assert!(changed);
        assert_eq!(disabled, r"C:\Windows;C:\Tools");
    }
}
