mod args;
mod attachment;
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
use std::fs;
use std::io::{self, Read, Write};
use std::process::{Command as ProcessCommand, ExitCode, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn help() -> &'static str {
    "PennyOS native CLI\n\nUSAGE:\n  penny [chat] [OPTIONS]\n  penny ask <PROMPT> [--attach <PATH>] [--json|--json-stream]\n  penny status\n  penny doctor [status|bundle] [--out <PATH>]\n  penny sessions [list|new|resume|rename|archive|delete|export|compact|usage]\n  penny memory [inspect|export|add|remove|review|purge]\n  penny web [status|enable|disable|mode|search|read]\n  penny writes [list|show|approve|deny] [ID]\n  penny voice [status|configure|speak]\n  penny model [status|select]\n  penny provider [status|connect-openai|reset-local]\n  penny acp                   Serve stable ACP v1 over stdio\n  penny mcp [PROFILE]         Serve MCP over stdio (default: read-only)\n  penny mcp-config [HOST] [PROFILE]\n  penny runtime [start|status|stop|restart|logs]\n  penny path [status|enable|disable]\n  penny completion [powershell|bash|zsh|fish]\n\nMCP PROFILES:\n  read-only | memory | sessions | workspace\n\nOPTIONS:\n  --session <ID>           Resume a server-owned session\n  --new-session            Start a new session\n  --attach <PATH>          Attach a bounded file for the next turn (repeatable)\n  --out <PATH>             Explicit export destination (doctor bundle or voice audio)\n  --secret-stdin           Read a provider secret from redirected stdin\n  --force                  Confirm a mutation or replacement of an existing export\n  --idempotency-key <KEY>  Stable retry key\n  --timeout-ms <MS>        Bounded operation timeout\n  --json                   One deterministic JSON result\n  --json-stream            Newline-delimited JSON events\n  -v, --verbose            Print content-free session/turn correlation receipts\n  --no-color               Disable color\n  --no-art                 Disable portrait art\n  -h, --help               Show help\n  -V, --version            Show version\n"
}

