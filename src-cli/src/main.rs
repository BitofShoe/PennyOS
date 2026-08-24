mod args;
mod composer;
mod copy;
mod contract;
mod credentials;
mod http;
mod panel;
mod path_registration;
mod portrait;
mod render;
mod runtime;

use args::{Command, OutputMode};
use contract::{exit_for_public_error, CliError, EXIT_APPROVAL_REQUIRED, EXIT_INVALID_INPUT, EXIT_PARTIAL, EXIT_POLICY_REFUSAL, EXIT_PROVIDER_UNAVAILABLE, EXIT_RETRYABLE_TRANSPORT, EXIT_RUNTIME_UNAVAILABLE, EXIT_SUCCESS};
use render::{write_plain, InlineRegion, InteractiveTerminal, UiEvent};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::env;
use std::io::{self, Read, Write};
use std::process::ExitCode;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn help() -> &'static str {
    "PennyOS native CLI\n\nUSAGE:\n  penny [chat] [OPTIONS]\n  penny ask <PROMPT> [--json|--json-stream]\n  penny status\n  penny doctor\n  penny sessions [list|new|resume|rename|archive|delete|export]\n  penny runtime [start|status|stop|restart|logs]\n  penny path [status|enable|disable]\n  penny completion [powershell|bash|zsh|fish]\n\nOPTIONS:\n  --session <ID>           Resume a server-owned session\n  --new-session            Start a new session\n  --idempotency-key <KEY>  Stable retry key\n  --timeout-ms <MS>        Bounded operation timeout\n  --json                   One deterministic JSON result\n  --json-stream            Newline-delimited JSON events\n  --no-color               Disable color\n  --no-art                 Disable portrait art\n  -h, --help               Show help\n  -V, --version            Show version\n"
}

fn completion(shell: &str) -> Result<String, CliError> {
    match shell {
        "powershell" => Ok("Register-ArgumentCompleter -Native -CommandName penny -ScriptBlock { param($wordToComplete) 'ask','chat','status','doctor','sessions','runtime','completion' | Where-Object { $_ -like \"$wordToComplete*\" } | ForEach-Object { [System.Management.Automation.CompletionResult]::new($_,$_,'ParameterValue',$_) } }\n".into()),
        "bash" => Ok("complete -W 'ask chat status doctor sessions runtime completion' penny\n".into()),
        "zsh" => Ok("compdef '_arguments 1:command:(ask chat status doctor sessions runtime completion)' penny\n".into()),
        "fish" => Ok("complete -c penny -f -a 'ask chat status doctor sessions runtime completion'\n".into()),
        _ => Err(CliError::invalid("completion shell must be powershell, bash, zsh, or fish")),
    }
}

fn emit_error(error: &CliError, mode: OutputMode) {
    match mode {
        OutputMode::Human => { let _ = writeln!(io::stderr(), "Penny CLI: {}", error.message); }
        OutputMode::Json | OutputMode::JsonStream => { let _ = writeln!(io::stdout(), "{}", serde_json::to_string(error).unwrap()); }
    }
}

fn runtime_context(start: bool) -> Result<(runtime::InstalledRuntime, Value, String), CliError> {
    let executable = env::current_exe().map_err(|error| CliError::runtime("runtime_discovery_failed", error.to_string()))?;
    let installed = runtime::discover_from(&executable).map_err(|message| CliError::runtime("runtime_discovery_failed", message))?;
    let host = runtime::invoke_host(&installed, if start { "ensure" } else { "inspect" }, false)
        .map_err(|message| CliError::runtime("runtime_unavailable", message))?;
    let manifest_value = host.get("manifest").cloned().ok_or_else(|| CliError::runtime("runtime_manifest_invalid", "Penny runtime host returned no manifest"))?;
    let manifest: runtime::RuntimeManifest = serde_json::from_value(manifest_value)
        .map_err(|error| CliError::runtime("runtime_manifest_invalid", format!("Penny runtime manifest is invalid: {error}")))?;
    if manifest.protocol_version != "penny.client.v1" {
        return Err(CliError::runtime("runtime_protocol_incompatible", format!("Penny runtime protocol {} is not supported by this CLI", manifest.protocol_version)));
    }
    Ok((installed, host, manifest.endpoint))
}

fn bootstrap_client(installed: &runtime::InstalledRuntime) -> Result<String, CliError> {
    let path = credentials::default_path();
    let bootstrap = runtime::invoke_host(installed, "bootstrap-client", false).map_err(|message| CliError::runtime("credential_bootstrap_failed", message))?;
    let token = bootstrap.get("token").and_then(Value::as_str).ok_or_else(|| CliError::runtime("credential_bootstrap_failed", "Penny runtime host did not disclose the new client token"))?;
    credentials::save(&path, token).map_err(|message| CliError::runtime("credential_save_failed", message))?;
    Ok(token.to_string())
}

fn client_token(installed: &runtime::InstalledRuntime) -> Result<String, CliError> {
    let path = credentials::default_path();
    if let Some(token) = credentials::load(&path).map_err(|message| CliError::runtime("credential_load_failed", message))? { return Ok(token); }
    bootstrap_client(installed)
}

fn stale_client_credential(error: &CliError) -> bool {
    matches!(error.code.as_str(), "client_token_invalid" | "client_token_revoked" | "token_required")
}

fn public_http_error(value: &Value, status: u16) -> CliError {
    let error = value.get("error");
    let code = value.get("code").or_else(|| error.and_then(|item| item.get("code"))).and_then(Value::as_str).unwrap_or("runtime_error");
    let message = value.get("message")
        .and_then(Value::as_str)
        .or_else(|| error.and_then(Value::as_str))
        .or_else(|| error.and_then(|item| item.get("message")).and_then(Value::as_str))
        .unwrap_or("Penny could not complete the request");
    let retryable = value.get("retryable").or_else(|| error.and_then(|item| item.get("retryable"))).and_then(Value::as_bool).unwrap_or(status >= 500);
    CliError { schema: "penny.cli.error.v1", ok: false, code: code.into(), message: message.into(), exit_code: exit_for_public_error(code, retryable), retryable }
}

