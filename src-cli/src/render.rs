use crossterm::event::{DisableBracketedPaste, EnableBracketedPaste};
use crossterm::execute;
use ratatui::backend::CrosstermBackend;
use ratatui::layout::{Constraint, Direction, Layout};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{Block, Borders, Paragraph, Wrap};
use ratatui::{Terminal, TerminalOptions, Viewport};
use serde::Serialize;
use std::io::{self, IsTerminal, Write};
use unicode_width::UnicodeWidthStr;

pub const TERMINAL_INK: Color = Color::Rgb(5, 6, 8);
pub const TERMINAL_PAPER: Color = Color::Rgb(247, 240, 232);
pub const TERMINAL_MUTED: Color = Color::Rgb(153, 147, 144);
pub const PENNY_CROWN: Color = Color::Rgb(248, 118, 81);
pub const OPERATION_INFO: Color = Color::Rgb(134, 215, 243);
pub const OPERATION_FOCUS: Color = Color::Rgb(216, 180, 254);
pub const OPERATION_SUCCESS: Color = Color::Rgb(121, 201, 158);
pub const OPERATION_WARNING: Color = Color::Rgb(244, 211, 136);
pub const OPERATION_DANGER: Color = Color::Rgb(229, 107, 111);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum UiEvent {
    Startup { version: String, session: String },
    Readiness { runtime: String, model: String },
    UserMessage { text: String },
    PennyMessage { text: String },
    Progress { reaction: String, fact: String },
    Receipt { reaction: String, fact: String, receipt_id: String },
    Failure { reaction: String, fact: String, code: String, retryable: bool },
}

pub fn plain_lines(event: &UiEvent) -> Vec<String> {
    match event {
        UiEvent::Startup { version, session } => vec![format!("PENNY  CLI {version}"), format!("  Session: {session}")],
        UiEvent::Readiness { runtime, model } => vec![format!("  Runtime: {runtime}"), format!("  Model: {model}")],
        UiEvent::UserMessage { text } => vec![format!("YOU  {text}")],
        UiEvent::PennyMessage { text } => vec![format!("PENNY  {text}")],
        UiEvent::Progress { reaction, fact } => vec![format!("PENNY  {reaction}"), format!("  {fact}")],
        UiEvent::Receipt { reaction, fact, receipt_id } => vec![format!("PENNY  {reaction}"), format!("  {fact}  [{receipt_id}]")],
        UiEvent::Failure { reaction, fact, code, retryable } => vec![format!("PENNY  {reaction}"), format!("  {fact}  [{code}; retryable={retryable}]")],
    }
}

pub fn write_plain(mut out: impl Write, event: &UiEvent) -> io::Result<()> {
    for line in plain_lines(event) { writeln!(out, "{line}")?; }
    Ok(())
}

pub fn should_use_interactive(stdout_tty: bool, stdin_tty: bool) -> bool { stdout_tty && stdin_tty }

pub fn responsive_art_width(columns: u16) -> Option<u16> {
    if columns >= 100 { Some(18) } else { None }
}

pub fn bounded_live_height(event: &UiEvent, columns: u16) -> u16 {
    let width = usize::from(columns.max(20));
    let lines: usize = plain_lines(event).iter().map(|line| (line.width().max(1) + width - 1) / width).sum();
    (lines as u16).clamp(2, 9)
}

pub fn draw_live_event(event: &UiEvent, no_color: bool) -> io::Result<()> {
    let height = bounded_live_height(event, crossterm::terminal::size().map(|v| v.0).unwrap_or(80));
    let backend = CrosstermBackend::new(io::stdout());
    let mut terminal = Terminal::with_options(backend, TerminalOptions { viewport: Viewport::Inline(height) })?;
    terminal.draw(|frame| {
        let chunks = Layout::default().direction(Direction::Vertical).constraints([Constraint::Min(1)]).split(frame.area());
        let mut lines = Vec::new();
        for line in plain_lines(event) {
            let (label, rest) = line.split_once("  ").unwrap_or(("", line.as_str()));
            if label.is_empty() || no_color {
                lines.push(Line::raw(line));
            } else {
                let color = if label == "PENNY" { PENNY_CROWN } else { OPERATION_INFO };
                lines.push(Line::from(vec![Span::styled(label.to_string(), Style::default().fg(color).add_modifier(Modifier::BOLD)), Span::raw("  "), Span::styled(rest.to_string(), Style::default().fg(TERMINAL_PAPER))]));
            }
        }
        let block = match event {
            UiEvent::Failure { .. } => Block::default().borders(Borders::ALL).border_style(Style::default().fg(if no_color { Color::Reset } else { OPERATION_DANGER })),
            _ => Block::default(),
        };
        frame.render_widget(Paragraph::new(Text::from(lines)).block(block).wrap(Wrap { trim: false }), chunks[0]);
    })?;
    Ok(())
}

pub fn draw_composer(draft: &str, no_color: bool) -> io::Result<()> {
    let columns = crossterm::terminal::size().map(|value| value.0).unwrap_or(80);
    let width = usize::from(columns.saturating_sub(7).max(20));
    let visual_lines = draft.lines().map(|line| (line.width().max(1) + width - 1) / width).sum::<usize>().max(1);
    let height = (visual_lines as u16 + 2).clamp(3, 9);
    let backend = CrosstermBackend::new(io::stdout());
    let mut terminal = Terminal::with_options(backend, TerminalOptions { viewport: Viewport::Inline(height) })?;
    terminal.draw(|frame| {
        let color = if no_color { Color::Reset } else { OPERATION_FOCUS };
        let title = Line::from(vec![
            Span::styled("YOU", Style::default().fg(color).add_modifier(Modifier::BOLD)),
            Span::raw("  Enter sends · Shift+Enter adds a line"),
        ]);
        let text = if draft.is_empty() {
            Text::from(Line::styled("Type to Penny…", Style::default().fg(if no_color { Color::Reset } else { TERMINAL_MUTED })))
        } else {
            Text::from(draft.to_string())
        };
        frame.render_widget(Paragraph::new(text).block(Block::default().title(title).borders(Borders::TOP)).wrap(Wrap { trim: false }), frame.area());
    })?;
    Ok(())
}