fn completion(shell: &str) -> Result<String, CliError> {
    match shell {
        "powershell" => Ok("Register-ArgumentCompleter -Native -CommandName penny -ScriptBlock { param($wordToComplete) 'ask','chat','status','doctor','sessions','memory','web','writes','voice','model','provider','acp','mcp','mcp-config','runtime','completion' | Where-Object { $_ -like \"$wordToComplete*\" } | ForEach-Object { [System.Management.Automation.CompletionResult]::new($_,$_,'ParameterValue',$_) } }\n".into()),
        "bash" => Ok("complete -W 'ask chat status doctor sessions memory web writes voice model provider acp mcp mcp-config runtime completion' penny\n".into()),
        "zsh" => Ok("compdef '_arguments 1:command:(ask chat status doctor sessions memory web writes voice model provider acp mcp mcp-config runtime completion)' penny\n".into()),
        "fish" => Ok("complete -c penny -f -a 'ask chat status doctor sessions memory web writes voice model provider acp mcp mcp-config runtime completion'\n".into()),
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

fn execute_acp() -> Result<(), CliError> {
    let (installed, _, endpoint) = runtime_context(true)?;
    let invocation_cwd = env::current_dir().map_err(|error| CliError::runtime("acp_cwd_unavailable", error.to_string()))?;
    let client_id = generated_id("penny-acp");
    let issued = runtime::invoke_host_with_args(
        &installed,
        "issue-client",
        false,
        &[
            "--client-id".into(), client_id.clone(),
            "--label".into(), "Penny ACP stdio adapter".into(),
            "--scopes".into(), "chat,workspace-request".into(),
        ],
    ).map_err(|message| CliError::runtime("credential_issuance_failed", message))?;
    let token = issued.get("token").and_then(Value::as_str)
        .ok_or_else(|| CliError::runtime("credential_issuance_failed", "Penny runtime host did not disclose the ACP client token"))?
        .to_string();
    let script = installed.root.join("scripts").join("penny-acp-agent.js");
    if !script.is_file() {
        let _ = runtime::invoke_host_with_args(&installed, "revoke-client", false, &["--client-id".into(), client_id]);
        return Err(CliError::runtime("acp_adapter_missing", format!("Penny ACP adapter is missing: {}", script.display())));
    }
    let status = ProcessCommand::new(&installed.node)
        .arg(&script)
        .current_dir(&installed.root)
        .env("PENNY_ACP_ENDPOINT", endpoint)
        .env("PENNY_ACP_CLIENT_TOKEN", token)
        .env("PENNY_ACP_CLIENT_ID", &client_id)
        .env("PENNY_ACP_MANAGED_CREDENTIAL", "1")
        .env("PENNY_ACP_CWD", invocation_cwd)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status();
    let revoke = runtime::invoke_host_with_args(&installed, "revoke-client", false, &["--client-id".into(), client_id]);
    let status = status.map_err(|error| CliError::runtime("acp_start_failed", format!("Could not start Penny ACP: {error}")))?;
    if let Err(message) = revoke {
        return Err(CliError::runtime("credential_revocation_failed", message));
    }
    if !status.success() {
        return Err(CliError::runtime("acp_adapter_failed", format!("Penny ACP exited with {status}")));
    }
    Ok(())
}

fn execute_mcp(profile: &str) -> Result<(), CliError> {
    let (installed, _, endpoint) = runtime_context(true)?;
    let client_id = generated_id("penny-mcp");
    let scopes = if matches!(profile, "read-only" | "memory" | "sessions" | "workspace") {
        "status,memory-read,chat,workspace-request"
    } else {
        "status"
    };
    let issued = runtime::invoke_host_with_args(
        &installed,
        "issue-client",
        false,
        &[
            "--client-id".into(), client_id.clone(),
            "--label".into(), format!("Penny MCP {profile} stdio adapter"),
            "--scopes".into(), scopes.into(),
        ],
    ).map_err(|message| CliError::runtime("credential_issuance_failed", message))?;
    let token = issued.get("token").and_then(Value::as_str)
        .ok_or_else(|| CliError::runtime("credential_issuance_failed", "Penny runtime host did not disclose the MCP client token"))?
        .to_string();
    let script = installed.root.join("scripts").join("penny-mcp-server.bundle.cjs");
    if !script.is_file() {
        let _ = runtime::invoke_host_with_args(&installed, "revoke-client", false, &["--client-id".into(), client_id]);
        return Err(CliError::runtime("mcp_adapter_missing", format!("Penny MCP adapter is missing: {}", script.display())));
    }
    let status = ProcessCommand::new(&installed.node)
        .arg(&script)
        .current_dir(&installed.root)
        .env("PENNY_MCP_ENDPOINT", endpoint)
        .env("PENNY_MCP_CLIENT_TOKEN", token)
        .env("PENNY_MCP_CLIENT_ID", &client_id)
        .env("PENNY_MCP_MANAGED_CREDENTIAL", "1")
        .env("PENNY_MCP_PROFILE", profile)
        .env("PENNY_MCP_PRODUCT_VERSION", VERSION)
        .env("PENNY_MCP_ENTRYPOINT", &script)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status();
    let revoke = runtime::invoke_host_with_args(&installed, "revoke-client", false, &["--client-id".into(), client_id]);
    let status = status.map_err(|error| CliError::runtime("mcp_start_failed", format!("Could not start Penny MCP: {error}")))?;
    if let Err(message) = revoke {
        return Err(CliError::runtime("credential_revocation_failed", message));
    }
    if !status.success() {
        return Err(CliError::runtime("mcp_adapter_failed", format!("Penny MCP exited with {status}")));
    }
    Ok(())
}

fn execute_mcp_config(host: &str, profile: &str) -> Result<(), CliError> {
    if host == "dsh" && profile != "read-only" {
        return Err(CliError::policy(
            "mcp_dsh_mutation_profile_refused",
            "DeepSeek Harness integration is read-only because its MCP bridge does not carry Penny's mutation approval flow",
        ));
    }
    let executable = env::current_exe()
        .and_then(|path| path.canonicalize())
        .map_err(|error| CliError::runtime("mcp_config_executable_unavailable", error.to_string()))?;
    let canonical = executable.to_string_lossy().to_string();
    #[cfg(windows)]
    let command = if let Some(value) = canonical.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{value}")
    } else {
        canonical.strip_prefix(r"\\?\").unwrap_or(&canonical).to_string()
    };
    #[cfg(not(windows))]
    let command = canonical;
    let server = json!({"command":command,"args":["mcp",profile],"env":{}});
    let output = match host {
        "cursor" => json!({"name":"pennyos","command":command,"args":["mcp",profile],"env":{}}),
        "dsh" => json!([{
            "insert":[{
                "id":"pennyos-mcp",
                "name":"@deepseek-ai/dsh-mcp-client",
                "config":{
                    "transport":"stdio",
                    "serverName":"pennyos",
                    "command":command,
                    "args":["mcp","read-only"],
                    "env":{},
                    "cwd":"",
                    "toolCallTimeoutMs":60000,
                    "failOnStartupError":true,
                    "reconnect":{
                        "enabled":true,
                        "initialDelayMs":1000,
                        "maxDelayMs":30000,
                        "maxAttempts":5
                    }
                }
            }]
        }]),
        _ => json!({"mcpServers":{"pennyos":server}}),
    };
    println!("{}", serde_json::to_string_pretty(&output).unwrap());
    Ok(())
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

fn request_raw_with_client(installed: &runtime::InstalledRuntime, endpoint: &str, method: &str, path: &str, body: Option<&Value>, timeout_ms: u64) -> Result<http::Response, CliError> {
    fn once(endpoint: &str, method: &str, path: &str, token: &str, body: Option<&Value>, timeout_ms: u64) -> Result<http::Response, CliError> {
        let response = http::request(endpoint, method, path, Some(token), body, timeout_ms).map_err(|message| CliError::runtime("transport_error", message))?;
        if let Some(protocol) = response.headers.get("x-penny-protocol-version") {
            if protocol != "penny.client.v1" { return Err(CliError::runtime("runtime_protocol_incompatible", format!("Penny returned unsupported protocol {protocol}"))); }
        }
        if !(200..300).contains(&response.status) {
            let value = http::json(&response).unwrap_or_else(|_| json!({"error":"Penny returned a non-JSON failure"}));
            return Err(public_http_error(&value, response.status));
        }
        Ok(response)
    }
    let token = client_token(installed)?;
    match once(endpoint, method, path, &token, body, timeout_ms) {
        Err(error) if stale_client_credential(&error) => once(endpoint, method, path, &bootstrap_client(installed)?, body, timeout_ms),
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

fn embedding_like_model(value: &str) -> bool {
    let normalized = value.to_ascii_lowercase();
    normalized.contains("embed") || normalized.contains("rerank")
}

fn probe_local_provider(base_url: &str, timeout_ms: u64) -> Option<Value> {
    let response = http::request(base_url, "GET", "/v1/models", None, None, timeout_ms).ok()?;
    if !(200..300).contains(&response.status) { return None; }
    let body = http::json(&response).ok()?;
    let rows = body.get("data").or_else(|| body.get("models")).and_then(Value::as_array)?;
    let models = rows.iter().filter_map(|item| {
        let id = item.as_str().or_else(|| item.get("id").or_else(|| item.get("model")).or_else(|| item.get("name")).and_then(Value::as_str))?.trim();
        if id.is_empty() { return None; }
        let owner = item.get("owned_by").and_then(Value::as_str).unwrap_or("");
        Some(json!({"id":id,"owner":owner,"role":if embedding_like_model(id) { "embedding" } else { "chat" }}))
    }).collect::<Vec<_>>();
    if models.is_empty() { return None; }
    let backend = if models.iter().any(|item| item.get("owner").and_then(Value::as_str).is_some_and(|owner| owner.to_ascii_lowercase().contains("llama"))) {
        "llama_cpp"
    } else if base_url.contains(":1234") {
        "lm_studio"
    } else {
        "openai_compatible"
    };
    let roles = models.iter().filter_map(|item| item.get("role").and_then(Value::as_str)).collect::<Vec<_>>();
    Some(json!({
        "baseUrl":base_url,
        "backend":backend,
        "runtimeLabel":match backend { "llama_cpp" => "llama.cpp", "lm_studio" => "LM Studio", _ => "OpenAI-compatible local runtime" },
        "models":models,
        "chatCapable":roles.iter().any(|role| *role == "chat"),
        "embeddingCapable":roles.iter().any(|role| *role == "embedding"),
    }))
}

fn discover_local_providers(timeout_ms: u64) -> Vec<Value> {
    [
        "http://127.0.0.1:1234/v1",
        "http://127.0.0.1:18080/v1",
        "http://127.0.0.1:18081/v1",
        "http://127.0.0.1:8080/v1",
    ].into_iter().filter_map(|endpoint| probe_local_provider(endpoint, timeout_ms.min(750))).collect()
}

fn local_provider_connect_hint(candidates: &[Value]) -> Option<String> {
    local_provider_connection_payload(candidates)?;
    Some("penny provider connect-local detected --force".into())
}

fn local_provider_connection_payload(candidates: &[Value]) -> Option<Value> {
    let chat = candidates.iter().find(|item| item.get("chatCapable").and_then(Value::as_bool) == Some(true))?;
    let chat_base = chat.get("baseUrl").and_then(Value::as_str)?;
    let backend = chat.get("backend").and_then(Value::as_str).unwrap_or("openai_compatible");
    let chat_model = chat.get("models").and_then(Value::as_array)?.iter().find(|model| model.get("role").and_then(Value::as_str) == Some("chat"))?.get("id").and_then(Value::as_str)?;
    let embed = candidates.iter().find(|item| item.get("embeddingCapable").and_then(Value::as_bool) == Some(true));
    let mut payload = json!({
        "baseUrl":chat_base,
        "backend":backend,
        "chatModel":chat_model,
        "toolModel":chat_model,
    });
    if let Some(embed) = embed {
        if let (Some(base), Some(model)) = (embed.get("baseUrl").and_then(Value::as_str), embed.get("models").and_then(Value::as_array).and_then(|models| models.iter().find(|model| model.get("role").and_then(Value::as_str) == Some("embedding"))).and_then(|model| model.get("id")).and_then(Value::as_str)) {
            payload["embedBaseUrl"] = Value::String(base.into());
            payload["embedModel"] = Value::String(model.into());
        }
    }
    Some(payload)
}

fn generated_id(prefix: &str) -> String {
    let millis = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    format!("{prefix}_{millis}_{}", std::process::id())
}

fn valid_session_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && value.chars().enumerate().all(|(index, ch)| ch.is_ascii_alphanumeric() || (index > 0 && matches!(ch, '.' | '_' | ':' | '-')))
}

fn compact_session_id(value: &str) -> String {
    if value.chars().count() <= 18 { return value.to_string(); }
    let tail = value.chars().rev().take(8).collect::<Vec<_>>().into_iter().rev().collect::<String>();
    format!("{}…{tail}", value.chars().take(7).collect::<String>())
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

fn execute_ask_with_token(cli: &args::Cli, prompt: &str, attachments: &[attachment::Attachment], endpoint: &str, token: &str) -> Result<(), CliError> {
    let (session_id, revision) = resolve_session(&endpoint, &token, cli)?;
    let idempotency = cli.idempotency_key.clone().unwrap_or_else(|| generated_id("idem"));
    let path = format!("/api/penny/sessions/{session_id}/turn");
    let mut payload = json!({
        "messages":[{"role":"user","content":prompt}],
        "expectedRevision":revision,
        "idempotencyKey":idempotency,
        "stream":false
    });
    attachment::apply_to_payload(attachments, &mut payload).map_err(CliError::invalid)?;
    if cli.output != OutputMode::Json {
        payload["stream"] = Value::Bool(true);
        let mut terminal_error: Option<CliError> = None;
        let mut turn_id = String::new();
        let status = http::stream_json_events(&endpoint, &path, &token, &payload, cli.timeout_ms, |kind, value| {
            if turn_id.is_empty() { turn_id = value.get("turnId").and_then(Value::as_str).unwrap_or("").to_string(); }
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
        if cli.verbose {
            eprintln!("Penny receipt · protocol penny.client.v1 · session {session_id} · turn {}", if turn_id.is_empty() { "unavailable" } else { &turn_id });
        }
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
    let attachments = cli.attachments.iter().map(|value| attachment::Attachment::load(value).map_err(CliError::invalid)).collect::<Result<Vec<_>, _>>()?;
    let (installed, _, endpoint) = runtime_context(true)?;
    let token = client_token(&installed)?;
    match execute_ask_with_token(cli, prompt, &attachments, &endpoint, &token) {
        Err(error) if stale_client_credential(&error) => {
            let replacement = bootstrap_client(&installed)?;
            execute_ask_with_token(cli, prompt, &attachments, &endpoint, &replacement)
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
        "compact" => {
            let state = result.pointer("/compaction/state").and_then(Value::as_str)
                .unwrap_or("complete");
            let count = result.pointer("/compaction/compactedTurnCount").and_then(Value::as_u64)
                .or_else(|| result.pointer("/receipt/compactedTurnCount").and_then(Value::as_u64))
                .unwrap_or(0);
            write_plain(io::stdout(), &UiEvent::Receipt {
                reaction: if state == "nothing-to-compact" {
                    "Nothing needed compacting — the transcript fits its window.".into()
                } else {
                    format!("Compacted {count} older turn(s) into a checkpoint summary.").into()
                },
                fact: format!("State: {state}. The raw transcript is retained in full; the checkpoint now drives context for upcoming turns."),
                receipt_id: "sessions.compact".into(),
            }).map_err(|error| CliError::runtime("output_error", error.to_string()))?
        }
        "usage" => {
            let raw = result.get("compaction").unwrap_or(result);
            println!("{}", serde_json::to_string_pretty(raw).unwrap());
        }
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
        "compact" => {
            let id = session_id(values)?;
            let trigger = if values.len() > 1 && !values[1].trim().is_empty() {
                values[1].trim().to_string()
            } else {
                "manual".to_string()
            };
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
            let revision = current.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
            request_with_client(&installed, &endpoint, "POST", &format!("/api/penny/sessions/{id}/compact"), Some(&json!({"trigger": trigger, "expectedRevision": revision})), cli.timeout_ms)?
        }
        "usage" => request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{}/compaction", session_id(values)?), None, cli.timeout_ms)?,
        "purge" => {
            require_force(cli, "penny sessions purge", "clear visible transcript only; canonical memory and advisory archive remain separate")?;
            let id = session_id(values)?;
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
            let revision = current.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
            request_with_client(&installed, &endpoint, "POST", &format!("/api/penny/sessions/{id}/purge"), Some(&json!({"expectedRevision":revision})), cli.timeout_ms)?
        }
        "delete" => {
            require_force(cli, "penny sessions delete", "delete the selected transcript; canonical memory and advisory archive remain separate")?;
            let id = session_id(values)?;
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{id}"), None, cli.timeout_ms)?;
            let revision = current.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
            request_with_client(&installed, &endpoint, "DELETE", &format!("/api/penny/sessions/{id}?revision={revision}"), None, cli.timeout_ms)?
        }
        other => return Err(CliError::invalid(format!("unsupported sessions action: {other}"))),
    };
    emit_session_result(cli, action, &result)
}

fn read_composer(cli: &args::Cli, pending: &mut VecDeque<crossterm::event::Event>, composer: &mut composer::Composer, attachment_count: usize) -> Result<composer::Outcome, CliError> {
    use crossterm::event;
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    loop {
        let hint = format!("{} · {attachment_count} attachment{}", composer.hint(), if attachment_count == 1 { "" } else { "s" });
        region.composer(composer.draft(), composer.mode_label(), &hint, &composer.summary(), cli.no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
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
    status: Value,
    local_candidates: Vec<Value>,
}

fn discover_chat(cli: &args::Cli) -> Result<ChatStartup, CliError> {
    let (installed, host, endpoint) = runtime_context(true)?;
    let mut token = client_token(&installed)?;
    let (active_session, _) = match resolve_session(&endpoint, &token, cli) {
        Err(error) if stale_client_credential(&error) => { token = bootstrap_client(&installed)?; resolve_session(&endpoint, &token, cli)? }
        result => result?,
    };
    let session_value = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{active_session}"), None, cli.timeout_ms)?;
    let status = request_json(&endpoint, "GET", "/api/penny/status", None, None, cli.timeout_ms)?;
    let readiness = status.pointer("/readiness/readinessState").and_then(Value::as_str).unwrap_or("unknown");
    let local_candidates = if matches!(readiness, "ready" | "model_ready") { Vec::new() } else { discover_local_providers(750) };
    Ok(ChatStartup { installed, host, endpoint, active_session, session_value, status, local_candidates })
}

fn await_chat_startup(cli: &args::Cli, receiver: &mpsc::Receiver<Result<ChatStartup, CliError>>, pending_input: &mut VecDeque<crossterm::event::Event>, composer: &mut composer::Composer, attachment_count: usize) -> Result<(ChatStartup, Option<composer::Outcome>), CliError> {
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
            let hint = format!("{} · {attachment_count} attachment{}", composer.hint(), if attachment_count == 1 { "" } else { "s" });
            region.composer(composer.draft(), composer.mode_label(), &hint, &composer.summary(), cli.no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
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
    failed: bool,
    text: String,
    turn_id: String,
    pending_input: VecDeque<crossterm::event::Event>,
    receipt: Value,
}

fn interactive_turn_failure(error: &CliError) -> UiEvent {
    let next_action = if error.retryable {
        "Your message is preserved. Use /retry when the provider is ready, or /status to inspect readiness."
    } else {
        "Your message is preserved. Use /status to inspect readiness or continue editing at the prompt."
    };
    UiEvent::Failure {
        reaction: "That turn didn't make it through.".into(),
        fact: format!("{} {next_action}", error.message),
        code: error.code.clone(),
        retryable: error.retryable,
    }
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

fn execute_interactive_turn(cli: &args::Cli, endpoint: &str, token: &str, session_id: &str, revision: u64, prompt: &str, retry_of: &str, attachments: &[attachment::Attachment]) -> Result<InteractiveTurn, CliError> {
    use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
    let idempotency = generated_id("idem");
    let mut payload = json!({
        "messages":[{"role":"user","content":prompt}],
        "expectedRevision":revision,
        "idempotencyKey":idempotency,
        "stream":true
    });
    attachment::apply_to_payload(attachments, &mut payload).map_err(CliError::invalid)?;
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
                match result {
                    Ok(status) if !(200..300).contains(&status) && terminal_error.is_none() => {
                        terminal_error = Some(CliError::runtime("runtime_http_error", format!("Penny returned HTTP {status}")));
                    }
                    Err(message) if terminal_error.is_none() => {
                        terminal_error = Some(CliError {
                            schema: "penny.cli.error.v1",
                            ok: false,
                            code: "stream_interrupted".into(),
                            message: "The reply stream was interrupted before Penny finished.".into(),
                            exit_code: EXIT_RETRYABLE_TRANSPORT,
                            retryable: true,
                        });
                        if cli.verbose { eprintln!("Penny stream receipt · {message}"); }
                    }
                    _ => {}
                }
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
    region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    let failed = terminal_error.is_some();
    if let Some(error) = terminal_error.as_ref() {
        println!();
        write_plain(io::stdout(), &interactive_turn_failure(error)).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    } else if cancelled {
        println!();
        write_plain(io::stdout(), &UiEvent::Receipt { reaction: "Stopped.".into(), fact: "The active turn was cancelled and no assistant completion was persisted.".into(), receipt_id: turn_id.clone() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    } else {
        println!();
        write_plain(io::stdout(), &UiEvent::PennyReply { text: text.clone(), receipt_id: turn_id.clone() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    }
    println!();
    io::stdout().flush().map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    if cli.verbose {
        eprintln!("Penny receipt · protocol penny.client.v1 · session {session_id} · turn {}", if turn_id.is_empty() { "unavailable" } else { &turn_id });
    }
    let receipt = json!({
        "schema":"penny.cli.receipt.v1",
        "turnId":turn_id,
        "cancelled":cancelled,
        "failed":failed,
        "terminalError":terminal_error.as_ref().map(|error| json!({"code":error.code,"retryable":error.retryable})),
        "text":text,
        "events":receipt_events
    });
    Ok(InteractiveTurn { cancelled, exit_requested, failed, text, turn_id, pending_input, receipt })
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

fn confirm_attachment_panel(value: &attachment::Attachment, no_color: bool) -> Result<bool, CliError> {
    use crossterm::event;
    let mut rows = value.rows();
    let fact_rows = rows.len();
    rows.push("Keep for the next turn".into());
    rows.push("Cancel without attaching".into());
    let mut selection = panel::Selection::new(2);
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    loop {
        region.panel("Attachment preview · current turn only", &rows, Some(fact_rows + selection.index()), no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
        match selection.handle(event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))?) {
            panel::Outcome::Stay => {},
            panel::Outcome::Close | panel::Outcome::Select(1) => {
                region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                return Ok(false);
            }
            panel::Outcome::Select(0) => {
                region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                return Ok(true);
            }
            panel::Outcome::Select(_) => {},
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

fn show_rows_panel(title: &str, rows: &[String], no_color: bool) -> Result<(), CliError> {
    use crossterm::event::{self, Event, KeyCode, KeyEventKind};
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    loop {
        region.panel(title, rows, None, no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
        let Event::Key(key) = event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))? else { continue; };
        if key.kind != KeyEventKind::Press && key.kind != KeyEventKind::Repeat { continue; }
        if matches!(key.code, KeyCode::Esc | KeyCode::Char('q') | KeyCode::Enter) {
            region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
            return Ok(());
        }
    }
}

fn pending_workspace_writes(installed: &runtime::InstalledRuntime, endpoint: &str, timeout_ms: u64) -> Result<Value, CliError> {
    request_with_client(installed, endpoint, "GET", "/api/penny/workspace-writes", None, timeout_ms)
}

fn resolve_pending_write<'a>(listed: &'a Value, id: Option<&str>) -> Result<&'a Value, CliError> {
    let pending = listed.get("pending").and_then(Value::as_array).ok_or_else(|| CliError::runtime("workspace_writes_invalid", "Penny returned no pending-write collection"))?;
    if pending.is_empty() { return Err(CliError::invalid("there are no pending workspace writes")); }
    match id {
        Some(requested) => pending.iter().find(|write| write.get("id").and_then(Value::as_str) == Some(requested)).ok_or_else(|| CliError::invalid(format!("pending workspace write {requested} was not found"))),
        None if pending.len() == 1 => Ok(&pending[0]),
        None => Err(CliError::invalid("more than one workspace write is pending; provide its ID")),
    }
}

fn one_time_scoped_request(installed: &runtime::InstalledRuntime, endpoint: &str, scope: &str, label: &str, method: &str, path: &str, body: Option<&Value>, timeout_ms: u64) -> Result<(Value, Value), CliError> {
    let client_id = generated_id("penny-native-cli-explicit-action");
    let issue_args = vec![
        "--client-id".to_string(), client_id.clone(),
        "--label".to_string(), format!("Penny native CLI explicit {label}"),
        "--scopes".to_string(), scope.to_string(),
    ];
    let issuance = runtime::invoke_host_with_args(installed, "issue-client", false, &issue_args)
        .map_err(|message| CliError::runtime("action_credential_issue_failed", message))?;
    let token = issuance.get("token").and_then(Value::as_str).ok_or_else(|| CliError::runtime("action_credential_issue_failed", "Penny runtime host did not disclose the one-time action token"))?;
    let action_result = request_json(endpoint, method, path, Some(token), body, timeout_ms);
    let revoke_args = vec!["--client-id".to_string(), client_id.clone()];
    let revocation = runtime::invoke_host_with_args(installed, "revoke-client", false, &revoke_args);
    match (action_result, revocation) {
        (Ok(result), Ok(revoked)) => Ok((result, json!({"clientId":client_id,"scopes":[scope],"oneTime":true,"revoked":true,"revocation":revoked}))),
        (Err(error), Ok(_)) => Err(error),
        (Ok(_), Err(message)) => Err(CliError::runtime("action_credential_revoke_failed_after_mutation", format!("The explicit {label} action completed, but its one-time credential could not be revoked: {message}"))),
        (Err(error), Err(_)) => Err(error),
    }
}

fn explicit_workspace_decision(installed: &runtime::InstalledRuntime, endpoint: &str, decision: &str, id: &str, timeout_ms: u64) -> Result<Value, CliError> {
    if !matches!(decision, "approve" | "deny") { return Err(CliError::invalid("workspace decision must be approve or deny")); }
    let (write, authorization) = one_time_scoped_request(installed, endpoint, "workspace-approve", decision, "POST", &format!("/api/penny/workspace-writes/{decision}"), Some(&json!({"id":id})), timeout_ms)?;
    Ok(json!({
        "schema":"penny.cli.workspace-write-decision.v1",
        "ok":true,
        "decision":decision,
        "writeId":id,
        "write":write.get("write").cloned().unwrap_or(write),
        "authorization":authorization
    }))
}

fn choose_workspace_write_panel(writes: &[Value], no_color: bool) -> Result<Option<String>, CliError> {
    use crossterm::event;
    if writes.is_empty() { return Ok(None); }
    let rows = writes.iter().map(|write| format!("{} · {} · {}", write.get("path").and_then(Value::as_str).unwrap_or("unknown target"), write.get("action").and_then(Value::as_str).unwrap_or("change"), write.get("id").and_then(Value::as_str).unwrap_or("?"))).collect::<Vec<_>>();
    let mut selection = panel::Selection::new(rows.len());
    let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
    loop {
        region.panel("Pending workspace writes", &rows, Some(selection.index()), no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
        match selection.handle(event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))?) {
            panel::Outcome::Stay => {}
            panel::Outcome::Close => { region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?; return Ok(None); }
            panel::Outcome::Select(index) => {
                let id = writes.get(index).and_then(|write| write.get("id")).and_then(Value::as_str).map(str::to_string);
                region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                return Ok(id);
            }
        }
    }
}

fn review_workspace_write_panel(write: &Value, no_color: bool) -> Result<Option<&'static str>, CliError> {
    use crossterm::event;
    let path = write.get("path").and_then(Value::as_str).unwrap_or("unknown target");
    let action = write.get("action").and_then(Value::as_str).unwrap_or("change");
    let operation = write.get("operation").and_then(Value::as_str).unwrap_or("workspace tool request");
    let rows = vec![
        format!("Action: {action}"),
        format!("Target: {path}"),
        format!("Effect: write {} bytes across {} lines", write.get("bytes").and_then(Value::as_u64).unwrap_or(0), write.get("lines").and_then(Value::as_u64).unwrap_or(0)),
        "Reversibility: modifies the working file; use version control or a backup to undo".into(),
        format!("Provenance: {operation} · pending ID {}", write.get("id").and_then(Value::as_str).unwrap_or("?")),
        "Details — print exact patch".into(),
        "Deny — discard this staged write".into(),
        "Approve — apply exactly this staged write".into(),
    ];
    let mut selection = panel::ApprovalSelection::new();
    loop {
        let mut region = InlineRegion::new().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
        region.panel("Workspace write approval · neutral default", &rows, Some(5 + selection.index()), no_color).map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
        match selection.handle(event::read().map_err(|error| CliError::runtime("terminal_input_failed", error.to_string()))?) {
            panel::ApprovalOutcome::Stay => {}
            panel::ApprovalOutcome::Close => { region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?; return Ok(None); }
            panel::ApprovalOutcome::Details => {
                region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?;
                println!("{}", write.get("patch").and_then(Value::as_str).unwrap_or("No patch preview is available."));
            }
            panel::ApprovalOutcome::Deny => { region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?; return Ok(Some("deny")); }
            panel::ApprovalOutcome::Approve => { region.finish().map_err(|error| CliError::runtime("terminal_render_failed", error.to_string()))?; return Ok(Some("approve")); }
        }
    }
}

fn interactive_workspace_writes(installed: &runtime::InstalledRuntime, endpoint: &str, cli: &args::Cli) -> Result<(), CliError> {
    let listed = pending_workspace_writes(installed, endpoint, cli.timeout_ms)?;
    let writes = listed.get("pending").and_then(Value::as_array).cloned().unwrap_or_default();
    if writes.is_empty() {
        write_plain(io::stdout(), &UiEvent::Failure { reaction: copy::select("no-result", "writes"), fact: "There are no pending workspace writes to review.".into(), code: "workspace_writes_empty".into(), retryable: false }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
        return Ok(());
    }
    let Some(id) = choose_workspace_write_panel(&writes, cli.no_color)? else { return Ok(()); };
    let write = resolve_pending_write(&listed, Some(&id))?;
    let Some(decision) = review_workspace_write_panel(write, cli.no_color)? else { return Ok(()); };
    let receipt = explicit_workspace_decision(installed, endpoint, decision, &id, cli.timeout_ms)?;
    write_plain(io::stdout(), &UiEvent::Receipt {
        reaction: if decision == "approve" { "Applied exactly that staged write.".into() } else { "Discarded that staged write.".into() },
        fact: format!("Decision: {decision}. Target: {}. One-time workspace-approve credential revoked. Receipt is available in scrollback.", write.get("path").and_then(Value::as_str).unwrap_or("unknown")),
        receipt_id: id,
    }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    println!("{}", serde_json::to_string_pretty(&receipt).unwrap());
    Ok(())
}

fn execute_writes(cli: &args::Cli, action: &str, id: Option<&str>) -> Result<(), CliError> {
    let (installed, _, endpoint) = runtime_context(true)?;
    let listed = pending_workspace_writes(&installed, &endpoint, cli.timeout_ms)?;
    let result = match action {
        "list" => json!({"schema":"penny.cli.workspace-writes.v1","ok":true,"count":listed.get("count"),"pending":listed.get("pending"),"directWritesEnabled":listed.get("directWritesEnabled")}),
        "show" => {
            let write = resolve_pending_write(&listed, id)?;
            json!({"schema":"penny.cli.workspace-write.v1","ok":true,"write":write})
        }
        "approve" | "deny" => {
            let write = resolve_pending_write(&listed, id)?;
            let write_id = write.get("id").and_then(Value::as_str).ok_or_else(|| CliError::runtime("workspace_writes_invalid", "Pending write has no ID"))?;
            explicit_workspace_decision(&installed, &endpoint, action, write_id, cli.timeout_ms)?
        }
        other => return Err(CliError::invalid(format!("unsupported writes action: {other}"))),
    };
    if cli.output == OutputMode::Human && action == "show" {
        println!("{}", result.pointer("/write/patch").and_then(Value::as_str).unwrap_or("No patch preview is available."));
    } else {
        println!("{}", if cli.output == OutputMode::Human { serde_json::to_string_pretty(&result).unwrap() } else { serde_json::to_string(&result).unwrap() });
    }
    Ok(())
}

fn require_force(cli: &args::Cli, action: &str, consequence: &str) -> Result<(), CliError> {
    if cli.force { return Ok(()); }
    Err(CliError::approval(format!("{action} requires --force to confirm: {consequence}")))
}

fn feature_session_id(cli: &args::Cli) -> Result<&str, CliError> {
    let id = cli.session.as_deref().unwrap_or("default");
    if !valid_session_id(id) { return Err(CliError::invalid("--session contains unsupported characters")); }
    Ok(id)
}

fn emit_feature_result(cli: &args::Cli, schema: &str, action: &str, result: Value, authorization: Option<Value>) {
    let output = json!({"schema":schema,"ok":true,"action":action,"result":result,"authorization":authorization});
    println!("{}", if cli.output == OutputMode::Human { serde_json::to_string_pretty(&output).unwrap() } else { serde_json::to_string(&output).unwrap() });
}

fn execute_memory(cli: &args::Cli, action: &str, values: &[String]) -> Result<(), CliError> {
    let (installed, _, endpoint) = runtime_context(true)?;
    let session_id = feature_session_id(cli)?;
    let session_query = format!("sessionId={session_id}");
    let (result, authorization) = match action {
        "inspect" => (request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/memory/inspector?{session_query}"), None, cli.timeout_ms)?, None),
        "export" => (request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/memory/export?{session_query}"), None, cli.timeout_ms)?, None),
        "add" => {
            require_force(cli, "penny memory add", "add explicit canonical memory for this session")?;
            let text = values.join(" ").trim().to_string();
            if text.is_empty() || text.len() > 4000 { return Err(CliError::invalid("memory add requires 1 to 4000 characters")); }
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/memory?{session_query}"), None, cli.timeout_ms)?;
            let mut memories = current.pointer("/memory/memories").and_then(Value::as_array).cloned().unwrap_or_default();
            memories.insert(0, json!({"text":text,"kind":"fact","source":"explicit-cli"}));
            let body = json!({"sessionId":session_id,"patch":{"memories":memories}});
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "memory-write", "memory-add", "PATCH", "/api/penny/memory", Some(&body), cli.timeout_ms)?;
            (value, Some(auth))
        }
        "remove" => {
            require_force(cli, "penny memory remove", "remove one explicit canonical memory item")?;
            let index = values.first().ok_or_else(|| CliError::invalid("memory remove requires a 1-based item number"))?.parse::<usize>().map_err(|_| CliError::invalid("memory remove requires a 1-based item number"))?;
            let current = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/memory?{session_query}"), None, cli.timeout_ms)?;
            let mut memories = current.pointer("/memory/memories").and_then(Value::as_array).cloned().unwrap_or_default();
            if index == 0 || index > memories.len() { return Err(CliError::invalid("memory item number is out of range")); }
            let removed = memories.remove(index - 1);
            let body = json!({"sessionId":session_id,"patch":{"memories":memories}});
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "memory-write", "memory-remove", "PATCH", "/api/penny/memory", Some(&body), cli.timeout_ms)?;
            (json!({"memory":value.get("memory"),"removed":removed,"authority":"explicit-canonical"}), Some(auth))
        }
        "review" if values.is_empty() => (request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/memory/inspector?{session_query}"), None, cli.timeout_ms)?, None),
        "review" => {
            require_force(cli, "penny memory review", "approve or reject one advisory promotion candidate")?;
            let decision = values.first().map(String::as_str).unwrap_or("");
            if !matches!(decision, "approve" | "reject") { return Err(CliError::invalid("memory review requires approve or reject")); }
            let id = values.get(1).ok_or_else(|| CliError::invalid("memory review requires a queue ID"))?;
            let body = json!({"sessionId":session_id,"queueId":id,"action":decision});
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "memory-write", "memory-review", "POST", "/api/penny/memory/review", Some(&body), cli.timeout_ms)?;
            (value, Some(auth))
        }
        "purge" => {
            require_force(cli, "penny memory purge", "delete the selected canonical/advisory memory layers")?;
            let target = values.first().map(String::as_str).ok_or_else(|| CliError::invalid("memory purge requires explicit, session, global, or all"))?;
            let body = match target {
                "explicit" => json!({"sessionId":session_id,"clearExplicit":true}),
                "session" => json!({"sessionId":session_id,"clearSessionArchive":true,"clearEmbeddings":true}),
                "global" => json!({"sessionId":session_id,"clearGlobalArchive":true,"clearEmbeddings":true}),
                "all" => json!({"sessionId":session_id,"clearExplicit":true,"clearSessionArchive":true,"clearGlobalArchive":true,"clearEmbeddings":true}),
                _ => return Err(CliError::invalid("memory purge requires explicit, session, global, or all")),
            };
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "memory-write", "memory-purge", "POST", "/api/penny/memory/purge", Some(&body), cli.timeout_ms)?;
            (value, Some(auth))
        }
        other => return Err(CliError::invalid(format!("unsupported memory action: {other}"))),
    };
    emit_feature_result(cli, "penny.cli.memory-result.v1", action, result, authorization);
    Ok(())
}

fn execute_web(cli: &args::Cli, action: &str, values: &[String]) -> Result<(), CliError> {
    if matches!(action, "search" | "read") {
        let query = values.join(" ").trim().to_string();
        if query.is_empty() { return Err(CliError::invalid(format!("web {action} requires a query or URL"))); }
        let prompt = if action == "search" {
            format!("Search the web for {query}\nOpen the top result, read the page, and return source citations plus a concise evidence receipt.")
        } else {
            format!("Read this web source:\n{query}\nReturn the direct source URL and an evidence receipt.")
        };
        return execute_ask(cli, &prompt);
    }
    let (installed, _, endpoint) = runtime_context(true)?;
    let (result, authorization) = match action {
        "status" => (request_with_client(&installed, &endpoint, "GET", "/api/penny/web-settings", None, cli.timeout_ms)?, None),
        "enable" | "disable" => {
            require_force(cli, &format!("penny web {action}"), "update Penny's persisted web settings and require a runtime restart")?;
            let mode = values.first().map(String::as_str).unwrap_or("model");
            if !matches!(mode, "model" | "direct") { return Err(CliError::invalid("web answer mode must be model or direct")); }
            let body = json!({"enabled":action == "enable","answerMode":mode});
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "settings", "web-settings", "POST", "/api/penny/web-settings", Some(&body), cli.timeout_ms)?;
            (value, Some(auth))
        }
        "mode" => {
            require_force(cli, "penny web mode", "update Penny's persisted web answer mode and require a runtime restart")?;
            let mode = values.first().map(String::as_str).ok_or_else(|| CliError::invalid("web mode requires model or direct"))?;
            if !matches!(mode, "model" | "direct") { return Err(CliError::invalid("web mode requires model or direct")); }
            let current = request_with_client(&installed, &endpoint, "GET", "/api/penny/web-settings", None, cli.timeout_ms)?;
            let enabled = current.get("pending").and_then(|value| value.get("enabled")).or_else(|| current.get("enabled")).and_then(Value::as_bool).unwrap_or(false);
            let body = json!({"enabled":enabled,"answerMode":mode});
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "settings", "web-settings", "POST", "/api/penny/web-settings", Some(&body), cli.timeout_ms)?;
            (value, Some(auth))
        }
        other => return Err(CliError::invalid(format!("unsupported web action: {other}"))),
    };
    emit_feature_result(cli, "penny.cli.web-result.v1", action, result, authorization);
    Ok(())
}

fn scalar_value(raw: &str) -> Value {
    match raw {
        "true" => Value::Bool(true),
        "false" => Value::Bool(false),
        _ => raw.parse::<f64>().ok().and_then(serde_json::Number::from_f64).map(Value::Number).unwrap_or_else(|| Value::String(raw.to_string())),
    }
}

fn key_value_body(values: &[String]) -> Result<Value, CliError> {
    let mut object = serde_json::Map::new();
    for value in values {
        let (key, raw) = value.split_once('=').ok_or_else(|| CliError::invalid("configuration values must use key=value"))?;
        if key.is_empty() || raw.is_empty() { return Err(CliError::invalid("configuration values must use non-empty key=value")); }
        object.insert(key.to_string(), scalar_value(raw));
    }
    Ok(Value::Object(object))
}

fn execute_voice(cli: &args::Cli, action: &str, values: &[String]) -> Result<(), CliError> {
    let (installed, _, endpoint) = runtime_context(true)?;
    match action {
        "status" => {
            let result = request_with_client(&installed, &endpoint, "GET", "/api/penny/voice/status", None, cli.timeout_ms)?;
            emit_feature_result(cli, "penny.cli.voice-result.v1", action, result, None);
        }
        "configure" => {
            require_force(cli, "penny voice configure", "persist local voice settings; ambient microphone capture remains disabled")?;
            let body = key_value_body(values)?;
            let (result, auth) = one_time_scoped_request(&installed, &endpoint, "settings", "voice-config", "POST", "/api/penny/voice/config", Some(&body), cli.timeout_ms)?;
            emit_feature_result(cli, "penny.cli.voice-result.v1", action, result, Some(auth));
        }
        "speak" => {
            let text = values.join(" ").trim().to_string();
            if text.is_empty() || text.len() > 8000 { return Err(CliError::invalid("voice speak requires 1 to 8000 characters")); }
            let destination = cli.destination.as_deref().ok_or_else(|| CliError::invalid("voice speak requires --out <PATH>; Penny never starts ambient microphone capture"))?;
            let path = std::path::PathBuf::from(destination);
            if path.exists() && !cli.force { return Err(CliError::approval("voice output already exists; use --force to confirm replacement")); }
            let response = request_raw_with_client(&installed, &endpoint, "POST", "/api/penny/voice/speech", Some(&json!({"text":text})), cli.timeout_ms)?;
            if response.body.len() > 20 * 1024 * 1024 { return Err(CliError::runtime("voice_output_too_large", "Penny voice output exceeded 20 MiB")); }
            if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) { fs::create_dir_all(parent).map_err(|error| CliError::runtime("voice_output_failed", error.to_string()))?; }
            fs::write(&path, &response.body).map_err(|error| CliError::runtime("voice_output_failed", error.to_string()))?;
            emit_feature_result(cli, "penny.cli.voice-result.v1", action, json!({"path":path,"bytes":response.body.len(),"contentType":response.headers.get("content-type"),"ambientMicrophoneCapture":false}), None);
        }
        other => return Err(CliError::invalid(format!("unsupported voice action: {other}"))),
    }
    Ok(())
}

fn execute_model(cli: &args::Cli, action: &str, values: &[String]) -> Result<(), CliError> {
    let (installed, _, endpoint) = runtime_context(true)?;
    let (result, authorization) = match action {
        "status" => (request_with_client(&installed, &endpoint, "GET", "/api/penny/lmstudio/status", None, cli.timeout_ms)?, None),
        "select" => {
            require_force(cli, "penny model select", "update Penny's runtime model preferences without loading or unloading a model")?;
            if values.len() % 2 != 0 || values.is_empty() { return Err(CliError::invalid("model select requires pairs such as chat <id>, tool <id>, embed <id>, or fallback enabled|disabled")); }
            let mut body = serde_json::Map::new();
            for pair in values.chunks(2) {
                match pair[0].as_str() {
                    "chat" => { body.insert("chatModel".into(), Value::String(pair[1].clone())); }
                    "tool" => { body.insert("toolModel".into(), Value::String(pair[1].clone())); }
                    "embed" => { body.insert("embedModel".into(), Value::String(pair[1].clone())); }
                    "fallback" if matches!(pair[1].as_str(), "enabled" | "disabled") => { body.insert("disableModelFallback".into(), Value::Bool(pair[1] == "disabled")); }
                    other => return Err(CliError::invalid(format!("unsupported model preference: {other}"))),
                };
            }
            let payload = Value::Object(body);
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "settings", "model-preference", "POST", "/api/penny/lmstudio/model", Some(&payload), cli.timeout_ms)?;
            (value, Some(auth))
        }
        other => return Err(CliError::invalid(format!("unsupported model action: {other}"))),
    };
    emit_feature_result(cli, "penny.cli.model-result.v1", action, result, authorization);
    Ok(())
}

fn execute_provider(cli: &args::Cli, action: &str, values: &[String]) -> Result<(), CliError> {
    if action == "detect-local" {
        if !values.is_empty() { return Err(CliError::invalid("penny provider detect-local does not accept configuration values")); }
        let candidates = discover_local_providers(cli.timeout_ms.min(750));
        let result = json!({
            "schema":"penny.cli.local-provider-discovery.v1",
            "ok":true,
            "probe":"GET /v1/models",
            "loopbackOnly":true,
            "modelLifecycleMutation":false,
            "candidates":candidates,
            "connectHint":local_provider_connect_hint(&candidates),
        });
        if cli.output == OutputMode::Human {
            write_plain(io::stdout(), &UiEvent::Receipt {
                reaction: if candidates.is_empty() { "No compatible local endpoint answered.".into() } else { "I found the local model stack.".into() },
                fact: format!("{} compatible loopback service{} detected by read-only HTTP probes; no model state changed.", candidates.len(), if candidates.len() == 1 { "" } else { "s" }),
                receipt_id: "provider.discovery".into(),
            }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
            println!("{}", serde_json::to_string_pretty(&result).unwrap());
        } else { println!("{}", serde_json::to_string(&result).unwrap()); }
        return Ok(());
    }
    let (installed, _, endpoint) = runtime_context(true)?;
    let (result, authorization) = match action {
        "status" => (request_with_client(&installed, &endpoint, "GET", "/api/penny/provider/status", None, cli.timeout_ms)?, None),
        "connect-openai" => {
            require_force(cli, "penny provider connect-openai", "send the supplied API key to the configured OpenAI endpoint and persist provider settings")?;
            if !cli.secret_stdin { return Err(CliError::approval("provider connect-openai requires --secret-stdin so the API key is not placed in command history")); }
            let mut secret = String::new();
            io::stdin().read_to_string(&mut secret).map_err(|error| CliError::runtime("secret_input_failed", error.to_string()))?;
            let secret = secret.trim();
            if secret.is_empty() || secret.len() > 4096 { return Err(CliError::invalid("redirected provider secret must contain 1 to 4096 characters")); }
            let mut body = key_value_body(values)?.as_object().cloned().unwrap_or_default();
            body.insert("apiKey".into(), Value::String(secret.to_string()));
            body.insert("acceptCloudDisclosure".into(), Value::Bool(true));
            let payload = Value::Object(body);
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "settings", "provider-connect", "POST", "/api/penny/provider/openai/connect", Some(&payload), cli.timeout_ms)?;
            (value, Some(auth))
        }
        "connect-local" => {
            require_force(cli, "penny provider connect-local", "persist a selected loopback OpenAI-compatible endpoint without loading, unloading, or switching any model")?;
            let payload = if values == ["detected"] {
                let candidates = discover_local_providers(cli.timeout_ms.min(750));
                local_provider_connection_payload(&candidates).ok_or_else(|| CliError::runtime("local_provider_not_found", "No compatible loopback chat model was detected"))?
            } else {
                key_value_body(values)?
            };
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "settings", "provider-local-connect", "POST", "/api/penny/provider/local/connect", Some(&payload), cli.timeout_ms)?;
            (value, Some(auth))
        }
        "reset-local" => {
            require_force(cli, "penny provider reset-local", "reset persisted local-provider settings without implicit model lifecycle changes")?;
            let payload = key_value_body(values)?;
            let (value, auth) = one_time_scoped_request(&installed, &endpoint, "settings", "provider-reset", "POST", "/api/penny/provider/local/reset", Some(&payload), cli.timeout_ms)?;
            (value, Some(auth))
        }
        other => return Err(CliError::invalid(format!("unsupported provider action: {other}"))),
    };
    emit_feature_result(cli, "penny.cli.provider-result.v1", action, result, authorization);
    Ok(())
}

fn print_interactive_help() -> Result<(), CliError> {
    write_plain(io::stdout(), &UiEvent::Receipt {
        reaction: copy::select("help", "interactive"),
        fact: "/status · /new [title] · /resume <id|last> · /sessions · /attach <path> · /attachments · /detach <n|all> · /retry · /details last · /portrait <mood> · /memory · /web · /voice · /writes · /help · /exit. F2 opens multiline; Ctrl+C cancels an active turn, then exits on a second press.".into(),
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

    let mut pending_attachments = cli.attachments.iter().map(|value| attachment::Attachment::load(value).map_err(CliError::invalid)).collect::<Result<Vec<_>, _>>()?;
    let mut attachment_probe = json!({});
    attachment::apply_to_payload(&pending_attachments, &mut attachment_probe).map_err(CliError::invalid)?;

    let startup_session = cli.session.as_deref().unwrap_or(if cli.new_session { "new" } else { "resolving" });
    if !cli.no_art && !cli.no_color && render::responsive_art_width(crossterm::terminal::size().map(|value| value.0).unwrap_or(80)).is_some() {
        portrait::write(io::stdout(), portrait::Mood::Calm).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
        println!();
    }
    write_plain(io::stdout(), &UiEvent::Startup { version: VERSION.into(), session: startup_session.into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    write_plain(io::stdout(), &UiEvent::Progress { reaction: copy::select("startup", startup_session), fact: "Runtime and model readiness are being resolved independently.".into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    let (startup_sender, startup_receiver) = mpsc::channel();
    let startup_cli = cli.clone();
    thread::spawn(move || { let _ = startup_sender.send(discover_chat(&startup_cli)); });
    let _terminal = InteractiveTerminal::enter().map_err(|error| CliError::runtime("terminal_setup_failed", error.to_string()))?;
    let mut pending_input = VecDeque::new();
    let mut composer_state = composer::Composer::new();
    let (startup, mut pending_outcome) = await_chat_startup(cli, &startup_receiver, &mut pending_input, &mut composer_state, pending_attachments.len())?;
    let ChatStartup { installed, host, endpoint, mut active_session, mut session_value, status, local_candidates } = startup;
    let boot = host.pointer("/manifest/bootId").and_then(Value::as_str).unwrap_or("unknown");
    let model_readiness = status.pointer("/readiness/readinessState").and_then(Value::as_str).unwrap_or("unknown");
    let session_title = session_value.pointer("/session/title").and_then(Value::as_str).filter(|value| !value.trim().is_empty()).unwrap_or("New conversation");
    let resolved_model = status.pointer("/readiness/resolvedModel").and_then(Value::as_str).filter(|value| !value.trim().is_empty());
    println!("  Conversation: {session_title} · {}", compact_session_id(&active_session));
    write_plain(io::stdout(), &UiEvent::Readiness {
        runtime: format!("ready ({})", compact_session_id(boot)),
        model: resolved_model.map(|model| format!("{model_readiness} · {model}")).unwrap_or_else(|| model_readiness.into()),
    }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    if !local_candidates.is_empty() && !matches!(model_readiness, "ready" | "model_ready") {
        let model_count = local_candidates.iter().filter_map(|candidate| candidate.get("models").and_then(Value::as_array)).map(Vec::len).sum::<usize>();
        let hint = local_provider_connect_hint(&local_candidates).unwrap_or_else(|| "Run penny provider detect-local for details.".into());
        write_plain(io::stdout(), &UiEvent::Failure {
            reaction: "I found the local stack; it just isn't connected to Penny yet.".into(),
            fact: format!("Detected {model_count} model{} across {} loopback service{}. No model was loaded, unloaded, or switched. To connect explicitly: {hint}", if model_count == 1 { "" } else { "s" }, local_candidates.len(), if local_candidates.len() == 1 { "" } else { "s" }),
            code: "local_provider_detected".into(),
            retryable: false,
        }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    }
    for message in session_value.pointer("/session/messages").and_then(Value::as_array).cloned().unwrap_or_default() {
        let text = message.get("content").and_then(Value::as_str).unwrap_or("").to_string();
        let event = if message.get("role").and_then(Value::as_str) == Some("assistant") { UiEvent::PennyMessage { text } } else { UiEvent::UserMessage { text } };
        println!();
        write_plain(io::stdout(), &event).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    }
    println!("\n  Enter sends · F2 multiline · /help commands · Ctrl+C cancels");
    if !pending_attachments.is_empty() {
        write_plain(io::stdout(), &UiEvent::Receipt { reaction: copy::select("attachment", "startup"), fact: format!("{} attachment{} staged for the next turn only; raw bytes will not be retained in the visible transcript.", pending_attachments.len(), if pending_attachments.len() == 1 { "" } else { "s" }), receipt_id: "attachments.pending".into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
    }
    let mut last_prompt = session_value.pointer("/session/messages").and_then(Value::as_array).and_then(|items| items.iter().rev().find(|item| item.get("role").and_then(Value::as_str) == Some("user"))).and_then(|item| item.get("content")).and_then(Value::as_str).unwrap_or("").to_string();
    let mut last_turn_id = session_value.pointer("/session/messages").and_then(Value::as_array).and_then(|items| items.iter().rev().find(|item| item.get("role").and_then(Value::as_str) == Some("user"))).and_then(|item| item.get("turnId")).and_then(Value::as_str).unwrap_or("").to_string();
    let mut latest_receipt: Option<Value> = None;

    loop {
        let outcome = if let Some(value) = pending_outcome.take() { value } else { read_composer(cli, &mut pending_input, &mut composer_state, pending_attachments.len())? };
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
                "/attach" => {
                    let path = trimmed.strip_prefix("/attach").unwrap_or("").trim();
                    let candidate = attachment::Attachment::load(path).map_err(CliError::invalid)?;
                    let mut proposed = pending_attachments.clone();
                    proposed.push(candidate.clone());
                    let mut probe = json!({});
                    attachment::apply_to_payload(&proposed, &mut probe).map_err(CliError::invalid)?;
                    if confirm_attachment_panel(&candidate, cli.no_color)? {
                        pending_attachments = proposed;
                        write_plain(io::stdout(), &UiEvent::Receipt { reaction: copy::select("attachment", &candidate.name), fact: format!("{} is staged for the next turn only. Pending attachments: {}.", candidate.name, pending_attachments.len()), receipt_id: "attachments.staged".into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
                    } else {
                        write_plain(io::stdout(), &UiEvent::Receipt { reaction: copy::select("no-result", "attachment-cancel"), fact: "Attachment preview closed without staging the file.".into(), receipt_id: "attachments.cancelled".into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
                    }
                }
                "/attachments" => {
                    if pending_attachments.is_empty() {
                        write_plain(io::stdout(), &UiEvent::Failure { reaction: copy::select("no-result", "attachments"), fact: "There are no files staged for the next turn.".into(), code: "attachments_empty".into(), retryable: false }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
                    } else {
                        let mut rows = pending_attachments.iter().enumerate().map(|(index, value)| format!("{}. {} · {} bytes · {}", index + 1, value.name, value.bytes, if value.kind == attachment::Kind::Image { "image" } else { "text/code" })).collect::<Vec<_>>();
                        rows.push("Retention: current turn only".into());
                        show_rows_panel("Pending attachments · current turn only", &rows, cli.no_color)?;
                    }
                }
                "/detach" => {
                    let requested = parts.next().unwrap_or("all");
                    if requested == "all" { pending_attachments.clear(); }
                    else {
                        let index = requested.parse::<usize>().map_err(|_| CliError::invalid("/detach requires a 1-based attachment number or all"))?;
                        if index == 0 || index > pending_attachments.len() { return Err(CliError::invalid("attachment number is out of range")); }
                        pending_attachments.remove(index - 1);
                    }
                    write_plain(io::stdout(), &UiEvent::Receipt { reaction: copy::select("attachment", "detach"), fact: format!("Pending attachment count: {}. No transcript or memory state changed.", pending_attachments.len()), receipt_id: "attachments.detached".into() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
                }
                "/portrait" => {
                    let mood_name = parts.next().unwrap_or("calm");
                    let mood = match mood_name {
                        "calm" => portrait::Mood::Calm,
                        "thinking" => portrait::Mood::Thinking,
                        "annoyed" => portrait::Mood::Annoyed,
                        "happy" => portrait::Mood::Happy,
                        "excited" => portrait::Mood::Excited,
                        "surprised" => portrait::Mood::Surprised,
                        "flirty" => portrait::Mood::Flirty,
                        "smug" => portrait::Mood::Smug,
                        _ => return Err(CliError::invalid("portrait mood must be calm, thinking, annoyed, happy, excited, surprised, flirty, or smug")),
                    };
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
                "/writes" => interactive_workspace_writes(&installed, &endpoint, cli)?,
                "/memory" => {
                    let value = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/memory/inspector?sessionId={active_session}"), None, cli.timeout_ms)?;
                    println!("{}", serde_json::to_string_pretty(&value).unwrap());
                }
                "/web" => {
                    let value = request_with_client(&installed, &endpoint, "GET", "/api/penny/web-settings", None, cli.timeout_ms)?;
                    println!("{}", serde_json::to_string_pretty(&value).unwrap());
                }
                "/voice" => {
                    let value = request_with_client(&installed, &endpoint, "GET", "/api/penny/voice/status", None, cli.timeout_ms)?;
                    println!("{}", serde_json::to_string_pretty(&value).unwrap());
                }
                "/retry" => {},
                _ => write_plain(io::stdout(), &UiEvent::Failure { reaction: "I don’t know that slash command.".into(), fact: "Use /help to list supported chat commands.".into(), code: "unknown_chat_command".into(), retryable: false }).map_err(|error| CliError::runtime("output_error", error.to_string()))?,
            }
            if command != "/retry" || last_prompt.is_empty() { continue; }
        }
        let (prompt, retry_of) = if trimmed == "/retry" { (last_prompt.clone(), last_turn_id.clone()) } else { (input, String::new()) };
        println!();
        write_plain(io::stdout(), &UiEvent::UserMessage { text: prompt.clone() }).map_err(|error| CliError::runtime("output_error", error.to_string()))?;
        session_value = request_with_client(&installed, &endpoint, "GET", &format!("/api/penny/sessions/{active_session}"), None, cli.timeout_ms)?;
        let revision = session_value.pointer("/session/revision").and_then(Value::as_u64).ok_or_else(|| CliError::runtime("session_response_invalid", "Session response has no revision"))?;
        let mut token = client_token(&installed)?;
        let turn = match execute_interactive_turn(cli, &endpoint, &token, &active_session, revision, &prompt, &retry_of, &pending_attachments) {
            Err(error) if stale_client_credential(&error) => { token = bootstrap_client(&installed)?; execute_interactive_turn(cli, &endpoint, &token, &active_session, revision, &prompt, &retry_of, &pending_attachments)? }
            result => result?,
        };
        pending_attachments.clear();
        if turn.exit_requested { break; }
        if !turn.cancelled { last_prompt = prompt; last_turn_id = turn.turn_id.clone(); }
        pending_input.extend(turn.pending_input);
        latest_receipt = Some(turn.receipt);
        let _ = turn.failed;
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

fn execute_doctor(cli: &args::Cli, action: &str) -> Result<(), CliError> {
    if !matches!(action, "status" | "bundle") {
        return Err(CliError::invalid(format!("unsupported doctor action: {action}")));
    }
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
    if action == "bundle" {
        let public_checks = checks.as_array().map(|items| items.iter().map(|check| json!({
            "name":check.get("name"),
            "ok":check.get("ok"),
            "state":check.get("state"),
            "expected":check.get("expected"),
            "actual":check.get("actual"),
            "initialized":check.get("initialized"),
            "protection":check.get("protection"),
        })).collect::<Vec<_>>()).unwrap_or_default();
        let bundle = json!({
            "schema":"penny.support-bundle.v1",
            "generatedAtUnixMs":SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis(),
            "productVersion":VERSION,
            "protocolVersion":if protocol.is_empty() { Value::Null } else { Value::String(protocol.to_string()) },
            "runtime":{
                "state":state,
                "managed":inspected.pointer("/manifest/managed").and_then(Value::as_bool),
                "loopback":endpoint.starts_with("http://127.0.0.1:") || endpoint.starts_with("http://localhost:") || endpoint.starts_with("http://[::1]:"),
                "bootIdPresent":inspected.pointer("/manifest/bootId").and_then(Value::as_str).is_some(),
            },
            "readiness":{
                "state":runtime_status.as_ref().and_then(|value| value.pointer("/readiness/readinessState")),
                "provider":runtime_status.as_ref().and_then(|value| value.pointer("/provider/activeProvider")).or_else(|| runtime_status.as_ref().and_then(|value| value.get("provider"))),
                "modelId":runtime_status.as_ref().and_then(|value| value.pointer("/readiness/resolvedModel")),
            },
            "checks":public_checks,
            "adapters":capabilities.as_ref().and_then(|value| value.get("features")).cloned().unwrap_or(Value::Null),
            "privacy":{
                "redacted":true,
                "contentIncluded":false,
                "pathsIncluded":false,
                "secretsIncluded":false,
                "excluded":["canonical memory","advisory archive","full transcripts","attachments","voice phrases/audio","private web/source content","provider secrets","absolute local paths","runtime log text"],
            },
        });
        if let Some(destination) = cli.destination.as_deref() {
            let path = std::path::PathBuf::from(destination);
            if path.exists() && !cli.force {
                return Err(CliError::approval(format!("doctor bundle destination already exists: {}. Re-run with --force to replace it", path.display())));
            }
            if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
                fs::create_dir_all(parent).map_err(|error| CliError::runtime("support_bundle_write_failed", error.to_string()))?;
            }
            fs::write(&path, format!("{}\n", serde_json::to_string_pretty(&bundle).unwrap()))
                .map_err(|error| CliError::runtime("support_bundle_write_failed", error.to_string()))?;
            let written = json!({"schema":"penny.cli.doctor-bundle.v1","ok":true,"preview":false,"destination":path,"bytes":fs::metadata(&path).map(|item| item.len()).unwrap_or(0),"privacy":bundle.get("privacy")});
            println!("{}", if cli.output == OutputMode::Human { serde_json::to_string_pretty(&written).unwrap() } else { serde_json::to_string(&written).unwrap() });
        } else {
            let preview = json!({"schema":"penny.cli.doctor-bundle.v1","ok":true,"preview":true,"wouldInclude":bundle,"destination":Value::Null});
            println!("{}", if cli.output == OutputMode::Human { serde_json::to_string_pretty(&preview).unwrap() } else { serde_json::to_string(&preview).unwrap() });
        }
        return Ok(());
    }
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
        Command::Help => {
            print!("{}", help().replace(
                "penny provider [status|connect-openai|reset-local]",
                "penny provider [status|detect-local|connect-local|connect-openai|reset-local]",
            ));
            Ok(())
        }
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
        Command::Doctor { action } => execute_doctor(cli, action),
        Command::Ask { prompt } => execute_ask(cli, prompt),
        Command::Sessions { action, values } => execute_sessions(cli, action, values),
        Command::Writes { action, id } => execute_writes(cli, action, id.as_deref()),
        Command::Memory { action, values } => execute_memory(cli, action, values),
        Command::Web { action, values } => execute_web(cli, action, values),
        Command::Voice { action, values } => execute_voice(cli, action, values),
        Command::Model { action, values } => execute_model(cli, action, values),
        Command::Provider { action, values } => execute_provider(cli, action, values),
        Command::Acp => execute_acp(),
        Command::Mcp { profile } => execute_mcp(profile),
        Command::McpConfig { host, profile } => execute_mcp_config(host, profile),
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

#[cfg(test)]
mod main_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn interactive_provider_failure_is_rendered_as_a_recoverable_turn_not_a_process_error() {
        let error = CliError {
            schema: "penny.cli.error.v1",
            ok: false,
            code: "provider_unavailable".into(),
            message: "The configured local model provider is unavailable.".into(),
            exit_code: EXIT_PROVIDER_UNAVAILABLE,
            retryable: true,
        };
        let event = interactive_turn_failure(&error);
        let lines = render::plain_lines(&event).join("\n");
        assert!(lines.contains("provider_unavailable"));
        assert!(lines.contains("Your message is preserved"));
        assert!(lines.contains("/retry"));
    }

    #[test]
    fn local_provider_probe_is_read_only_and_classifies_llama_cpp_models() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let worker = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0u8; 2048];
            let count = socket.read(&mut request).unwrap();
            let text = String::from_utf8_lossy(&request[..count]);
            assert!(text.starts_with("GET /v1/models HTTP/1.1"));
            let body = r#"{"data":[{"id":"qwen-local","owned_by":"llamacpp"}]}"#;
            socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).unwrap();
        });
        let candidate = probe_local_provider(&format!("http://127.0.0.1:{port}/v1"), 1000).unwrap();
        assert_eq!(candidate["backend"], "llama_cpp");
        assert_eq!(candidate["chatCapable"], true);
        assert_eq!(candidate["models"][0]["id"], "qwen-local");
        worker.join().unwrap();
    }

    #[test]
    fn connect_hint_pairs_a_chat_service_with_a_separate_embedding_service() {
        let candidates = vec![
            json!({"baseUrl":"http://127.0.0.1:18080/v1","backend":"llama_cpp","chatCapable":true,"embeddingCapable":false,"models":[{"id":"qwen","role":"chat"}]}),
            json!({"baseUrl":"http://127.0.0.1:18081/v1","backend":"llama_cpp","chatCapable":false,"embeddingCapable":true,"models":[{"id":"embeddinggemma","role":"embedding"}]}),
        ];
        let hint = local_provider_connect_hint(&candidates).unwrap();
        assert_eq!(hint, "penny provider connect-local detected --force");
        let payload = local_provider_connection_payload(&candidates).unwrap();
        assert_eq!(payload["baseUrl"], "http://127.0.0.1:18080/v1");
        assert_eq!(payload["embedBaseUrl"], "http://127.0.0.1:18081/v1");
    }
}
