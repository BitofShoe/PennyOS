use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_TEXT_BYTES: u64 = 220 * 1024;
const MAX_IMAGE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_IMAGES: usize = 4;
const MAX_ATTACHMENTS: usize = 5;

const TEXT_EXTENSIONS: &[&str] = &[
    "txt", "md", "json", "js", "mjs", "cjs", "ts", "tsx", "jsx", "css", "html", "svg", "yml", "yaml", "log", "ps1", "sh", "example",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind { Text, Image }

#[derive(Debug, Clone)]
pub struct Attachment {
    pub path: PathBuf,
    pub name: String,
    pub mime: String,
    pub bytes: u64,
    pub kind: Kind,
    data: String,
}

fn extension(path: &Path) -> String {
    path.extension().and_then(|value| value.to_str()).unwrap_or("").to_ascii_lowercase()
}

fn image_mime(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "avif" => Some("image/avif"),
        _ => None,
    }
}

impl Attachment {
    pub fn load(value: &str) -> Result<Self, String> {
        let requested = PathBuf::from(value.trim().trim_matches('"'));
        if value.trim().is_empty() { return Err("attach requires a file path".into()); }
        let path = requested.canonicalize().map_err(|error| format!("could not open attachment {}: {error}", requested.display()))?;
        if !path.is_file() { return Err(format!("attachment is not a file: {}", path.display())); }
        let name = path.file_name().and_then(|value| value.to_str()).unwrap_or("attachment").to_string();
        let ext = extension(&path);
        let bytes = fs::metadata(&path).map_err(|error| error.to_string())?.len();
        if let Some(mime) = image_mime(&ext) {
            if bytes == 0 { return Err("image attachment is empty".into()); }
            if bytes > MAX_IMAGE_BYTES { return Err(format!("image attachment is {bytes} bytes; the per-image limit is {MAX_IMAGE_BYTES} bytes")); }
            let raw = fs::read(&path).map_err(|error| format!("could not read attachment: {error}"))?;
            return Ok(Self { path, name, mime: mime.into(), bytes, kind: Kind::Image, data: format!("data:{mime};base64,{}", STANDARD.encode(raw)) });
        }
        if !TEXT_EXTENSIONS.contains(&ext.as_str()) { return Err("attachment must be a supported text/code file or PNG, JPEG, WEBP, GIF, or AVIF image".into()); }
        if bytes == 0 { return Err("text attachment is empty".into()); }
        if bytes > MAX_TEXT_BYTES { return Err(format!("text attachment is {bytes} bytes; the limit is {MAX_TEXT_BYTES} bytes")); }
        let data = fs::read_to_string(&path).map_err(|_| "text attachment is not valid UTF-8 or looks binary".to_string())?.replace("\r\n", "\n");
        if data.contains('\0') || data.trim().is_empty() { return Err("text attachment is empty or looks binary".into()); }
        Ok(Self { path, name, mime: "text/plain".into(), bytes, kind: Kind::Text, data })
    }

    pub fn rows(&self) -> Vec<String> {
        vec![
            format!("Name: {}", self.name),
            format!("Kind: {} ({})", if self.kind == Kind::Image { "image" } else { "text/code" }, self.mime),
            format!("Size: {} bytes", self.bytes),
            format!("Source: {}", self.path.display()),
            "Retention: current turn only; raw bytes are not stored in the visible transcript".into(),
        ]
    }
}

pub fn apply_to_payload(attachments: &[Attachment], payload: &mut Value) -> Result<(), String> {
    if attachments.len() > MAX_ATTACHMENTS { return Err(format!("keep attachments to {MAX_ATTACHMENTS} files or fewer")); }
    let images = attachments.iter().filter(|value| value.kind == Kind::Image).collect::<Vec<_>>();
    let text = attachments.iter().filter(|value| value.kind == Kind::Text).collect::<Vec<_>>();
    if images.len() > MAX_IMAGES { return Err(format!("keep image attachments to {MAX_IMAGES} or fewer")); }
    if text.len() > 1 { return Err("attach one text/code file per turn".into()); }
    if !images.is_empty() { payload["images"] = Value::Array(images.iter().map(|value| Value::String(value.data.clone())).collect()); }
    if let Some(file) = text.first() {
        payload["file"] = serde_json::json!({"name":file.name,"type":file.mime,"text":file.data});
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_path(ext: &str) -> PathBuf {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        std::env::temp_dir().join(format!("penny-cli-attachment-{nonce}.{ext}"))
    }

    #[test]
    fn text_attachment_is_bounded_and_current_turn_only() {
        let path = temp_path("md");
        fs::write(&path, "hello\r\nPenny").unwrap();
        let attachment = Attachment::load(path.to_str().unwrap()).unwrap();
        let mut payload = serde_json::json!({});
        apply_to_payload(&[attachment.clone()], &mut payload).unwrap();
        assert_eq!(attachment.kind, Kind::Text);
        assert_eq!(payload["file"]["text"], "hello\nPenny");
        assert!(attachment.rows().iter().any(|row| row.contains("current turn only")));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn unsupported_and_binary_files_fail_before_a_turn() {
        let path = temp_path("bin");
        fs::write(&path, [0, 1, 2]).unwrap();
        assert!(Attachment::load(path.to_str().unwrap()).unwrap_err().contains("supported"));
        fs::remove_file(path).unwrap();
    }
}
