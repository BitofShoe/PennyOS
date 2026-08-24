use std::ffi::OsString;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutputMode {
    Human,
    Json,
    JsonStream,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Chat,
    Ask { prompt: String },
    Status,
    Doctor { action: String },
    Sessions { action: String, values: Vec<String> },
    Writes { action: String, id: Option<String> },
    Memory { action: String, values: Vec<String> },
    Web { action: String, values: Vec<String> },
    Voice { action: String, values: Vec<String> },
    Model { action: String, values: Vec<String> },
    Provider { action: String, values: Vec<String> },
    Acp,
    Mcp { profile: String },
    McpConfig { host: String, profile: String },
    Runtime { action: String, force: bool },
    Path { action: String },
    Completion { shell: String },
    Version,
    Help,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cli {
    pub command: Command,
    pub output: OutputMode,
    pub no_color: bool,
    pub no_art: bool,
    pub verbose: bool,
    pub timeout_ms: u64,
    pub session: Option<String>,
    pub new_session: bool,
    pub idempotency_key: Option<String>,
    pub force: bool,
    pub attachments: Vec<String>,
    pub destination: Option<String>,
    pub secret_stdin: bool,
}

fn value(args: &[String], index: &mut usize, flag: &str) -> Result<String, String> {
    *index += 1;
    args.get(*index)
        .cloned()
        .ok_or_else(|| format!("{flag} requires a value"))
}

pub fn parse<I>(input: I) -> Result<Cli, String>
where
    I: IntoIterator<Item = OsString>,
{
    let args: Vec<String> = input
        .into_iter()
        .map(|value| value.to_string_lossy().to_string())
        .collect();
    let mut output = OutputMode::Human;
    let mut no_color = std::env::var_os("NO_COLOR").is_some();
    let mut no_art = false;
    let mut verbose = false;
    let mut timeout_ms = 1_800_000u64;
    let mut session = None;
    let mut new_session = false;
    let mut idempotency_key = None;
    let mut positional = Vec::new();
    let mut force = false;
    let mut attachments = Vec::new();
    let mut destination = None;
    let mut secret_stdin = false;
    let mut index = 0;
    while index < args.len() {
        let item = &args[index];
        match item.as_str() {
            "--json" => output = OutputMode::Json,
            "--json-stream" => output = OutputMode::JsonStream,
            "--no-color" => no_color = true,
            "--no-art" => no_art = true,
            "--verbose" | "-v" => verbose = true,
            "--new-session" => new_session = true,
            "--force" => force = true,
            "--timeout-ms" => {
                let raw = value(&args, &mut index, item)?;
                timeout_ms = raw.parse().map_err(|_| "--timeout-ms must be an integer".to_string())?;
            }
            "--session" => session = Some(value(&args, &mut index, item)?),
            "--idempotency-key" => idempotency_key = Some(value(&args, &mut index, item)?),
            "--attach" => attachments.push(value(&args, &mut index, item)?),
            "--out" => destination = Some(value(&args, &mut index, item)?),
            "--secret-stdin" => secret_stdin = true,
            "--version" | "-V" => positional.push("version".to_string()),
            "--help" | "-h" => positional.push("help".to_string()),
            _ if item.starts_with('-') => return Err(format!("unknown option: {item}")),
            _ => positional.push(item.clone()),
        }
        index += 1;
    }

    let command = match positional.first().map(String::as_str) {
        None | Some("chat") => Command::Chat,
        Some("ask") => {
            let prompt = positional[1..].join(" ").trim().to_string();
            if prompt.is_empty() { return Err("penny ask requires a prompt".to_string()); }
            Command::Ask { prompt }
        }
        Some("status") => Command::Status,
        Some("doctor") => Command::Doctor {
            action: positional.get(1).cloned().unwrap_or_else(|| "status".to_string()),
        },
        Some("sessions") => Command::Sessions {
            action: positional.get(1).cloned().unwrap_or_else(|| "list".to_string()),
            values: positional.get(2..).unwrap_or(&[]).to_vec(),
        },
        Some("writes") => Command::Writes {
            action: positional.get(1).cloned().unwrap_or_else(|| "list".to_string()),
            id: positional.get(2).cloned(),
        },
        Some("memory") => Command::Memory { action: positional.get(1).cloned().unwrap_or_else(|| "inspect".to_string()), values: positional.get(2..).unwrap_or(&[]).to_vec() },
        Some("web") => Command::Web { action: positional.get(1).cloned().unwrap_or_else(|| "status".to_string()), values: positional.get(2..).unwrap_or(&[]).to_vec() },
        Some("voice") => Command::Voice { action: positional.get(1).cloned().unwrap_or_else(|| "status".to_string()), values: positional.get(2..).unwrap_or(&[]).to_vec() },
        Some("model") => Command::Model { action: positional.get(1).cloned().unwrap_or_else(|| "status".to_string()), values: positional.get(2..).unwrap_or(&[]).to_vec() },
        Some("provider") => Command::Provider { action: positional.get(1).cloned().unwrap_or_else(|| "status".to_string()), values: positional.get(2..).unwrap_or(&[]).to_vec() },
        Some("acp") => {
            if positional.len() > 1 { return Err("penny acp does not accept positional arguments".to_string()); }
            Command::Acp
        }
        Some("mcp") => {
            if positional.len() > 2 { return Err("penny mcp accepts at most one profile".to_string()); }
            let profile = positional.get(1).cloned().unwrap_or_else(|| "read-only".to_string());
            if !matches!(profile.as_str(), "read-only" | "memory" | "sessions" | "workspace") {
                return Err("penny mcp profile must be read-only, memory, sessions, or workspace".to_string());
            }
            Command::Mcp { profile }
        }
        Some("mcp-config") => {
            if positional.len() > 3 { return Err("penny mcp-config accepts a host and optional profile".to_string()); }
            let host = positional.get(1).cloned().unwrap_or_else(|| "json".to_string());
            let profile = positional.get(2).cloned().unwrap_or_else(|| "read-only".to_string());
            if !matches!(host.as_str(), "json" | "claude" | "cursor" | "dsh") {
                return Err("penny mcp-config host must be json, claude, cursor, or dsh".to_string());
            }
            if !matches!(profile.as_str(), "read-only" | "memory" | "sessions" | "workspace") {
                return Err("penny mcp-config profile must be read-only, memory, sessions, or workspace".to_string());
            }
            Command::McpConfig { host, profile }
        }
        Some("runtime") => Command::Runtime {
            action: positional.get(1).cloned().unwrap_or_else(|| "status".to_string()),
            force,
        },
        Some("path") => Command::Path { action: positional.get(1).cloned().unwrap_or_else(|| "status".to_string()) },
        Some("completion") => Command::Completion {
            shell: positional.get(1).cloned().unwrap_or_else(|| "powershell".to_string()),
        },
        Some("version") => Command::Version,
        Some("help") => Command::Help,
        Some(other) => return Err(format!("unknown command: {other}")),
    };
    if new_session && session.is_some() {
        return Err("--new-session and --session cannot be used together".to_string());
    }
    Ok(Cli { command, output, no_color, no_art, verbose, timeout_ms, session, new_session, idempotency_key, force, attachments, destination, secret_stdin })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(values: &[&str]) -> Cli {
        parse(values.iter().map(OsString::from)).unwrap()
    }

    #[test]
    fn ask_and_machine_flags_are_order_independent() {
        let cli = parsed(&["--json", "--verbose", "ask", "hello", "Penny", "--session", "abc"]);
        assert_eq!(cli.output, OutputMode::Json);
        assert!(cli.verbose);
        assert_eq!(cli.session.as_deref(), Some("abc"));
        assert_eq!(cli.command, Command::Ask { prompt: "hello Penny".into() });
    }

    #[test]
    fn runtime_force_is_explicit() {
        let cli = parsed(&["runtime", "stop", "--force"]);
        assert_eq!(cli.command, Command::Runtime { action: "stop".into(), force: true });
    }

    #[test]
    fn path_registration_is_an_explicit_command() {
        assert_eq!(parsed(&["path"]).command, Command::Path { action: "status".into() });
        assert_eq!(parsed(&["path", "enable", "--json"]).command, Command::Path { action: "enable".into() });
    }

    #[test]
    fn doctor_bundle_keeps_preview_and_destination_explicit() {
        assert_eq!(parsed(&["doctor"]).command, Command::Doctor { action: "status".into() });
        let cli = parsed(&["doctor", "bundle", "--out", "support.json"]);
        assert_eq!(cli.command, Command::Doctor { action: "bundle".into() });
        assert_eq!(cli.destination.as_deref(), Some("support.json"));
    }

    #[test]
    fn attachments_are_repeatable_and_do_not_become_prompt_text() {
        let cli = parsed(&["ask", "inspect this", "--attach", "one.md", "--attach", "two.png", "--json"]);
        assert_eq!(cli.attachments, ["one.md", "two.png"]);
        assert_eq!(cli.command, Command::Ask { prompt: "inspect this".into() });
    }

    #[test]
    fn session_selection_is_unambiguous() {
        let error = parse(["--session", "one", "--new-session"].into_iter().map(OsString::from)).unwrap_err();
        assert!(error.contains("cannot"));
    }

    #[test]
    fn parity_commands_keep_action_values_and_sensitive_io_flags_explicit() {
        assert_eq!(parsed(&["memory", "add", "likes", "tea", "--force"]).command, Command::Memory { action: "add".into(), values: vec!["likes".into(), "tea".into()] });
        let voice = parsed(&["voice", "speak", "hello", "--out", "reply.wav"]);
        assert_eq!(voice.destination.as_deref(), Some("reply.wav"));
        let provider = parsed(&["provider", "connect-openai", "--secret-stdin", "--force"]);
        assert!(provider.secret_stdin);
    }

    #[test]
    fn acp_is_a_dedicated_stdio_transport_command() {
        assert_eq!(parsed(&["acp"]).command, Command::Acp);
        assert!(parse(["acp", "extra"].into_iter().map(OsString::from)).is_err());
    }

    #[test]
    fn mcp_defaults_read_only_and_profiles_are_explicit() {
        assert_eq!(parsed(&["mcp"]).command, Command::Mcp { profile: "read-only".into() });
        assert_eq!(parsed(&["mcp", "memory"]).command, Command::Mcp { profile: "memory".into() });
        assert_eq!(parsed(&["mcp-config", "cursor", "workspace"]).command, Command::McpConfig { host: "cursor".into(), profile: "workspace".into() });
        assert_eq!(parsed(&["mcp-config", "dsh", "read-only"]).command, Command::McpConfig { host: "dsh".into(), profile: "read-only".into() });
        assert!(parse(["mcp", "mutable"].into_iter().map(OsString::from)).is_err());
        assert!(parse(["mcp-config", "unknown"].into_iter().map(OsString::from)).is_err());
    }
}