fn request_with_client(installed: &runtime::InstalledRuntime, endpoint: &str, method: &str, path: &str, body: Option<&Value>, timeout_ms: u64) -> Result<Value, CliError> {
    let token = client_token(installed)?;
    match request_json(endpoint, method, path, Some(&token), body, timeout_ms) {
        Err(error) if stale_client_credential(&error) => {
            let replacement = bootstrap_client(installed)?;
            request_json(endpoint, method, path, Some(&replacement), body, timeout_ms)
        }
        result => result,
    }
}

fn request_json(endpoint: &str, method: &str, path: &str, token: Option<&str>, body: Option<&Value>, timeout_ms: u64) -> Result<Value, CliError> {
    let response = http::request(endpoint, method, path, token, body, timeout_ms).map_err(|message| CliError::runtime("transport_error", message))?;
    if let Some(protocol) = response.headers.get("x-penny-protocol-version") {
        if protocol != "penny.client.v1" { return Err(CliError::runtime("runtime_protocol_incompatible", format!("Penny returned unsupported protocol {protocol}"))); }
    }
    let value = http::json(&response).map_err(|message| CliError::runtime("invalid_runtime_response", message))?;
    if !(200..300).contains(&response.status) { return Err(public_http_error(&value, response.status)); }
    Ok(value)
}

fn generated_id(prefix: &str) -> String {
    let millis = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    format!("{prefix}_{millis}_{}", std::process::id())
}

fn valid_session_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && value.chars().enumerate().all(|(index, ch)| ch.is_ascii_alphanumeric() || (index > 0 && matches!(ch, '.' | '_' | ':' | '-')))
}

fn resolve_session(endpoint: &str, token: &str, cli: &args::Cli) -> Result<(String, u64), CliError> {
    if let Some(id) = cli.session.as_deref() {
        if !valid_session_id(id) { return Err(CliError::invalid("--session contains unsupported characters")); }
        let value = request_json(endpoint, "GET", &format!("/api/penny/sessions/{id}"), Some(token), None, cli.timeout_ms)?;
        let revision = value.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Penny session response has no revision"))?;
        return Ok((id.to_string(), revision));
    }
    if !cli.new_session {
        let list = request_json(endpoint, "GET", "/api/penny/sessions?limit=1", Some(token), None, cli.timeout_ms)?;
        if let Some(session) = list.get("sessions").and_then(Value::as_array).and_then(|items| items.first()) {
            if let (Some(id), Some(revision)) = (session.get("id").and_then(Value::as_str), session.get("revision").and_then(Value::as_u64)) { return Ok((id.to_string(), revision)); }
        }
    }
    let id = generated_id("cli");
    let created = request_json(endpoint, "POST", "/api/penny/sessions", Some(token), Some(&json!({"sessionId":id,"source":"penny-native-cli"})), cli.timeout_ms)?;
    let revision = created.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Penny create-session response has no revision"))?;
    Ok((id, revision))
}

fn execute_ask_with_token(cli: &args::Cli, prompt: &str, endpoint: &str, token: &str) -> Result<(), CliError> {
    let (session_id, revision) = resolve_session(&endpoint, &token, cli)?;
    let idempotency = cli.idempotency_key.clone().unwrap_or_else(|| generated_id("idem"));
    let path = format!("/api/penny/sessions/{session_id}/turn");
    let mut payload = json!({
        "messages":[{"role":"user","content":prompt}],
        "expectedRevision":revision,
        "idempotencyKey":idempotency,
        "stream":false
    });
    if cli.output != OutputMode::Json {
        payload["stream"] = Value::Bool(true);
        let mut terminal_error: Option<CliError> = None;
        let status = http::stream_json_events(&endpoint, &path, &token, &payload, cli.timeout_ms, |kind, value| {
            if kind == "error" { terminal_error = Some(public_http_error(&value, 500)); }
            match cli.output {
                OutputMode::JsonStream => println!("{}", serde_json::to_string(&json!({"schema":"penny.cli.event.v1","event":kind,"data":value})).unwrap()),
                OutputMode::Human => match kind {
                    "message.delta" => { print!("{}", value.get("content").or_else(|| value.get("text")).and_then(Value::as_str).unwrap_or("")); io::stdout().flush().map_err(|error| error.to_string())?; }
                    "tool" => { let label = value.get("label").or_else(|| value.get("name")).and_then(Value::as_str).unwrap_or("tool work"); eprintln!("  Penny is working: {label}"); }
                    "error" => {},
                    _ => {}
                },
                OutputMode::Json => {}
            }
            Ok(())
        }).map_err(|message| CliError::runtime("stream_interrupted", message))?;
        if cli.output == OutputMode::Human { println!(); }
        if let Some(error) = terminal_error { return Err(error); }
        if !(200..300).contains(&status) { return Err(CliError::runtime("runtime_http_error", format!("Penny returned HTTP {status}"))); }
        return Ok(());
    }
    let result = request_json(&endpoint, "POST", &path, Some(&token), Some(&payload), cli.timeout_ms)?;
    match cli.output {
        OutputMode::Json => println!("{}", serde_json::to_string(&json!({"schema":"penny.cli.ask-result.v1","ok":true,"sessionId":session_id,"result":result})).unwrap()),
        OutputMode::Human | OutputMode::JsonStream => unreachable!(),
    }
    Ok(())
}

fn execute_ask(cli: &args::Cli, prompt: &str) -> Result<(), CliError> {
    let (installed, _, endpoint) = runtime_context(true)?;
    let token = client_token(&installed)?;
    match execute_ask_with_token(cli, prompt, &endpoint, &token) {
        Err(error) if stale_client_credential(&error) => {
            let replacement = bootstrap_client(&installed)?;
            execute_ask_with_token(cli, prompt, &endpoint, &replacement)
        }
        result => result,
    }
}

fn session_id(values: &[String]) -> Result<&str, CliError> {
    let value = values.first().map(String::as_str).ok_or_else(|| CliError::invalid("this sessions action requires a session ID"))?;
    if !valid_session_id(value) { return Err(CliError::invalid("session ID contains unsupported characters")); }
    Ok(value)
}

