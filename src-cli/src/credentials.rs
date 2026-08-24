use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, Deserialize)]
struct StoredCredential {
    schema: String,
    protection: String,
    ciphertext_hex: String,
}

pub fn default_path() -> PathBuf {
    if let Some(value) = env::var_os("PENNY_CLI_CREDENTIAL_FILE") { return PathBuf::from(value); }
    if cfg!(windows) {
        return PathBuf::from(env::var_os("APPDATA").unwrap_or_else(|| ".".into()))
            .join("com.bitofshoe.pennyos").join("penny-cli-credential.json");
    }
    PathBuf::from(env::var_os("XDG_CONFIG_HOME").unwrap_or_else(|| ".".into()))
        .join("pennyos").join("cli-credential.json")
}

fn hex_encode(bytes: &[u8]) -> String { bytes.iter().map(|byte| format!("{byte:02x}")).collect() }
fn hex_decode(value: &str) -> Result<Vec<u8>, String> {
    if value.len() % 2 != 0 { return Err("credential ciphertext has invalid length".into()); }
    (0..value.len()).step_by(2).map(|index| u8::from_str_radix(&value[index..index + 2], 16).map_err(|_| "credential ciphertext is invalid".to_string())).collect()
}

#[cfg(windows)]
fn protect(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN};
    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    let ok = unsafe { CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output) };
    if ok == 0 { return Err(format!("Windows DPAPI protection failed: {}", std::io::Error::last_os_error())); }
    let protected = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe { LocalFree(output.pbData.cast()); }
    Ok(protected)
}

#[cfg(windows)]
fn unprotect(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN};
    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    let ok = unsafe { CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output) };
    if ok == 0 { return Err(format!("Windows DPAPI unprotect failed: {}", std::io::Error::last_os_error())); }
    let plaintext = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe { LocalFree(output.pbData.cast()); }
    Ok(plaintext)
}

#[cfg(not(windows))]
fn protect(bytes: &[u8]) -> Result<Vec<u8>, String> { Ok(bytes.to_vec()) }
#[cfg(not(windows))]
fn unprotect(bytes: &[u8]) -> Result<Vec<u8>, String> { Ok(bytes.to_vec()) }

pub fn save(path: &Path, token: &str) -> Result<(), String> {
    let encrypted = protect(token.as_bytes())?;
    let stored = StoredCredential {
        schema: "penny.cli-credential.v1".into(),
        protection: if cfg!(windows) { "windows-dpapi-current-user".into() } else { "user-file-permissions".into() },
        ciphertext_hex: hex_encode(&encrypted),
    };
    if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
    let temporary = path.with_extension(format!("tmp-{}", std::process::id()));
    fs::write(&temporary, serde_json::to_vec_pretty(&stored).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
    fs::rename(&temporary, path).map_err(|error| error.to_string())?;
    Ok(())
}

pub fn load(path: &Path) -> Result<Option<String>, String> {
    let bytes = match fs::read(path) { Ok(value) => value, Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None), Err(error) => return Err(error.to_string()) };
    let stored: StoredCredential = serde_json::from_slice(&bytes).map_err(|_| "Penny CLI credential file is invalid".to_string())?;
    if stored.schema != "penny.cli-credential.v1" { return Err("Penny CLI credential schema is incompatible".into()); }
    let plaintext = unprotect(&hex_decode(&stored.ciphertext_hex)?)?;
    String::from_utf8(plaintext).map(Some).map_err(|_| "Penny CLI credential is not UTF-8".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credential_round_trip_does_not_persist_plaintext() {
        let root = std::env::temp_dir().join(format!("penny-cli-credential-test-{}", std::process::id()));
        let path = root.join("credential.json");
        let _ = fs::remove_dir_all(&root);
        save(&path, "penny_client_super_secret").unwrap();
        assert_eq!(load(&path).unwrap().as_deref(), Some("penny_client_super_secret"));
        assert!(!fs::read_to_string(&path).unwrap().contains("super_secret"));
        fs::remove_dir_all(root).unwrap();
    }
}
