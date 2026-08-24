use crossterm::event::{DisableBracketedPaste, EnableBracketedPaste};
use crossterm::execute;
use ratatui::backend::CrosstermBackend;
use ratatui::layout::{Constraint, Direction, Layout, Rect};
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
pub const PENNY_MID: Color = Color::Rgb(206, 72, 73);
pub const PENNY_TIP: Color = Color::Rgb(167, 37, 73);
pub const PENNY_TIP_SHADOW: Color = Color::Rgb(62, 16, 36);
pub const PENNY_SKIN: Color = Color::Rgb(238, 181, 149);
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
    PennyReply { text: String, receipt_id: String },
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
        UiEvent::PennyReply { text, receipt_id } => vec![format!("PENNY  {text}"), format!("  Receipt: [{receipt_id}] · Ctrl+O or /details last")],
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
    if columns >= 72 { Some(18) } else { None }
}

pub fn bounded_live_height(event: &UiEvent, columns: u16) -> u16 {
    let width = usize::from(columns.max(20));
    let lines: usize = plain_lines(event).iter().map(|line| (line.width().max(1) + width - 1) / width).sum();
    (lines as u16).clamp(2, 9)
}

pub struct InlineRegion {
    terminal: Terminal<CrosstermBackend<io::Stdout>>,
    finished: bool,
}

impl InlineRegion {
    pub fn new() -> io::Result<Self> {
        let backend = CrosstermBackend::new(io::stdout());
        let terminal = Terminal::with_options(backend, TerminalOptions { viewport: Viewport::Inline(3) })?;
        Ok(Self { terminal, finished: false })
    }

    pub fn event(&mut self, event: &UiEvent, no_color: bool) -> io::Result<()> {
        let columns = crossterm::terminal::size().map(|value| value.0).unwrap_or(80);
        self.terminal.resize(Rect::new(0, 0, columns, bounded_live_height(event, columns)))?;
        self.terminal.draw(|frame| {
            let chunks = Layout::default().direction(Direction::Vertical).constraints([Constraint::Min(1)]).split(frame.area());
            let mut lines = Vec::new();
            let rest_color = match event { UiEvent::Receipt { .. } => OPERATION_SUCCESS, UiEvent::Failure { .. } => OPERATION_DANGER, _ => TERMINAL_PAPER };
            for line in plain_lines(event) {
                let (label, rest) = line.split_once("  ").unwrap_or(("", line.as_str()));
                if label.is_empty() || no_color {
                    lines.push(Line::raw(line));
                } else {
                    let color = if label == "PENNY" { PENNY_CROWN } else { OPERATION_INFO };
                    lines.push(Line::from(vec![
                        Span::styled(label.to_string(), Style::default().fg(color).add_modifier(Modifier::BOLD)),
                        Span::raw("  "),
                        Span::styled(rest.to_string(), Style::default().fg(rest_color)),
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

    pub fn composer(&mut self, draft: &str, mode: &str, hint: &str, summary: &str, no_color: bool) -> io::Result<()> {
        let columns = crossterm::terminal::size().map(|value| value.0).unwrap_or(80);
        let width = usize::from(columns.saturating_sub(4).max(20));
        let draft_lines = draft.lines().map(|line| (line.width().max(1) + width - 1) / width).sum::<usize>().max(1);
        let summary_lines = usize::from(!summary.is_empty());
        self.terminal.resize(Rect::new(0, 0, columns, (draft_lines + summary_lines + 2).clamp(3, 9) as u16))?;
        self.terminal.draw(|frame| {
            let color = if no_color { Color::Reset } else { OPERATION_FOCUS };
            let title = Line::from(vec![
                Span::styled("YOU", Style::default().fg(color).add_modifier(Modifier::BOLD)),
                Span::raw(format!("  {mode} · {hint}")),
            ]);
            let mut lines = Vec::new();
            if !summary.is_empty() { lines.push(Line::styled(summary.to_string(), Style::default().fg(if no_color { Color::Reset } else { OPERATION_WARNING }))); }
            if draft.is_empty() {
                lines.push(Line::styled("Type to Penny…", Style::default().fg(if no_color { Color::Reset } else { TERMINAL_MUTED })));
            } else {
                lines.extend(draft.lines().map(|line| Line::raw(line.to_string())));
                if draft.ends_with('\n') { lines.push(Line::raw("")); }
            }
            let text = if lines.is_empty() {
                Text::from(Line::styled("Type to Penny…", Style::default().fg(if no_color { Color::Reset } else { TERMINAL_MUTED })))
            } else {
                Text::from(lines)
            };
            frame.render_widget(Paragraph::new(text).block(Block::default().title(title).borders(Borders::TOP)).wrap(Wrap { trim: false }), frame.area());
        })?;
        Ok(())
    }

    pub fn panel(&mut self, title: &str, rows: &[String], selected: Option<usize>, no_color: bool) -> io::Result<()> {
        let columns = crossterm::terminal::size().map(|value| value.0).unwrap_or(80);
        let visible = rows.len().min(6);
        self.terminal.resize(Rect::new(0, 0, columns, (visible + 3).clamp(3, 9) as u16))?;
        self.terminal.draw(|frame| {
            let start = selected.map(|index| index.saturating_sub(5).min(rows.len().saturating_sub(6))).unwrap_or(0);
            let lines = rows.iter().enumerate().skip(start).take(6).map(|(index, row)| {
                let marker = if selected == Some(index) { "> " } else { "  " };
                let color = if selected == Some(index) && !no_color { OPERATION_FOCUS } else { TERMINAL_PAPER };
                Line::styled(format!("{marker}{row}"), Style::default().fg(color))
            }).chain(std::iter::once(Line::styled("  Enter selects · Esc closes", Style::default().fg(if no_color { Color::Reset } else { TERMINAL_MUTED })))).collect::<Vec<_>>();
            frame.render_widget(Paragraph::new(Text::from(lines)).block(Block::default().title(title).borders(Borders::ALL).border_style(Style::default().fg(if no_color { Color::Reset } else { OPERATION_FOCUS }))).wrap(Wrap { trim: false }), frame.area());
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
        assert_eq!(responsive_art_width(80), Some(18));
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
