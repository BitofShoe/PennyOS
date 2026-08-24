use crossterm::queue;
use crossterm::style::{Color, ResetColor, SetBackgroundColor, SetForegroundColor};
use crate::render::{PENNY_CROWN, PENNY_MID, PENNY_SKIN, PENNY_TIP, PENNY_TIP_SHADOW, TERMINAL_INK, TERMINAL_PAPER};
use std::io::{self, Write};

pub const WIDTH: usize = 18;
pub const HEIGHT: usize = 14;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mood { Calm, Thinking, Annoyed, Happy, Excited, Surprised, Flirty, Smug }

// Hand-authored logical pixels. Each pair of rows becomes one upper-half-block terminal row.
// `.` is transparent and uses the active terminal background.
pub const CALM: [&str; HEIGHT] = [
    ".........O........",
    "......OOOOO.......",
    "...OOOOOOOOOOOO...",
    "..ORRRRRRRRRRRRO..",
    ".RRRRRRRRRRRRRRRR.",
    ".RRRRSSSSSSSSRRRR.",
    "RRRSSSSSSSSSSSSRRR",
    "RRSSKKSSSSSSKKSSRR",
    "RDSSKWPSSSSPWKSSDR",
    "MDSSKKSSSSSSKKSSDM",
    "MMSSSSSSKKSSSSSSMM",
    ".MSSSSSSSSSSSSSSM.",
    "..DDKKKSSSSKKKDD..",
    "...DKKKKDDKKKKD...",
];

pub const THINKING: [&str; HEIGHT] = [
    ".........O........",
    "......OOOOO.......",
    "...OOOOOOOOOOOO...",
    "..ORRRRRRRRRRRRO..",
    ".RRRRRRRRRRRRRRRR.",
    ".RRRRSSSSSSSSRRRR.",
    "RRRSSKKSSSSSSSSRRR",
    "RRSSSSSSSSSSKKSSRR",
    "RDSSKWPSSSSPWKSSDR",
    "MDSSKKSSSSSSKKSSDM",
    "MMSSSSSKKSSSSSSSMM",
    ".MSSSSSSSSSSSSSSM.",
    "..DDKKKSSSSKKKDD..",
    "...DKKKKDDKKKKD...",
];

pub const ANNOYED: [&str; HEIGHT] = [
    ".........O........",
    "......OOOOO.......",
    "...OOOOOOOOOOOO...",
    "..ORRRRRRRRRRRRO..",
    ".RRRRRRRRRRRRRRRR.",
    ".RRRRSSSSSSSSRRRR.",
    "RRRSSKSSSSSSSKSRRR",
    "RRSSKSKSSSSKSKSSRR",
    "RDSSKKPSSSSPKKSSDR",
    "MDSSKKSSSSSSKKSSDM",
    "MMSSSSKSSSSKSSSSMM",
    ".MSSSSSSKKSSSSSSM.",
    "..DDKKKSSSSKKKDD..",
    "...DKKKKDDKKKKD...",
];

// These five consumer-parity moods are separately drawn cell atlases. Their eye,
// brow, and mouth silhouettes change geometrically; none is a palette swap.
pub const HAPPY: [&str; HEIGHT] = [
    ".........O........",
    "......OOOOO.......",
    "...OOOOOOOOOOOO...",
    "..ORRRRRRRRRRRRO..",
    ".RRRRRRRRRRRRRRRR.",
    ".RRRRSSSSSSSSRRRR.",
    "RRRSSKSSSSSSKSSRRR",
    "RRSSKSKSSSSKSKSSRR",
    "RDSSSKSSSSSSKSSSDR",
    "MDSSSSSSSSSSSSSSDM",
    "MMSSSSKSSSSKSSSSMM",
    ".MSSSSSKKKKSSSSSM.",
    "..DDKKSSSSSSKKDD..",
    "...DKKKKDDKKKKD...",
];

