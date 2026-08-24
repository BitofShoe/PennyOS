use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

#[derive(Debug)]
pub struct Response {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: Vec<u8>,
}

fn endpoint_parts(endpoint: &str) -> Result<(String, u16), String> {
    let authority = endpoint.strip_prefix("http://").ok_or_else(|| "Penny endpoint must use loopback HTTP".to_string())?;
    let authority = authority.split('/').next().unwrap_or(authority);
    let (host, port) = authority.rsplit_once(':').ok_or_else(|| "Penny endpoint is missing a port".to_string())?;
    if host != "127.0.0.1" && host != "localhost" { return Err("Penny endpoint must be loopback".into()); }
    Ok((host.to_string(), port.parse().map_err(|_| "Penny endpoint port is invalid".to_string())?))
}

fn decode_chunked(mut bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let line_end = bytes.windows(2).position(|pair| pair == b"\r\n").ok_or_else(|| "invalid chunked response".to_string())?;
        let size_text = std::str::from_utf8(&bytes[..line_end]).map_err(|_| "invalid chunk size".to_string())?.split(';').next().unwrap_or("");
        let size = usize::from_str_radix(size_text.trim(), 16).map_err(|_| "invalid chunk size".to_string())?;
        bytes = &bytes[line_end + 2..];
        if size == 0 { break; }
        if bytes.len() < size + 2 { return Err("truncated chunked response".into()); }
        out.extend_from_slice(&bytes[..size]);
        bytes = &bytes[size + 2..];
    }
    Ok(out)
}

