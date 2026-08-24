use crossterm::event::{Event, KeyCode, KeyEventKind, KeyModifiers};

const MAX_DRAFT_BYTES: usize = 65_536;
const LARGE_PASTE_BYTES: usize = 1_024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode { Short, Multiline, Preview }

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Submit { text: String, allow_slash_command: bool },
    Details,
    Exit,
}

#[derive(Debug, Clone)]
pub struct Composer {
    draft: String,
    mode: Mode,
    contains_paste: bool,
    preview_reason: String,
}

pub fn append_bounded(target: &mut String, value: &str) {
    for ch in value.chars().filter(|ch| *ch != '\0') {
        if target.len() + ch.len_utf8() > MAX_DRAFT_BYTES { break; }
        target.push(ch);
    }
}

impl Composer {
    pub fn new() -> Self { Self { draft: String::new(), mode: Mode::Short, contains_paste: false, preview_reason: String::new() } }
    pub fn draft(&self) -> &str { &self.draft }
    #[cfg(test)]
    pub fn mode(&self) -> Mode { self.mode }
    pub fn mode_label(&self) -> &'static str { match self.mode { Mode::Short => "short", Mode::Multiline => "multiline", Mode::Preview => "send preview" } }
    pub fn hint(&self) -> &'static str {
        match self.mode {
            Mode::Short => "Enter sends · F2 opens multiline",
            Mode::Multiline => "Enter adds a line · Esc previews · Ctrl+Enter sends",
            Mode::Preview => "Enter sends · Esc edits · Ctrl+U cancels draft",
        }
    }
    pub fn summary(&self) -> String {
        if self.mode != Mode::Preview { return String::new(); }
        let lines = self.draft.lines().count().max(1);
        format!("Draft preview · {lines} line{} · {} bytes{}", if lines == 1 { "" } else { "s" }, self.draft.len(), if self.preview_reason.is_empty() { "" } else { " · paste held for confirmation" })
    }
    fn clear(&mut self) {
        self.draft.clear();
        self.mode = Mode::Short;
        self.contains_paste = false;
        self.preview_reason.clear();
    }
    fn submit(&mut self) -> Option<Outcome> {
        if self.draft.trim().is_empty() { return None; }
        let text = std::mem::take(&mut self.draft);
        let allow_slash_command = !self.contains_paste;
        self.clear();
        Some(Outcome::Submit { text, allow_slash_command })
    }
    pub fn handle(&mut self, event: Event) -> Option<Outcome> {
        match event {
            Event::Paste(value) => {
                self.contains_paste = true;
                append_bounded(&mut self.draft, &value);
                let multiline = value.contains('\n') || value.contains('\r');
                let slash_like = self.draft.trim_start().starts_with('/');
                if multiline || self.draft.len() > LARGE_PASTE_BYTES || slash_like {
                    self.mode = Mode::Preview;
                    self.preview_reason = if slash_like { "slash-like".into() } else if multiline { "multiline".into() } else { "large".into() };
                }
                None
            }
            Event::Key(key) if key.kind == KeyEventKind::Press || key.kind == KeyEventKind::Repeat => match key.code {
                KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => Some(Outcome::Exit),
                KeyCode::Char('d') if key.modifiers.contains(KeyModifiers::CONTROL) && self.draft.is_empty() => Some(Outcome::Exit),
                KeyCode::Char('o') if key.modifiers.contains(KeyModifiers::CONTROL) && self.draft.is_empty() => Some(Outcome::Details),
                KeyCode::Char('u') if key.modifiers.contains(KeyModifiers::CONTROL) && self.mode == Mode::Preview => { self.clear(); None },
                KeyCode::Char('j') if key.modifiers.contains(KeyModifiers::CONTROL) => { append_bounded(&mut self.draft, "\n"); self.mode = Mode::Multiline; None },
                KeyCode::Enter if key.modifiers.contains(KeyModifiers::CONTROL) && self.mode == Mode::Multiline => self.submit(),
                KeyCode::Enter if self.mode == Mode::Multiline => { append_bounded(&mut self.draft, "\n"); None },
                KeyCode::Enter if self.draft.trim() == "/multiline" && !self.contains_paste => { self.clear(); self.mode = Mode::Multiline; None },
                KeyCode::Enter => self.submit(),
                KeyCode::F(2) => { self.mode = if self.mode == Mode::Multiline { Mode::Preview } else { Mode::Multiline }; None },
                KeyCode::Esc if self.mode == Mode::Multiline => { self.mode = Mode::Preview; None },
                KeyCode::Esc if self.mode == Mode::Preview => { self.mode = Mode::Multiline; None },
                KeyCode::Esc if !self.draft.is_empty() => { self.mode = Mode::Preview; None },
                KeyCode::Backspace => { self.draft.pop(); None },
                KeyCode::Tab => { append_bounded(&mut self.draft, "    "); None },
                KeyCode::Char(ch) if !key.modifiers.contains(KeyModifiers::CONTROL) => { append_bounded(&mut self.draft, &ch.to_string()); None },
                _ => None,
            },
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crossterm::event::{KeyEvent, KeyEventState};

    fn key(code: KeyCode, modifiers: KeyModifiers) -> Event {
        Event::Key(KeyEvent { code, modifiers, kind: KeyEventKind::Press, state: KeyEventState::NONE })
    }

    #[test]
    fn short_input_sends_and_multiline_requires_preview_or_modified_enter() {
        let mut composer = Composer::new();
        composer.handle(key(KeyCode::Char('h'), KeyModifiers::NONE));
        assert_eq!(composer.handle(key(KeyCode::Enter, KeyModifiers::NONE)), Some(Outcome::Submit { text: "h".into(), allow_slash_command: true }));
        composer.handle(key(KeyCode::F(2), KeyModifiers::NONE));
        composer.handle(key(KeyCode::Char('a'), KeyModifiers::NONE));
        composer.handle(key(KeyCode::Enter, KeyModifiers::NONE));
        composer.handle(key(KeyCode::Char('b'), KeyModifiers::NONE));
        assert_eq!(composer.mode(), Mode::Multiline);
        composer.handle(key(KeyCode::Esc, KeyModifiers::NONE));
        assert_eq!(composer.mode(), Mode::Preview);
        assert_eq!(composer.handle(key(KeyCode::Enter, KeyModifiers::NONE)), Some(Outcome::Submit { text: "a\nb".into(), allow_slash_command: true }));
    }

    #[test]
    fn multiline_and_slash_like_paste_are_unsent_and_never_execute_as_commands() {
        let mut composer = Composer::new();
        composer.handle(Event::Paste("/exit\nnot a command\0".into()));
        assert_eq!(composer.mode(), Mode::Preview);
        assert_eq!(composer.summary(), "Draft preview · 2 lines · 19 bytes · paste held for confirmation");
        assert_eq!(composer.handle(key(KeyCode::Enter, KeyModifiers::NONE)), Some(Outcome::Submit { text: "/exit\nnot a command".into(), allow_slash_command: false }));
    }

    #[test]
    fn escape_never_discards_a_multiline_draft_and_preview_cancel_is_explicit() {
        let mut composer = Composer::new();
        composer.handle(Event::Paste("one\ntwo".into()));
        composer.handle(key(KeyCode::Esc, KeyModifiers::NONE));
        assert_eq!(composer.mode(), Mode::Multiline);
        assert_eq!(composer.draft(), "one\ntwo");
        composer.handle(key(KeyCode::Esc, KeyModifiers::NONE));
        composer.handle(key(KeyCode::Char('u'), KeyModifiers::CONTROL));
        assert_eq!(composer.mode(), Mode::Short);
        assert!(composer.draft().is_empty());
    }
}