pub const EXCITED: [&str; HEIGHT] = [
    ".........O........",
    "......OOOOO.......",
    "...OOOOOOOOOOOO...",
    "..ORRRRRRRRRRRRO..",
    ".RRRRRRRRRRRRRRRR.",
    ".RRRRSSSSSSSSRRRR.",
    "RRRSSKKSSSSKKSSRRR",
    "RRSSKWWKSSKWWKSSRR",
    "RDSSKPPKSSKPPKSSDR",
    "MDSSKKKSSSSKKKSSDM",
    "MMSSSSSKKKKSSSSSMM",
    ".MSSSSKWWWWKSSSSM.",
    "..DDKKKKKKKKKKDD..",
    "...DKKKKDDKKKKD...",
];

pub const SURPRISED: [&str; HEIGHT] = [
    ".........O........",
    "......OOOOO.......",
    "...OOOOOOOOOOOO...",
    "..ORRRRRRRRRRRRO..",
    ".RRRRRRRRRRRRRRRR.",
    ".RRRRSSSSSSSSRRRR.",
    "RRRSSKKSSSSKKSSRRR",
    "RRSSKWWKSSKWWKSSRR",
    "RDSSKPPKSSKPPKSSDR",
    "MDSSSKKSSSSKKSSSDM",
    "MMSSSSSSKKSSSSSSMM",
    ".MSSSSSKWWKSSSSSM.",
    "..DDKKSKKKKSKKDD..",
    "...DKKKKDDKKKKD...",
];

pub const FLIRTY: [&str; HEIGHT] = [
    ".........O........",
    "......OOOOO.......",
    "...OOOOOOOOOOOO...",
    "..ORRRRRRRRRRRRO..",
    ".RRRRRRRRRRRRRRRR.",
    ".RRRRSSSSSSSSRRRR.",
    "RRRSSKKSSSSSKSSRRR",
    "RRSSKSKSSSSKSKSSRR",
    "RDSSSKSSSSPWKSSSDR",
    "MDSSSSSSSSSKKSSSDM",
    "MMSSSSSSSSKSSSSSMM",
    ".MSSSSSKKKSSSSSSM.",
    "..DDKKSSSSKKKKDD..",
    "...DKKKKDDKKKKD...",
];

pub const SMUG: [&str; HEIGHT] = [
    ".........O........",
    "......OOOOO.......",
    "...OOOOOOOOOOOO...",
    "..ORRRRRRRRRRRRO..",
    ".RRRRRRRRRRRRRRRR.",
    ".RRRRSSSSSSSSRRRR.",
    "RRRSSKSSSSSSKKSRRR",
    "RRSSKSKSSSSKSKSSRR",
    "RDSSKWPSSSSSKSSSDR",
    "MDSSKKSSSSSSSSSSDM",
    "MMSSSSSSSSKSSSSSMM",
    ".MSSSSKKKKKSSSSSM.",
    "..DDKKSSSSSSKKDD..",
    "...DKKKKDDKKKKD...",
];

pub fn atlas(mood: Mood) -> &'static [&'static str; HEIGHT] {
    match mood {
        Mood::Calm => &CALM,
        Mood::Thinking => &THINKING,
        Mood::Annoyed => &ANNOYED,
        Mood::Happy => &HAPPY,
        Mood::Excited => &EXCITED,
        Mood::Surprised => &SURPRISED,
        Mood::Flirty => &FLIRTY,
        Mood::Smug => &SMUG,
    }
}

fn color(symbol: char) -> Option<Color> {
    fn terminal(value: ratatui::style::Color) -> Color {
        match value { ratatui::style::Color::Rgb(r, g, b) => Color::Rgb { r, g, b }, _ => Color::Reset }
    }
    match symbol {
        'O' => Some(terminal(PENNY_CROWN)),
        'R' => Some(terminal(PENNY_MID)),
        'M' => Some(terminal(PENNY_TIP)),
        'D' => Some(terminal(PENNY_TIP_SHADOW)),
        'S' => Some(terminal(PENNY_SKIN)),
        'K' => Some(terminal(TERMINAL_INK)),
        'W' => Some(terminal(TERMINAL_PAPER)),
        'P' => Some(terminal(PENNY_TIP)),
        _ => None,
    }
}

