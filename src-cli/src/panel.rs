use crossterm::event::{Event, KeyCode, KeyEventKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome { Stay, Close, Select(usize) }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalOutcome { Stay, Close, Details, Deny, Approve }

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Selection { len: usize, index: usize }

impl Selection {
    pub fn new(len: usize) -> Self { Self { len, index: 0 } }
    pub fn index(&self) -> usize { self.index }
    pub fn handle(&mut self, event: Event) -> Outcome {
        let Event::Key(key) = event else { return Outcome::Stay; };
        if key.kind != KeyEventKind::Press && key.kind != KeyEventKind::Repeat { return Outcome::Stay; }
        match key.code {
            KeyCode::Esc | KeyCode::Char('q') => Outcome::Close,
            KeyCode::Up | KeyCode::Char('k') if self.len > 0 => { self.index = self.index.checked_sub(1).unwrap_or(self.len - 1); Outcome::Stay },
            KeyCode::Down | KeyCode::Char('j') if self.len > 0 => { self.index = (self.index + 1) % self.len; Outcome::Stay },
            KeyCode::Enter if self.len > 0 => Outcome::Select(self.index),
            _ => Outcome::Stay,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApprovalSelection { selection: Selection }

impl ApprovalSelection {
    pub fn new() -> Self { Self { selection: Selection::new(3) } }
    pub fn index(&self) -> usize { self.selection.index() }
    pub fn handle(&mut self, event: Event) -> ApprovalOutcome {
        match self.selection.handle(event) {
            Outcome::Stay => ApprovalOutcome::Stay,
            Outcome::Close => ApprovalOutcome::Close,
            Outcome::Select(0) => ApprovalOutcome::Details,
            Outcome::Select(1) => ApprovalOutcome::Deny,
            Outcome::Select(2) => ApprovalOutcome::Approve,
            Outcome::Select(_) => ApprovalOutcome::Stay,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crossterm::event::{KeyEvent, KeyEventState, KeyModifiers};
    fn key(code: KeyCode) -> Event { Event::Key(KeyEvent { code, modifiers: KeyModifiers::NONE, kind: KeyEventKind::Press, state: KeyEventState::NONE }) }

    #[test]
    fn session_panel_wraps_selects_and_escapes_without_mutation() {
        let mut selection = Selection::new(3);
        assert_eq!(selection.handle(key(KeyCode::Up)), Outcome::Stay);
        assert_eq!(selection.index(), 2);
        assert_eq!(selection.handle(key(KeyCode::Enter)), Outcome::Select(2));
        assert_eq!(selection.handle(key(KeyCode::Esc)), Outcome::Close);
    }

    #[test]
    fn approval_panel_starts_on_details_and_enter_cannot_approve() {
        let mut selection = ApprovalSelection::new();
        assert_eq!(selection.index(), 0);
        assert_eq!(selection.handle(key(KeyCode::Enter)), ApprovalOutcome::Details);
        assert_eq!(selection.handle(key(KeyCode::Down)), ApprovalOutcome::Stay);
        assert_eq!(selection.handle(key(KeyCode::Enter)), ApprovalOutcome::Deny);
        assert_eq!(selection.handle(key(KeyCode::Down)), ApprovalOutcome::Stay);
        assert_eq!(selection.handle(key(KeyCode::Enter)), ApprovalOutcome::Approve);
    }
}
