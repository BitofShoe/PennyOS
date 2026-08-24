use crossterm::event::{Event, KeyCode, KeyEventKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome { Stay, Close, Select(usize) }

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
}