pub fn write(mut out: impl Write, mood: Mood) -> io::Result<()> {
    let pixels = atlas(mood);
    debug_assert!(pixels.iter().all(|row| row.chars().count() == WIDTH));
    for pair in pixels.chunks_exact(2) {
        for (top, bottom) in pair[0].chars().zip(pair[1].chars()) {
            match (color(top), color(bottom)) {
                (None, None) => { queue!(out, ResetColor)?; write!(out, " ")?; }
                (Some(foreground), None) => { queue!(out, SetForegroundColor(foreground), SetBackgroundColor(Color::Reset))?; write!(out, "▀")?; }
                (None, Some(foreground)) => { queue!(out, SetForegroundColor(foreground), SetBackgroundColor(Color::Reset))?; write!(out, "▄")?; }
                (Some(foreground), Some(background)) => { queue!(out, SetForegroundColor(foreground), SetBackgroundColor(background))?; write!(out, "▀")?; }
            }
        }
        queue!(out, ResetColor)?;
        writeln!(out)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn geometry(atlas: &[&str; HEIGHT]) -> BTreeSet<(usize, usize, char)> {
        atlas.iter().enumerate().flat_map(|(row, value)| value.chars().enumerate().filter_map(move |(column, symbol)| matches!(symbol, 'K' | 'W' | 'P').then_some((row, column, symbol)))).collect()
    }

    #[test]
    fn production_atlases_are_exactly_18_by_14_with_orange_cowlicks() {
        for mood in [Mood::Calm, Mood::Thinking, Mood::Annoyed, Mood::Happy, Mood::Excited, Mood::Surprised, Mood::Flirty, Mood::Smug] {
            let value = atlas(mood);
            assert_eq!(value.len(), HEIGHT);
            assert!(value.iter().all(|row| row.chars().count() == WIDTH));
            assert_eq!(value[0].chars().nth(9), Some('O'));
            assert!(value[..5].iter().flat_map(|row| row.chars()).filter(|symbol| *symbol == 'O').count() > 12);
        }
    }

    #[test]
    fn calm_thinking_and_annoyed_change_eye_brow_geometry_not_just_color() {
        let calm = geometry(&CALM);
        let thinking = geometry(&THINKING);
        let annoyed = geometry(&ANNOYED);
        assert!(calm.symmetric_difference(&thinking).count() >= 4);
        assert!(calm.symmetric_difference(&annoyed).count() >= 6);
        assert!(thinking.symmetric_difference(&annoyed).count() >= 6);
    }

    #[test]
    fn all_eight_moods_have_separately_authored_expression_geometry() {
        let moods = [Mood::Calm, Mood::Thinking, Mood::Annoyed, Mood::Happy, Mood::Excited, Mood::Surprised, Mood::Flirty, Mood::Smug];
        let geometries: Vec<_> = moods.into_iter().map(|mood| geometry(atlas(mood))).collect();
        for left in 0..geometries.len() {
            for right in (left + 1)..geometries.len() {
                assert_ne!(geometries[left], geometries[right], "moods {left} and {right} share expression geometry");
                assert!(geometries[left].symmetric_difference(&geometries[right]).count() >= 2, "moods {left} and {right} are not geometrically distinct enough");
            }
        }
    }

    #[test]
    fn terminal_renderer_emits_seven_rows_and_never_decodes_a_runtime_image() {
        let mut bytes = Vec::new();
        write(&mut bytes, Mood::Calm).unwrap();
        assert_eq!(bytes.iter().filter(|byte| **byte == b'\n').count(), 7);
        assert!(!String::from_utf8_lossy(&bytes).contains(".png"));
    }
}