pub struct InlineRegion {
    terminal: Terminal<CrosstermBackend<io::Stdout>>,
    finished: bool,
}

impl InlineRegion {
    pub fn new() -> io::Result<Self> {
        let backend = CrosstermBackend::new(io::stdout());
        let terminal = Terminal::with_options(backend, TerminalOptions { viewport: Viewport::Inline(9) })?;
        Ok(Self { terminal, finished: false })
    }

    pub fn event(&mut self, event: &UiEvent, no_color: bool) -> io::Result<()> {
        self.terminal.draw(|frame| {
            let chunks = Layout::default().direction(Direction::Vertical).constraints([Constraint::Min(1)]).split(frame.area());
            let mut lines = Vec::new();
            for line in plain_lines(event) {
                let (label, rest) = line.split_once("  ").unwrap_or(("", line.as_str()));
                if label.is_empty() || no_color {
                    lines.push(Line::raw(line));
                } else {
                    let color = if label == "PENNY" { PENNY_CROWN } else { OPERATION_INFO };
                    lines.push(Line::from(vec![
                        Span::styled(label.to_string(), Style::default().fg(color).add_modifier(Modifier::BOLD)),
                        Span::raw("  "),
                        Span::styled(rest.to_string(), Style::default().fg(TERMINAL_PAPER)),
                    ]));
                }
            }
            let block = match event {
                UiEvent::Failure { .. } => Block::default().borders(Borders::ALL).border_style(Style::default().fg(if no_color { Color::Reset } else { OPERATION_DANGER })),
                _ => Block::default(),
            };
            frame.render_widget(Paragraph::new(Text::from(lines)).block(block).wrap(Wrap { trim: false }), chunks[0]);
        })?;
        Ok(())
    }

    pub fn composer(&mut self, draft: &str, no_color: bool) -> io::Result<()> {
        self.terminal.draw(|frame| {
            let color = if no_color { Color::Reset } else { OPERATION_FOCUS };
            let title = Line::from(vec![
                Span::styled("YOU", Style::default().fg(color).add_modifier(Modifier::BOLD)),
                Span::raw("  Enter sends · Shift+Enter adds a line"),
            ]);
            let text = if draft.is_empty() {
                Text::from(Line::styled("Type to Penny…", Style::default().fg(if no_color { Color::Reset } else { TERMINAL_MUTED })))
            } else {
                Text::from(draft.to_string())
            };
            frame.render_widget(Paragraph::new(text).block(Block::default().title(title).borders(Borders::TOP)).wrap(Wrap { trim: false }), frame.area());
        })?;
        Ok(())
    }

    pub fn finish(&mut self) -> io::Result<()> {
        if !self.finished {
            self.terminal.clear()?;
            self.finished = true;
        }
        Ok(())
    }
}

impl Drop for InlineRegion {
    fn drop(&mut self) {
        let _ = self.finish();
    }
}

pub struct InteractiveTerminal;

impl InteractiveTerminal {
    pub fn enter() -> io::Result<Self> {
        crossterm::terminal::enable_raw_mode()?;
        if let Err(error) = execute!(io::stdout(), EnableBracketedPaste) {
            let _ = crossterm::terminal::disable_raw_mode();
            return Err(error);
        }
        Ok(Self)
    }
}

impl Drop for InteractiveTerminal {
    fn drop(&mut self) {
        let _ = execute!(io::stdout(), DisableBracketedPaste);
        let _ = crossterm::terminal::disable_raw_mode();
    }
}

pub fn stdout_is_terminal() -> bool { io::stdout().is_terminal() }
pub fn stdin_is_terminal() -> bool { io::stdin().is_terminal() }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirected_render_is_plain_and_deterministic() {
        let event = UiEvent::Receipt { reaction: "Got it.".into(), fact: "Saved 2 files.".into(), receipt_id: "rcpt_1".into() };
        let mut bytes = Vec::new();
        write_plain(&mut bytes, &event).unwrap();
        let output = String::from_utf8(bytes).unwrap();
        assert_eq!(output, "PENNY  Got it.\n  Saved 2 files.  [rcpt_1]\n");
        assert!(!output.contains('\u{1b}'));
    }

    #[test]
    fn narrow_layout_removes_portrait_before_semantics() {
        assert_eq!(responsive_art_width(120), Some(18));
        assert_eq!(responsive_art_width(80), None);
        assert_eq!(responsive_art_width(60), None);
    }

    #[test]
    fn live_region_is_bounded_under_long_unicode_text() {
        let event = UiEvent::Progress { reaction: "I’m on it.".into(), fact: "界".repeat(500) };
        assert_eq!(bounded_live_height(&event, 60), 9);
    }

    #[test]
    fn non_tty_never_uses_interactive_mode() {
        assert!(!should_use_interactive(false, true));
        assert!(!should_use_interactive(true, false));
        assert!(should_use_interactive(true, true));
    }
}