fn emit_session_result(cli: &args::Cli, action: &str, result: &Value) -> Result<(), CliError> {
    if cli.output != OutputMode::Human {
        println!("{}", serde_json::to_string(&json!({"schema":"penny.cli.sessions-result.v1","ok":true,"action":action,"result":result})).unwrap());
        return Ok(());
    }
    match action {
        "list" => {
            let sessions = result.get("sessions").and_then(Value::as_array).cloned().unwrap_or_default();
            let retention = result.get("retention").cloned().unwrap_or(Value::Null);
            write_plain(io::stdout(), &UiEvent::Receipt {
                reaction: if sessions.is_empty() { "No conversations tucked away yet.".into() } else { format!("I found {} conversation{}.", sessions.len(), if sessions.len() == 1 { "" } else { "s" }) },
                fact: format!("Transcript retention: max {} sessions / {} messages each. Canonical memory and advisory archive are separate.", retention.get("maxSessions").and_then(Value::as_u64).unwrap_or(0), retention.get("maxMessagesPerSession").and_then(Value::as_u64).unwrap_or(0)),
                receipt_id: "sessions.list".into(),
            }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
            for session in sessions {
                println!("  {}  {}  messages={}{}", session.get("id").and_then(Value::as_str).unwrap_or("?"), session.get("title").and_then(Value::as_str).unwrap_or("New chat"), session.get("messageCount").and_then(Value::as_u64).unwrap_or(0), if session.get("archivedAt").and_then(Value::as_str).is_some_and(|value| !value.is_empty()) { "  [archived]" } else { "" });
            }
        }
        "resume" => {
            let session = result.get("session").unwrap_or(result);
            let id = session.get("id").and_then(Value::as_str).unwrap_or("unknown");
            write_plain(io::stdout(), &UiEvent::Startup { version: VERSION.into(), session: id.into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
            for message in session.get("messages").and_then(Value::as_array).cloned().unwrap_or_default() {
                let text = message.get("content").and_then(Value::as_str).unwrap_or("").to_string();
                let event = if message.get("role").and_then(Value::as_str) == Some("assistant") { UiEvent::PennyMessage { text } } else { UiEvent::UserMessage { text } };
                write_plain(io::stdout(), &event).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
            }
        }
        "export" => println!("{}", serde_json::to_string_pretty(result).unwrap()),
        "purge" => write_plain(io::stdout(), &UiEvent::Receipt {
            reaction: "The visible transcript is cleared.".into(),
            fact: format!("Removed {} messages and {} turns. Canonical memory and advisory archive were not deleted.", result.get("removedMessages").and_then(Value::as_u64).unwrap_or(0), result.get("removedTurns").and_then(Value::as_u64).unwrap_or(0)),
            receipt_id: "sessions.purge".into(),
        }).map_err(|error| CliError::runtime("output_error", error.to_string()))?,
        _ => write_plain(io::stdout(), &UiEvent::Receipt {
            reaction: "Done.".into(),
            fact: format!("Session action `{action}` completed."),
            receipt_id: format!("sessions.{action}"),
        }).map_err(|error| CliError::runtime("output_error", error.to_string()))?,
    }
    Ok(())
}

fn execute_sessions(cli: &args::Cli, action: &str, values: &[String]) -> Result<(), CliError> {
    let (installed, _, endpoint) = runtime_context(true)?;
    let result = match action {
        "list" => request_with_client(&installed, &endpoint, "GET", "/api/penny/sessions?includeArchived=1", None, cli.timeout_ms)?,
        "new" => {
            let id = generated_id("cli");
            let title = values.join(" ");
            request_with_client(&installed, &endpoint, "POST", "/api/penny/sessions", Some(&json!({"sessionId":id,"title":title,"source":"penny-native-cli"})), cli.timeout_ms)?
        }
        "resume" => {
            let requested = values.first().map(String::as_str).unwrap_or("last");
            let id = if requested == "last" {
                let listed = request_with_client(&installed, &endpoint, "GET", "/api/penny/sessions?limit=1", None, cli.timeout_ms)?;
                listed.get("sessions").and_then(Value::as_array).and_then(|items| items.first()).and_then(|item| item.get("id")).and_then(Value::as_str).ok_or_else(|| CliError::invalid("there is no session to resume"))?.to_string()
            } else {
                if !valid_session_id(requested) { return Err(CliError::invalid("session ID contains unsupported characters")); }
                requested.to_string()
            };
            request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?
        }
        "rename" => {
            let id = session_id(values)?;
            let title = values.get(1..).unwrap_or(&[]).join(" ");
            if title.trim().is_empty() { return Err(CliError::invalid("penny sessions rename requires a new title")); }
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
            let revision = current.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
            request_with_client(&installed, &endpoint, "PATCH", &format!("/api/penny/sessions/{id}"), Some(&json!({"title":title,"expectedRevision":revision})), cli.timeout_ms)?
        }
        "archive" | "unarchive" => {
            let id = session_id(values)?;
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
            let revision = current.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
            request_with_client(&installed, &endpoint, "PATCH", &format!("/api/penny/sessions/{id}"), Some(&json!({"archived":action == "archive","expectedRevision":revision})), cli.timeout_ms)?
        }
        "export" => request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{}/export", session_id(values)?), None, cli.timeout_ms)?,
        "purge" => {
            if !cli.force { return Err(CliError::invalid("penny sessions purge requires --force; it clears visible transcript only, not canonical memory or advisory archive")); }
            let id = session_id(values)?;
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
            let revision = current.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
            request_with_client(&installed, &endpoint, "POST", &format!("/api/penny/sessions/{id}/purge"), Some(&json!({"expectedRevision":revision})), cli.timeout_ms)?
        }
        "delete" => {
            if !cli.force { return Err(CliError::invalid("penny sessions delete requires --force; canonical memory and advisory archive remain separate")); }
            let id = session_id(values)?;
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
            let revision = current.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
            request_with_client(&installed, &endpoint, "DELETE", &format!("/api/penny/sessions/{id}?revision={revision}"), None, cli.timeout_ms)?
        }
        other => return Err(CliError::invalid(format!("unsupported sessions action: {other}"))),
    };
    emit_session_result(cli, action, &result)
}

fn read_composer(cli: &args::Cli, pending: &mut VecDeque<crossterm::event::Event>, composer: &mut composer::Composer) -> Result<composer::Outcome, CliError> {
    use crossterm::event;
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    loop {
        region.composer(composer.draft(), composer.mode_label(), composer.hint(), &composer.summary(), cli.no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
        let next = if let Some(value) = pending.pop_front() { value } else { event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))? };
        if let Some(outcome) = composer.handle(next) {
            region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
            return Ok(outcome);
        }
    }
}

struct ChatStartup {
    installed: runtime::InstalledRuntime,
    host: Value,
    endpoint: String,
    active_session: String,
    session_value: Value,
}

fn discover_chat(cli: &args::Cli) -> Result<ChatStartup, CliError> {
    let (installed, host, endpoint) = runtime_context(true)?;
    let mut token = client_token(&installed)?;
    let (active_session, _) = match resolve_session(&endpoint, &token, cli) {
        Err(error) if stale_client_credential(&error) => { token = bootstrap_client(&installed)?; resolve_session(&endpoint, &token, cli)? }
        result => result?,
    };
    let session_value = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{active_session}"), None, cli.timeout_ms)?;
    Ok(ChatStartup { installed, host, endpoint, active_session, session_value })
}

fn await_chat_startup(cli: &args::Cli, receiver: &mpsc::Receiver<Result<ChatStartup, CliError>>, pending_input: &mut VecDeque<crossterm::event::Event>, composer: &mut composer::Composer) -> Result<(ChatStartup, Option<composer::Outcome>), CliError> {
    use crossterm::event;
    let mut pending_outcome = None;
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    loop {
        match receiver.try_recv() {
            Ok(result) => {
                region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                return Ok((result?, pending_outcome));
            }
            Err(mpsc::TryRecvError::Disconnected) => return Err(CliError::runtime("runtime_discovery_failed", "Penny startup worker ended without a result")),
            Err(mpsc::TryRecvError::Empty) => {},
        }
        if pending_outcome.is_none() {
            region.composer(composer.draft(), composer.mode_label(), composer.hint(), &composer.summary(), cli.no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
            if event::poll(Duration::from_millis(25)).map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))? {
                let input = event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))?;
                if let Some(outcome) = composer.handle(input) {
                    match outcome {
                        composer::Outcome::Details => {},
                        other => {
                            pending_outcome = Some(other);
                            region.event(&UiEvent::Progress { reaction: copy::select("progress", "startup"), fact: "Draft preserved. Waiting for runtime host and protocol readiness before sending.".into() }, cli.no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                        }
                    }
                }
            }
        } else if event::poll(Duration::from_millis(25)).map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))? {
            pending_input.push_back(event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))?);
        }
    }
}