pub fn request(endpoint: &str, method: &str, path: &str, token: Option<&str>, body: Option<&Value>, timeout_ms: u64) -> Result<Response, String> {
    let (host, port) = endpoint_parts(endpoint)?;
    let address = (host.as_str(), port).to_socket_addrs().map_err(|error| error.to_string())?.next().ok_or_else(|| "could not resolve Penny loopback endpoint".to_string())?;
    let timeout = Duration::from_millis(timeout_ms.max(100));
    let mut stream = TcpStream::connect_timeout(&address, timeout).map_err(|error| format!("Penny runtime connection failed: {error}"))?;
    stream.set_read_timeout(Some(timeout)).map_err(|error| error.to_string())?;
    stream.set_write_timeout(Some(timeout)).map_err(|error| error.to_string())?;
    let payload = body.map(|value| serde_json::to_vec(value).unwrap()).unwrap_or_default();
    let mut headers = format!("{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: application/json\r\nConnection: close\r\nX-Penny-Protocol-Version: penny.client.v1\r\n");
    if let Some(value) = token { headers.push_str(&format!("Authorization: Bearer {value}\r\n")); }
    if body.is_some() { headers.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n", payload.len())); }
    headers.push_str("\r\n");
    stream.write_all(headers.as_bytes()).and_then(|_| stream.write_all(&payload)).map_err(|error| error.to_string())?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(|error| error.to_string())?;
    let split = raw.windows(4).position(|value| value == b"\r\n\r\n").ok_or_else(|| "Penny returned an invalid HTTP response".to_string())?;
    let head = std::str::from_utf8(&raw[..split]).map_err(|_| "Penny returned invalid HTTP headers".to_string())?;
    let mut lines = head.lines();
    let status = lines.next().and_then(|line| line.split_whitespace().nth(1)).and_then(|value| value.parse().ok()).ok_or_else(|| "Penny returned an invalid HTTP status".to_string())?;
    let response_headers: BTreeMap<String, String> = lines.filter_map(|line| line.split_once(':')).map(|(key, value)| (key.trim().to_ascii_lowercase(), value.trim().to_string())).collect();
    let raw_body = &raw[split + 4..];
    let response_body = if response_headers.get("transfer-encoding").is_some_and(|value| value.eq_ignore_ascii_case("chunked")) { decode_chunked(raw_body)? } else { raw_body.to_vec() };
    Ok(Response { status, headers: response_headers, body: response_body })
}

pub fn json(response: &Response) -> Result<Value, String> { serde_json::from_slice(&response.body).map_err(|error| format!("Penny returned invalid JSON: {error}")) }

#[derive(Default)]
struct SseDecoder { buffer: String }
impl SseDecoder {
    fn push<F>(&mut self, bytes: &[u8], on_event: &mut F) -> Result<(), String> where F: FnMut(&str, Value) -> Result<(), String> {
        self.buffer.push_str(std::str::from_utf8(bytes).map_err(|_| "Penny stream was not UTF-8".to_string())?);
        self.buffer = self.buffer.replace("\r\n", "\n");
        while let Some(index) = self.buffer.find("\n\n") {
            let block = self.buffer[..index].replace("\r", "");
            self.buffer.drain(..index + 2);
            let mut event = "message";
            let mut data = Vec::new();
            for line in block.lines() {
                if let Some(value) = line.strip_prefix("event:") { event = value.trim(); }
                else if let Some(value) = line.strip_prefix("data:") { data.push(value.trim()); }
            }
            if data.is_empty() { continue; }
            let value: Value = serde_json::from_str(&data.join("\n")).map_err(|error| format!("Penny stream event was invalid JSON: {error}"))?;
            on_event(event, value)?;
        }
        Ok(())
    }
}

pub fn stream_json_events<F>(endpoint: &str, path: &str, token: &str, body: &Value, timeout_ms: u64, mut on_event: F) -> Result<u16, String>
where F: FnMut(&str, Value) -> Result<(), String> {
    let (host, port) = endpoint_parts(endpoint)?;
    let address = (host.as_str(), port).to_socket_addrs().map_err(|error| error.to_string())?.next().ok_or_else(|| "could not resolve Penny loopback endpoint".to_string())?;
    let timeout = Duration::from_millis(timeout_ms.max(100));
    let mut stream = TcpStream::connect_timeout(&address, timeout).map_err(|error| format!("Penny runtime connection failed: {error}"))?;
    stream.set_read_timeout(Some(timeout)).map_err(|error| error.to_string())?;
    let payload = serde_json::to_vec(body).map_err(|error| error.to_string())?;
    let headers = format!("POST {path} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: text/event-stream\r\nConnection: close\r\nX-Penny-Protocol-Version: penny.client.v1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n", payload.len());
    stream.write_all(headers.as_bytes()).and_then(|_| stream.write_all(&payload)).map_err(|error| error.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    reader.read_line(&mut status_line).map_err(|error| error.to_string())?;
    let status = status_line.split_whitespace().nth(1).and_then(|value| value.parse().ok()).ok_or_else(|| "Penny returned an invalid stream status".to_string())?;
    let mut chunked = false;
    let mut content_type = String::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).map_err(|error| error.to_string())?;
        if line == "\r\n" || line == "\n" || line.is_empty() { break; }
        if line.to_ascii_lowercase().starts_with("transfer-encoding:") && line.to_ascii_lowercase().contains("chunked") { chunked = true; }
        if line.to_ascii_lowercase().starts_with("content-type:") { content_type = line.split_once(':').map(|(_, value)| value.trim().to_ascii_lowercase()).unwrap_or_default(); }
    }
    if !(200..300).contains(&status) || !content_type.starts_with("text/event-stream") {
        let mut body = Vec::new();
        if chunked {
            loop {
                let mut size_line = String::new();
                reader.read_line(&mut size_line).map_err(|error| error.to_string())?;
                let size = usize::from_str_radix(size_line.trim().split(';').next().unwrap_or(""), 16).map_err(|_| "invalid Penny response chunk".to_string())?;
                if size == 0 { break; }
                let start = body.len();
                body.resize(start + size, 0);
                reader.read_exact(&mut body[start..]).map_err(|error| error.to_string())?;
                let mut crlf = [0u8; 2];
                reader.read_exact(&mut crlf).map_err(|error| error.to_string())?;
            }
        } else {
            reader.read_to_end(&mut body).map_err(|error| error.to_string())?;
        }
        let value: Value = serde_json::from_slice(&body).map_err(|error| format!("Penny returned an unexpected stream response: {error}"))?;
        on_event("error", value)?;
        return Ok(status);
    }
    let mut decoder = SseDecoder::default();
    if chunked {
        loop {
            let mut size_line = String::new();
            reader.read_line(&mut size_line).map_err(|error| error.to_string())?;
            let size = usize::from_str_radix(size_line.trim().split(';').next().unwrap_or(""), 16).map_err(|_| "invalid Penny stream chunk".to_string())?;
            if size == 0 { break; }
            let mut chunk = vec![0u8; size];
            reader.read_exact(&mut chunk).map_err(|error| error.to_string())?;
            let mut crlf = [0u8; 2];
            reader.read_exact(&mut crlf).map_err(|error| error.to_string())?;
            decoder.push(&chunk, &mut on_event)?;
        }
    } else {
        let mut bytes = [0u8; 4096];
        loop {
            let count = reader.read(&mut bytes).map_err(|error| error.to_string())?;
            if count == 0 { break; }
            decoder.push(&bytes[..count], &mut on_event)?;
        }
    }
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;
    #[test]
    fn loopback_json_request_preserves_auth_and_decodes_chunked_body() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let worker = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0u8; 2048];
            let count = socket.read(&mut request).unwrap();
            let text = String::from_utf8_lossy(&request[..count]);
            assert!(text.contains("Authorization: Bearer secret"));
            socket.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n7\r\n{\"ok\":t\r\n4\r\nrue}\r\n0\r\n\r\n").unwrap();
        });
        let response = request(&format!("http://127.0.0.1:{port}"), "GET", "/api/penny/status", Some("secret"), None, 1000).unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(json(&response).unwrap()["ok"], true);
        worker.join().unwrap();
    }

    #[test]
    fn streamed_sse_events_survive_chunk_boundaries() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let worker = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            let mut content_length = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" || line.is_empty() { break; }
                if line.to_ascii_lowercase().starts_with("content-length:") {
                    content_length = line.split_once(':').unwrap().1.trim().parse().unwrap();
                }
            }
            let mut request_body = vec![0u8; content_length];
            reader.read_exact(&mut request_body).unwrap();
            let chunks = [b"event: message.delta\ndata: {\"content\":\"Hi\"}\n\n".as_slice(), b"event: done\ndata: {\"text\":\"Hi\"}\n\n".as_slice()];
            socket.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: text/event-stream\r\n\r\n").unwrap();
            for chunk in chunks { socket.write_all(format!("{:x}\r\n", chunk.len()).as_bytes()).unwrap(); socket.write_all(chunk).unwrap(); socket.write_all(b"\r\n").unwrap(); }
            socket.write_all(b"0\r\n\r\n").unwrap();
        });
        let mut events = Vec::new();
        let status = stream_json_events(&format!("http://127.0.0.1:{port}"), "/turn", "secret", &serde_json::json!({"stream":true}), 1000, |kind, value| { events.push((kind.to_string(), value)); Ok(()) }).unwrap();
        assert_eq!(status, 200);
        assert_eq!(events[0].0, "message.delta");
        assert_eq!(events[1].1["text"], "Hi");
        worker.join().unwrap();
    }
}
