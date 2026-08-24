use serde::Serialize;

pub const EXIT_SUCCESS: i32 = 0;
pub const EXIT_INVALID_INPUT: i32 = 2;
pub const EXIT_RUNTIME_UNAVAILABLE: i32 = 3;
pub const EXIT_APPROVAL_REQUIRED: i32 = 4;
pub const EXIT_PROVIDER_UNAVAILABLE: i32 = 5;
pub const EXIT_RETRYABLE_TRANSPORT: i32 = 6;
pub const EXIT_POLICY_REFUSAL: i32 = 7;
pub const EXIT_PARTIAL: i32 = 8;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliError {
    pub schema: &'static str,
    pub ok: bool,
    pub code: String,
    pub message: String,
    pub exit_code: i32,
    pub retryable: bool,
}

impl CliError {
    pub fn invalid(message: impl Into<String>) -> Self {
        Self { schema: "penny.cli.error.v1", ok: false, code: "invalid_input".into(), message: message.into(), exit_code: EXIT_INVALID_INPUT, retryable: false }
    }
    pub fn runtime(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self { schema: "penny.cli.error.v1", ok: false, code: code.into(), message: message.into(), exit_code: EXIT_RUNTIME_UNAVAILABLE, retryable: false }
    }
    pub fn approval(message: impl Into<String>) -> Self {
        Self { schema: "penny.cli.error.v1", ok: false, code: "approval_required".into(), message: message.into(), exit_code: EXIT_APPROVAL_REQUIRED, retryable: false }
    }
    pub fn policy(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self { schema: "penny.cli.error.v1", ok: false, code: code.into(), message: message.into(), exit_code: EXIT_POLICY_REFUSAL, retryable: false }
    }
}

pub fn exit_for_public_error(code: &str, retryable: bool) -> i32 {
    match code {
        "approval_required" | "pending_approval" => EXIT_APPROVAL_REQUIRED,
        "provider_unavailable" | "model_unavailable" => EXIT_PROVIDER_UNAVAILABLE,
        "client_token_invalid" | "client_token_revoked" | "insufficient_scope" | "policy_refusal" => EXIT_POLICY_REFUSAL,
        _ if retryable => EXIT_RETRYABLE_TRANSPORT,
        _ => EXIT_RUNTIME_UNAVAILABLE,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_error_families_are_stable() {
        assert_eq!(exit_for_public_error("approval_required", false), 4);
        assert_eq!(exit_for_public_error("provider_unavailable", false), 5);
        assert_eq!(exit_for_public_error("insufficient_scope", false), 7);
        assert_eq!(exit_for_public_error("transport_interrupted", true), 6);
        assert_eq!(CliError::approval("confirm").exit_code, 4);
        assert_eq!(CliError::policy("bounded", "refused").exit_code, 7);
    }
}