enum StreamUpdate {
    Event(String, Value),
    Finished(Result<u16, String>),
}

struct InteractiveTurn {
    cancelled: bool,
    exit_requested: bool,
    text: String,
    turn_id: String,
    pending_input: VecDeque<crossterm::event::Event>,
    receipt: Value,
}

fn strip_mood_tags(value: &str) -> String {
    let mut rest = value;
    let mut output = String::new();
    while let Some(start) = rest.find("[MOOD:") {
        output.push_str(&rest[..start]);
        if let Some(end) = rest[start..].find(']') { rest = &rest[start + end + 1..]; }
        else { output.push_str(&rest[start..]); rest = ""; break; }
    }
    output.push_str(rest);
    output.trim_end().to_string()
}

fn cancel_turn(endpoint: &str, token: &str, turn_id: &str, timeout_ms: u64) -> Result<(), CliError> {
    let result = request_json(endpoint, "POST", &format!("/api/penny/turns/{turn_id}/cancel"), Some(token), Some(&json!({"reason":"cli-ctrl-c"})), timeout_ms)?;
    if result.pointer("/cancellation/cancelled").and_then(Value::as_bool) == Some(false) {
        return Err(CliError::runtime("turn_cancel_failed", "Penny could not cancel the active turn"));
    }
    Ok(())
}

fn execute_interactive_turn(cli: &args::Cli, endpoint: &str, token: &str, session_id: &str, revision: u64, prompt: &str, retry_of: &str) -> Result<InteractiveTurn, CliError> {
    use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
    let idempotency = generated_id("idem");
    let mut payload = json!({
        "messages":[{"role":"user","content":prompt}],
        "expectedRevision":revision,
        "idempotencyKey":idempotency,
        "stream":true
    });
    if !retry_of.is_empty() { payload["retryOf"] = Value::String(retry_of.to_string()); }
    let path = format!("/api/penny/sessions/{session_id}/turn");
    let endpoint_owned = endpoint.to_string();
    let token_owned = token.to_string();
    let timeout_ms = cli.timeout_ms;
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let event_sender = sender.clone();
        let result = http::stream_json_events(&endpoint_owned, &path, &token_owned, &payload, timeout_ms, |kind, value| {
            event_sender.send(StreamUpdate::Event(kind.to_string(), value)).map_err(|_| "interactive receiver closed".to_string())
        });
        let _ = sender.send(StreamUpdate::Finished(result));
    });

    let mut text = String::new();
    let mut turn_id = String::new();
    let mut terminal_error: Option<CliError> = None;
    let mut cancelled = false;
    let mut cancel_pending = false;
    let mut exit_requested = false;
    let mut finished = false;
    let mut pending_input = VecDeque::new();
    let mut receipt_events = Vec::new();
    let started_at = Instant::now();
    let mut last_draw: Option<Instant> = None;
    let mut pending_live: Option<UiEvent> = None;
    let progress_reaction = copy::select("progress", session_id);
    let tool_reaction = copy::select("tool", session_id);
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    while !finished {
        if event::poll(Duration::from_millis(20)).map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))? {
            let input_event = event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))?;
            if let Event::Key(key) = &input_event {
                if (key.kind == KeyEventKind::Press || key.kind == KeyEventKind::Repeat) && key.code == KeyCode::Char('c') && key.modifiers.contains(KeyModifiers::CONTROL) {
                    if cancel_pending || cancelled {
                        exit_requested = true;
                    } else {
                        cancel_pending = true;
                        region.event(&UiEvent::Progress { reaction: "Stopping this turn.".into(), fact: "Cancellation requested; press Ctrl+C again to exit Penny.".into() }, cli.no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                        if !turn_id.is_empty() {
                            cancel_turn(endpoint, token, &turn_id, cli.timeout_ms.min(30_000))?;
                            cancelled = true;
                        }
                    }
                } else { pending_input.push_back(input_event); }
            } else if !matches!(input_event, Event::Resize(_, _)) { pending_input.push_back(input_event); }
        }
        match receiver.recv_timeout(Duration::from_millis(20)) {
            Ok(StreamUpdate::Event(kind, value)) => {
                if receipt_events.len() < 128 { receipt_events.push(json!({"event":kind,"data":value.clone()})); }
                if turn_id.is_empty() { turn_id = value.get("turnId").and_then(Value::as_str).unwrap_or("").to_string(); }
                if cancel_pending && !cancelled && !turn_id.is_empty() {
                    cancel_turn(endpoint, token, &turn_id, cli.timeout_ms.min(30_000))?;
                    cancelled = true;
                }
                match kind.as_str() {
                    "message.delta" if !cancelled => {
                        composer::append_bounded(&mut text, value.get("content").or_else(|| value.get("text")).and_then(Value::as_str).unwrap_or(""));
                        pending_live = Some(UiEvent::PennyMessage { text: text.clone() });
                        if last_draw.is_none() || last_draw.is_some_and(|value| value.elapsed() >= Duration::from_millis(125)) {
                            region.event(pending_live.as_ref().unwrap(), cli.no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                            last_draw = Some(Instant::now());
                            pending_live = None;
                        }
                    }
                    "status" if !cancelled => {
                        let label = value.get("label").or_else(|| value.get("stage")).and_then(Value::as_str).unwrap_or("working");
                        pending_live = Some(UiEvent::Progress { reaction: progress_reaction.clone(), fact: format!("Current operation: {label}." ) });
                    }
                    "tool" if !cancelled => {
                        let label = value.get("label").or_else(|| value.get("name")).and_then(Value::as_str).unwrap_or("tool work");
                        pending_live = Some(UiEvent::Progress { reaction: tool_reaction.clone(), fact: format!("Tool activity: {label}." ) });
                    }
                    "done" if !cancelled => {
                        if let Some(final_text) = value.get("text").and_then(Value::as_str) { text = strip_mood_tags(final_text); }
                    }
                    "cancelled" => cancelled = true,
                    "error" => terminal_error = Some(public_http_error(&value, 500)),
                    _ => {},
                }
            }
            Ok(StreamUpdate::Finished(result)) => {
                let status = result.map_err(|message| CliError::runtime("stream_interrupted", message))?;
                if !(200..300).contains(&status) && terminal_error.is_none() { terminal_error = Some(CliError::runtime("runtime_http_error", format!("Penny returned HTTP {status}"))); }
                finished = true;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {},
            Err(mpsc::RecvTimeoutError::Disconnected) => finished = true,
        }
        if !cancelled && started_at.elapsed() >= Duration::from_millis(300) && pending_live.is_some() && (last_draw.is_none() || last_draw.is_some_and(|value| value.elapsed() >= Duration::from_millis(125))) {
            region.event(pending_live.as_ref().unwrap(), cli.no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
            last_draw = Some(Instant::now());
            pending_live = None;
        }
    }
    if let Some(error) = terminal_error { return Err(error); }
    region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    if cancelled {
        write_plain(io::stdout(), &UiEvent::Receipt { reaction: "Stopped.".into(), fact: "The active turn was cancelled and no assistant completion was persisted.".into(), receipt_id: turn_id.clone() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    } else {
        write_plain(io::stdout(), &UiEvent::PennyReply { text: text.clone(), receipt_id: turn_id.clone() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    }
    let receipt = json!({"schema":"penny.cli.receipt.v1","turnId":turn_id,"cancelled":cancelled,"text":text,"events":receipt_events});
    Ok(InteractiveTurn { cancelled, exit_requested, text, turn_id, pending_input, receipt })
}

fn choose_session_panel(sessions: &[Value], no_color: bool) -> Result<Option<String>, CliError> {
    use crossterm::event;
    if sessions.is_empty() { return Ok(None); }
    let rows = sessions.iter().map(|session| format!("{} · {} · {} messages{}", session.get("title").and_then(Value::as_str).unwrap_or("New chat"), session.get("id").and_then(Value::as_str).unwrap_or("?"), session.get("messageCount").and_then(Value::as_u64).unwrap_or(0), if session.get("archivedAt").and_then(Value::as_str).is_some_and(|value| !value.is_empty()) { " · archived" } else { "" })).collect::<Vec<_>>();
    let mut selection = panel::Selection::new(rows.len());
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    loop {
        region.panel("Sessions", &rows, Some(selection.index()), no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
        match selection.handle(event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))?) {
            panel::Outcome::Stay => {},
            panel::Outcome::Close => { region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?; return Ok(None); },
            panel::Outcome::Select(index) => {
                let id = sessions.get(index).and_then(|session| session.get("id")).and_then(Value::as_str).map(str::to_string);
                region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                return Ok(id);
            }
        }
    }
}

fn show_details_panel(details: Option<&Value>, no_color: bool) -> Result<(), CliError> {
    use crossterm::event::{self, Event, KeyCode, KeyEventKind};
    let Some(details) = details else {
        write_plain(io::stdout(), &UiEvent::Failure { reaction: copy::select("no-result", "details"), fact: "There is no receipt in this chat process yet.".into(), code: "receipt_not_found".into(), retryable: false }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
        return Ok(());
    };
    let rows = vec![
        format!("Receipt {}", details.get("turnId").and_then(Value::as_str).unwrap_or("unknown")),
        format!("Terminal state: {}", if details.get("cancelled").and_then(Value::as_bool) == Some(true) { "cancelled" } else { "completed" }),
        format!("Protocol events: {}", details.get("events").and_then(Value::as_array).map(Vec::len).unwrap_or(0)),
        "Enter writes exact redacted JSON to scrollback".into(),
    ];
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    loop {
        region.panel("Receipt details", &rows, None, no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
        let Event::Key(key) = event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))? else { continue; };
        if key.kind != KeyEventKind::Press && key.kind != KeyEventKind::Repeat { continue; }
        match key.code {
            KeyCode::Esc | KeyCode::Char('q') => { region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?; return Ok(()); },
            KeyCode::Enter => {
                region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                println!("{}", serde_json::to_string_pretty(details).unwrap());
                return Ok(());
            }
            _ => {},
        }
    }
}

fn print_interactive_help() -> Result<(), CliError> {
    write_plain(io::stdout(), &UiEvent::Receipt {
        reaction: copy::select("help", "interactive"),
        fact: "/status · /new [title] · /resume <id|last> · /sessions · /retry · /details last · /portrait <mood> · /memory · /web · /voice · /writes · /help · /exit. F2 opens multiline; Ctrl+C cancels an active turn, then exits on a second press.".into(),
        receipt_id: "chat.help".into(),
    }).map_err(|error| CliError::runtime("output_error", error.to_string()))
}

fn execute_chat(cli: &args::Cli) -> Result<(), CliError> {
    if !render::should_use_interactive(render::stdout_is_terminal(), render::stdin_is_terminal()) {
        let mut prompt = String::new();
        io::stdin().read_to_string(&mut prompt).map_err(|error| CliError::runtime("input_error", error.to_string()))?;
        if prompt.trim().is_empty() { return Err(CliError::invalid("redirected penny chat requires prompt text on stdin; use penny ask for one-turn scripts")); }
        return execute_ask(cli, prompt.trim());
    }

    let startup_session = cli.session.as_deref().unwrap_or(if cli.new_session { "new" } else { "resolving" });
    if !cli.no_art && !cli.no_color && render::responsive_art_width(crossterm::terminal::size().map(|value| value.0).unwrap_or(80)).is_some() {
        portrait::write(io::stdout(), portrait::Mood::Calm).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    }
    write_plain(io::stdout(), &UiEvent::Startup { version: VERSION.into(), session: startup_session.into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    write_plain(io::stdout(), &UiEvent::Progress { reaction: copy::select("startup", startup_session), fact: "Runtime and model readiness are being resolved independently.".into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    let (startup_sender, startup_receiver) = mpsc::channel();
    let startup_cli = cli.clone();
    thread::spawn(move || { let _ = startup_sender.send(discover_chat(&startup_cli)); });
    let _terminal = InteractiveTerminal::enter().map_err(|error| CliError::runtime("terminal_setup_failed", error.to_string()))?;
    let mut pending_input = VecDeque::new();
    let mut composer_state = composer::Composer::new();
    let (startup, mut pending_outcome) = await_chat_startup(cli, &startup_receiver, &mut pending_input, &mut composer_state)?;
    let ChatStartup { installed, host, endpoint, mut active_session, mut session_value } = startup;
    let boot = host.pointer("/manifest/bootId").and_then(Value::as_str).unwrap_or("unknown");
    println!("  Session: {active_session}");
    write_plain(io::stdout(), &UiEvent::Readiness { runtime: format!("ready ({boot})"), model: "server-owned settings".into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    for message in session_value.pointer("/session/messages").and_then(Value::as_array).cloned().unwrap_or_default() {
        let text = message.get("content").and_then(Value::as_str).unwrap_or("").to_string();
        let event = if message.get("role").and_then(Value::as_str) == Some("assistant") { UiEvent::PennyMessage { text } } else { UiEvent::UserMessage { text } };
        write_plain(io::stdout(), &event).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    }
    print_interactive_help()?;
    let mut last_prompt = session_value.pointer("/session/messages").and_then(Value::as_array).and_then(|items| items.iter().rev().find(|item| item.get("role").and_then(Value::as_str) == Some("user"))).and_then(|item| item.get("content")).and_then(Value::as_str).unwrap_or("").to_string();
    let mut last_turn_id = session_value.pointer("/session/messages").and_then(Value::as_array).and_then(|items| items.iter().rev().find(|item| item.get("role").and_then(Value::as_str) == Some("user"))).and_then(|item| item.get("turnId")).and_then(Value::as_str).unwrap_or("").to_string();
    let mut latest_receipt: Option<Value> = None;

    loop {
        let outcome = if let Some(value) = pending_outcome.take() { value } else { read_composer(cli, &mut pending_input, &mut composer_state)? };
        let (input, allow_slash_command) = match outcome {
            composer::Outcome::Exit => break,
            composer::Outcome::Details => { show_details_panel(latest_receipt.as_ref(), cli.no_color)?; continue; },
            composer::Outcome::Submit { text, allow_slash_command } => (text, allow_slash_command),
        };
        let trimmed = input.trim();
        if allow_slash_command && trimmed.starts_with('/') {
            let mut parts = trimmed.split_whitespace();
            let command = parts.next().unwrap_or("");
            match command {
                "/exit" | "/quit" => break,
                "/help" => print_interactive_help()?,
                "/status" => {
                    let status = request_json(&endpoint, "GET", "/api/penny/status", None, None, cli.timeout_ms)?;
                    write_plain(io::stdout(), &UiEvent::Readiness { runtime: "ready".into(), model: status.pointer("/readiness/readinessState").and_then(Value::as_str).unwrap_or("unknown").into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
                }
                "/sessions" => {
                    let listed = request_with_client(&installed, &endpoint, "GET", "/api/penny/sessions?includeArchived=1", None, cli.timeout_ms)?;
                    let sessions = listed.get("sessions").and_then(Value::as_array).cloned().unwrap_or_default();
                    if let Some(id) = choose_session_panel(&sessions, cli.no_color)? {
                        session_value = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
                        active_session = id;
                        last_prompt = session_value.pointer("/session/messages").and_then(Value::as_array).and_then(|items| items.iter().rev().find(|item| item.get("role").and_then(Value::as_str) == Some("user"))).and_then(|item| item.get("content")).and_then(Value::as_str).unwrap_or("").to_string();
                        last_turn_id = session_value.pointer("/session/messages").and_then(Value::as_array).and_then(|items| items.iter().rev().find(|item| item.get("role").and_then(Value::as_str) == Some("user"))).and_then(|item| item.get("turnId")).and_then(Value::as_str).unwrap_or("").to_string();
                        emit_session_result(cli, "resume", &session_value)?;
                    }
                }
                "/details" => show_details_panel(latest_receipt.as_ref(), cli.no_color)?,
                "/portrait" => {
                    let mood_name = parts.next().unwrap_or("calm");
                    let mood = match mood_name { "calm" => portrait::Mood::Calm, "thinking" => portrait::Mood::Thinking, "annoyed" => portrait::Mood::Annoyed, _ => return Err(CliError::invalid("portrait mood must be calm, thinking, or annoyed")) };
                    let columns = crossterm::terminal::size().map(|value| value.0).unwrap_or(80);
                    if cli.no_art || cli.no_color || render::responsive_art_width(columns).is_none() {
                        write_plain(io::stdout(), &UiEvent::Failure { reaction: copy::select("no-result", "portrait"), fact: format!("Portrait omitted at {columns} columns or under the active no-art/no-color setting; semantic labels remain available."), code: "portrait_not_legible".into(), retryable: false }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
                    } else { portrait::write(io::stdout(), mood).map_err(|error| CliError::runtime("output_error", error.to_string()))?; }
                }
                "/new" => {
                    let id = generated_id("cli");
                    let title = parts.collect::<Vec<_>>().join(" ");
                    let created = request_with_client(&installed, &endpoint, "POST", "/api/penny/sessions", Some(&json!({"sessionId":id,"title":title,"source":"penny-native-cli"})), cli.timeout_ms)?;
                    active_session = created.pointer("/session/id").and_then(Value::as_str).unwrap_or(&id).to_string();
                    last_prompt.clear(); last_turn_id.clear();
                    write_plain(io::stdout(), &UiEvent::Startup { version: VERSION.into(), session: active_session.clone() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
                }
                "/resume" => {
                    let requested = parts.next().unwrap_or("last");
                    let id = if requested == "last" {
                        let listed = request_with_client(&installed, &endpoint, "GET", "/api/penny/sessions?limit=1", None, cli.timeout_ms)?;
                        listed.pointer("/sessions/0/id").and_then(Value::as_str).ok_or_else(|| CliError::invalid("there is no session to resume"))?.to_string()
                    } else { requested.to_string() };
                    if !valid_session_id(&id) { return Err(CliError::invalid("session ID contains unsupported characters")); }
                    session_value = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
                    active_session = id;
                    last_prompt = session_value.pointer("/session/messages").and_then(Value::as_array).and_then(|items| items.iter().rev().find(|item| item.get("role").and_then(Value::as_str) == Some("user"))).and_then(|item| item.get("content")).and_then(Value::as_str).unwrap_or("").to_string();
                    last_turn_id = session_value.pointer("/session/messages").and_then(Value::as_array).and_then(|items| items.iter().rev().find(|item| item.get("role").and_then(Value::as_str) == Some("user"))).and_then(|item| item.get("turnId")).and_then(Value::as_str).unwrap_or("").to_string();
                    emit_session_result(cli, "resume", &session_value)?;
                }
                "/retry" if last_prompt.is_empty() => write_plain(io::stdout(), &UiEvent::Failure { reaction: "Nothing to replay yet.".into(), fact: "This session has no prior user turn.".into(), code: "retry_unavailable".into(), retryable: false }).map_err(|error| CliError::runtime("output_error", error.to_string()))?,
                "/memory" | "/web" | "/voice" | "/writes" => write_plain(io::stdout(), &UiEvent::Receipt { reaction: "That opens as a typed command.".into(), fact: format!("Exit chat and run `penny {}`; mutations still require explicit approval.", &command[1..]), receipt_id: "chat.command-fallback".into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?,
                "/retry" => {},
                _ => write_plain(io::stdout(), &UiEvent::Failure { reaction: "I don’t know that slash command.".into(), fact: "Use /help to list supported chat commands.".into(), code: "unknown_chat_command".into(), retryable: false }).map_err(|error| CliError::runtime("output_error", error.to_string()))?,
            }
            if command != "/retry" || last_prompt.is_empty() { continue; }
        }
        let (prompt, retry_of) = if trimmed == "/retry" { (last_prompt.clone(), last_turn_id.clone()) } else { (input, String::new()) };
        write_plain(io::stdout(), &UiEvent::UserMessage { text: prompt.clone() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
        session_value = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{active_session}"), None, cli.timeout_ms)?;
        let revision = session_value.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
        let mut token = client_token(&installed)?;
        let turn = match execute_interactive_turn(cli, &endpoint, &token, &active_session, revision, &prompt, &retry_of) {
            Err(error) if stale_client_credential(&error) => { token = bootstrap_client(&installed)?; execute_interactive_turn(cli, &endpoint, &token, &active_session, revision, &prompt, &retry_of)? }
            result => result?,
        };
        if turn.exit_requested { break; }
        if !turn.cancelled { last_prompt = prompt; last_turn_id = turn.turn_id.clone(); }
        pending_input.extend(turn.pending_input);
        latest_receipt = Some(turn.receipt);
        let _ = turn.text;
    }
    Ok(())
}

fn executable_resolves_from_path(executable: &std::path::Path) -> bool {
    let Some(file_name) = executable.file_name() else { return false; };
    env::var_os("PATH").is_some_and(|value| env::split_paths(&value).any(|directory| {
        let candidate = directory.join(file_name);
        candidate.is_file() && candidate.canonicalize().ok() == executable.canonicalize().ok()
    }))
}

fn execute_doctor(cli: &args::Cli) -> Result<(), CliError> {
    let executable = env::current_exe().map_err(|error| CliError::runtime("runtime_discovery_failed", error.to_string()))?;
    let installed = runtime::discover_from(&executable).map_err(|message| CliError::runtime("runtime_discovery_failed", message))?;
    let inspected = runtime::invoke_host(&installed, "inspect", false).map_err(|message| CliError::runtime("runtime_inspect_failed", message))?;
    let state = inspected.get("state").and_then(Value::as_str).unwrap_or("unknown");
    let endpoint = inspected.pointer("/manifest/endpoint").and_then(Value::as_str).unwrap_or("");
    let protocol = inspected.pointer("/manifest/protocolVersion").and_then(Value::as_str).unwrap_or("");
    let runtime_status = if state == "ready" && !endpoint.is_empty() { request_json(endpoint, "GET", "/api/penny/status", None, None, cli.timeout_ms).ok() } else { None };
    let capabilities = if state == "ready" && !endpoint.is_empty() { request_json(endpoint, "GET", "/api/penny/capabilities", None, None, cli.timeout_ms).ok() } else { None };
    let credential_path = credentials::default_path();
    let checks = json!([
        {"name":"native-cli","ok":executable.is_file(),"path":executable},
        {"name":"bundled-node","ok":installed.node.is_file(),"path":installed.node},
        {"name":"runtime-host","ok":installed.host_script.is_file(),"path":installed.host_script},
        {"name":"path-registration","ok":executable_resolves_from_path(&executable),"path":executable},
        {"name":"runtime-state","ok":state == "ready","state":state,"code":inspected.get("code")},
        {"name":"protocol","ok":state != "ready" || protocol == "penny.client.v1","expected":"penny.client.v1","actual":protocol},
        {"name":"credential-store","ok":true,"initialized":credential_path.is_file(),"path":credential_path,"protection":if cfg!(windows) { "windows-dpapi-current-user" } else { "user-file-permissions" }},
        {"name":"model-policy","ok":true,"implicitMutation":false,"status":runtime_status.as_ref().and_then(|value| value.pointer("/readiness/readinessState"))},
    ]);
    let result = json!({
        "schema":"penny.cli.doctor.v1",
        "ok":true,
        "diagnosticOnly":true,
        "fixesApplied":false,
        "runtime":inspected,
        "status":runtime_status,
        "capabilities":capabilities,
        "checks":checks,
        "settings":{
            "runtimeRoot":installed.root,
            "configDir":env::var_os("PENNY_CONFIG_DIR").map(std::path::PathBuf::from),
            "dataDir":env::var_os("PENNY_DATA_DIR").map(std::path::PathBuf::from),
            "runtimeStateDir":env::var_os("PENNY_RUNTIME_STATE_DIR").map(std::path::PathBuf::from),
            "providerBaseConfigured":env::var_os("PENNY_LMSTUDIO_BASE").is_some(),
        },
        "supportedExitCodes":[EXIT_SUCCESS,EXIT_INVALID_INPUT,EXIT_RUNTIME_UNAVAILABLE,EXIT_APPROVAL_REQUIRED,EXIT_PROVIDER_UNAVAILABLE,EXIT_RETRYABLE_TRANSPORT,EXIT_POLICY_REFUSAL,EXIT_PARTIAL],
    });
    if cli.output == OutputMode::Human {
        write_plain(io::stdout(), &UiEvent::Receipt {
            reaction: "Diagnostics are collected.".into(),
            fact: format!("Runtime state: {state}. Protocol: {}. PATH registration: {}. No fixes or model changes were applied.", if protocol.is_empty() { "not available" } else { protocol }, if executable_resolves_from_path(&executable) { "present" } else { "not detected" }),
            receipt_id: "doctor.read-only".into(),
        }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
        println!("{}", serde_json::to_string_pretty(&result).unwrap());
    } else { println!("{}", serde_json::to_string(&result).unwrap()); }
    Ok(())
}

fn execute(cli: &args::Cli) -> Result<(), CliError> {
    match &cli.command {
        Command::Version => { println!("penny {VERSION}"); Ok(()) }
        Command::Help => { print!("{}", help()); Ok(()) }
        Command::Completion { shell } => { print!("{}", completion(shell)?); Ok(()) }
        Command::Path { action } => {
            let result = path_registration::apply(action).map_err(|message| {
                if message.starts_with("path action must") { CliError::invalid(message) }
                else { CliError::runtime("path_registration_failed", message) }
            })?;
            println!("{}", if cli.output == OutputMode::Human { serde_json::to_string_pretty(&result).unwrap() } else { serde_json::to_string(&result).unwrap() });
            Ok(())
        }
        Command::Runtime { action, force } => {
            let executable = env::current_exe().map_err(|error| CliError::runtime("runtime_discovery_failed", error.to_string()))?;
            let runtime = runtime::discover_from(&executable).map_err(|message| CliError::runtime("runtime_discovery_failed", message))?;
            let result = if action == "restart" {
                let stopped = runtime::invoke_host(&runtime, "stop", *force).map_err(|message| CliError::runtime("runtime_host_error", message))?;
                let started = runtime::invoke_host(&runtime, "ensure", false).map_err(|message| CliError::runtime("runtime_host_error", message))?;
                json!({"schema":"penny.runtime.restart.v1","ok":true,"stopped":stopped,"started":started})
            } else {
                let host_action = match action.as_str() { "start" => "ensure", "status" => "inspect", "stop" => "stop", "logs" => "logs", other => return Err(CliError::invalid(format!("unsupported runtime action: {other}"))) };
                runtime::invoke_host(&runtime, host_action, *force).map_err(|message| CliError::runtime("runtime_host_error", message))?
            };
            println!("{}", if cli.output == OutputMode::Human { serde_json::to_string_pretty(&result).unwrap() } else { serde_json::to_string(&result).unwrap() });
            Ok(())
        }
        Command::Status => {
            let (_, host, endpoint) = runtime_context(true)?;
            let status = request_json(&endpoint, "GET", "/api/penny/status", None, None, cli.timeout_ms)?;
            if cli.output == OutputMode::Human {
                let boot = host.pointer("/manifest/bootId").and_then(Value::as_str).unwrap_or("unknown");
                let model = status.pointer("/readiness/readinessState").or_else(|| status.pointer("/lmStudio/status")).and_then(Value::as_str).unwrap_or("unknown");
                write_plain(io::stdout(), &UiEvent::Readiness { runtime: format!("ready ({boot})"), model: model.to_string() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
            } else { println!("{}", serde_json::to_string(&json!({"schema":"penny.cli.status.v1","ok":true,"host":host,"status":status})).unwrap()); }
            Ok(())
        }
        Command::Doctor => execute_doctor(cli),
        Command::Ask { prompt } => execute_ask(cli, prompt),
        Command::Sessions { action, values } => execute_sessions(cli, action, values),
        Command::Chat => execute_chat(cli),
    }
}

fn main() -> ExitCode {
    let cli = match args::parse(env::args_os().skip(1)) {
        Ok(value) => value,
        Err(message) => {
            let error = CliError::invalid(message);
            emit_error(&error, OutputMode::Human);
            return ExitCode::from(error.exit_code as u8);
        }
    };
    match execute(&cli) {
        Ok(()) => ExitCode::from(EXIT_SUCCESS as u8),
        Err(error) => { emit_error(&error, cli.output); ExitCode::from(error.exit_code as u8) }
    }
}
