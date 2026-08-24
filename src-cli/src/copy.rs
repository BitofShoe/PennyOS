use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

const BANK_VERSION: &str = "penny.cli-copy.v1";

const STARTUP: &[&str] = &[
    "Hey. I’ve got the terminal.", "I’m here. Let’s make something good.", "All right. What are we getting into?",
    "Hi. I brought focus and a little mischief.", "Okay, I’m listening.", "Hey you. Where are we headed?",
    "Let’s pick up the thread.", "Good, you’re here.", "Let’s get our hands dirty.", "I’ve got a clean page and opinions.",
    "Hey. Tell me what matters.", "Okay. Let’s untangle it.", "I’m with you.", "Let’s do the careful version.",
    "Hi. What’s the shape of the problem?", "All right, captain. Point me at it.", "I brought the orange hair and the attention span.",
    "Let’s make this less annoying.", "Hey. We can take it one piece at a time.", "I’m here for the weird details.",
    "Okay. Start wherever it gets interesting.", "Let’s see what today is hiding.", "Hi. We’ve got room to think.",
    "Come on, then. Show me the knot.", "I’m here. Give me the honest version.",
];
const RESUME: &[&str] = &["Found our thread.", "Back to it.", "I remember where we left the page.", "There you are.", "Thread recovered; brain engaged.", "We can keep going from here.", "Same conversation, fresh attention.", "I’ve got the context in view.", "Right where we left it."];
const DEGRADED: &[&str] = &["That’s not the door I wanted.", "Mm. Something’s in the way.", "I hit a snag.", "That route is being difficult.", "Not ideal. I’m keeping this contained.", "I’m not going to bluff past that.", "That connection is giving me side-eye.", "I’ve stopped at the safe edge.", "Okay. This needs a cleaner route."];
const PROGRESS: &[&str] = &["I’m on it.", "Following the thread.", "One careful pass coming up.", "Let me trace that.", "I’m checking the seams.", "Working through it now.", "I’ve got the trail.", "Let me look under the floorboards.", "Staying with it."];
const TOOL: &[&str] = &["Checking that now.", "Let me get a closer look.", "I’m pulling the useful pieces together.", "Going to the source.", "Let me verify the sharp edges.", "I’m opening the right drawer.", "Time for the precise instrument.", "I’ll inspect it directly.", "Let me test that theory."];
const COMPLETION: &[&str] = &["Got it.", "There we go.", "That lands cleanly.", "Handled.", "Nice. That’s in place.", "Okay, that holds.", "Wrapped up neatly.", "That’s the shape I wanted.", "Good. We can stand on that."];
const NO_RESULT: &[&str] = &["Nothing useful surfaced.", "That drawer came up empty.", "No signal there yet.", "I didn’t find a trustworthy match.", "That trail goes cold here.", "No clean answer from that pass.", "I’m not seeing enough to claim it.", "That search didn’t earn a conclusion.", "No luck on that route."];
const RETRY: &[&str] = &["I can take another run at it.", "Let’s try that with a cleaner angle.", "I kept the thread; we can retry.", "That deserves another pass.", "I can re-enter from here.", "Let’s give it one disciplined retry.", "The draft is still with me.", "I can pick this back up safely.", "We have a sensible next attempt."];
const APPROVAL: &[&str] = &["Your call.", "I need your explicit say-so here.", "Pause point. You choose the move.", "I’m holding at the decision.", "This one belongs to you.", "No assumptions—I need a choice.", "I’ve staged the decision, not the action.", "Take a look before anything moves.", "I’m waiting at the safe line."];
const FAILURE: &[&str] = &["That didn’t hold.", "Nope. I’m not hiding the failure.", "That route broke cleanly.", "I stopped when it went wrong.", "That one fought back.", "I’ve kept the damage contained.", "Not the result we wanted.", "That attempt is done; the evidence stays.", "I’m annoyed, but I’m not guessing."];
const SESSION: &[&str] = &["Here are the conversations.", "I’ve got the thread list.", "Let’s choose the right trail.", "Your conversation shelf is open.", "I found the saved threads.", "Pick up whichever one matters.", "The session drawer is open.", "Here’s where the conversations live.", "We can switch threads cleanly."];
const ATTACHMENT: &[&str] = &["Let’s inspect what you brought.", "I’ve got the attachment in view.", "Holding this for your confirmation.", "Let’s check the payload before sending.", "I’m keeping the original intact.", "The preview is yours to approve.", "I’ve staged the content safely.", "Let’s verify the shape before it moves.", "Attachment noted; no surprises."];
const PANEL: &[&str] = &["Here’s the focused view.", "I’ve opened the detail layer.", "The exact view is in front of you.", "Let’s keep the decision contained here.", "This panel has the sharp details.", "I’ve brought the relevant controls forward.", "Here’s the temporary workspace.", "The focused panel is open.", "Everything else can stay quiet for a moment."];
const HELP: &[&str] = &["Here’s the map.", "Quick command tour.", "These are the useful doors.", "Here’s what I can take from the keyboard.", "Command compass, coming up.", "Let’s make the controls obvious.", "The shortcuts are right here.", "Here’s the typed route through Penny.", "A small map for the next move."];
const MEMORY: &[&str] = &["Let’s separate memory from transcript.", "I’ll keep the authority labels visible.", "Memory deserves a careful hand.", "Let’s inspect before changing anything.", "I’m keeping provenance in view.", "We’ll treat remembered facts deliberately.", "Let’s look at what Penny actually owns.", "No quiet memory tricks.", "We can handle this transparently."];
const WEB: &[&str] = &["Let’s check the outside world carefully.", "I’ll keep the sources attached.", "Time to verify beyond the room.", "Let’s follow the public trail.", "I’ll separate the page from the claim.", "We can check that against a source.", "Let’s see what the web can actually support.", "I’ll bring back receipts, not vibes.", "Opening a sourced route."];

const FAMILIES: &[(&str, &[&str])] = &[
    ("startup", STARTUP), ("resume", RESUME), ("degraded", DEGRADED), ("progress", PROGRESS),
    ("tool", TOOL), ("completion", COMPLETION), ("no-result", NO_RESULT), ("retry", RETRY),
    ("approval", APPROVAL), ("failure", FAILURE), ("session", SESSION), ("attachment", ATTACHMENT),
    ("panel", PANEL), ("help", HELP), ("memory", MEMORY), ("web", WEB),
];

// This is the production coverage matrix, kept beside the authored data so a
// newly added surface cannot claim parity without naming its reviewed family.
#[cfg(test)]
const COVERAGE_MATRIX: &[(&str, &[&str])] = &[
    ("startup-and-readiness", &["startup", "resume", "degraded"]),
    ("work-and-tools", &["progress", "tool"]),
    ("completion-and-recovery", &["completion", "no-result", "retry"]),
    ("approval-and-failure", &["approval", "failure"]),
    ("session-and-surfaces", &["session", "attachment", "panel", "help", "memory", "web"]),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Preferences {
    schema: String,
    bank_version: String,
    event_counter: u64,
    launch_history: Vec<usize>,
    family_history: BTreeMap<String, Vec<usize>>,
    family_cycle: BTreeMap<String, Vec<usize>>,
}

impl Default for Preferences {
    fn default() -> Self { Self { schema: "penny.cli-preferences.v1".into(), bank_version: BANK_VERSION.into(), event_counter: 0, launch_history: Vec::new(), family_history: BTreeMap::new(), family_cycle: BTreeMap::new() } }
}

fn variants(family: &str) -> &'static [&'static str] { FAMILIES.iter().find(|(name, _)| *name == family).map(|(_, values)| *values).unwrap_or(COMPLETION) }

fn stable_index(seed: &str, counter: u64, length: usize) -> usize {
    let hash = seed.bytes().fold(counter.wrapping_mul(1_099_511_628_211), |value, byte| value.wrapping_mul(16_777_619) ^ u64::from(byte));
    (hash as usize) % length.max(1)
}

fn select_from(preferences: &mut Preferences, family: &str, seed: &str) -> &'static str {
    let pool = variants(family);
    preferences.event_counter = preferences.event_counter.wrapping_add(1);
    let history_limit = if family == "startup" { 20 } else { 8 };
    let history = if family == "startup" { &mut preferences.launch_history } else { preferences.family_history.entry(family.into()).or_default() };
    let cycle = preferences.family_cycle.entry(family.into()).or_default();
    let mut eligible: Vec<usize> = (0..pool.len()).filter(|index| !history.contains(index) && !cycle.contains(index)).collect();
    if eligible.is_empty() { cycle.clear(); eligible = (0..pool.len()).filter(|index| !history.contains(index)).collect(); }
    if eligible.is_empty() { eligible = (0..pool.len()).collect(); }
    let selected = eligible[stable_index(&format!("{family}:{seed}"), preferences.event_counter, eligible.len())];
    cycle.push(selected);
    history.push(selected);
    if history.len() > history_limit { history.drain(..history.len() - history_limit); }
    pool[selected]
}

pub fn default_path() -> PathBuf {
    if let Some(value) = env::var_os("PENNY_CLI_PREFERENCES_FILE") { return PathBuf::from(value); }
    if let Some(value) = env::var_os("PENNY_CONFIG_DIR") { return PathBuf::from(value).join("penny-cli-preferences.json"); }
    if cfg!(windows) { return PathBuf::from(env::var_os("APPDATA").unwrap_or_else(|| ".".into())).join("com.bitofshoe.pennyos").join("penny-cli-preferences.json"); }
    PathBuf::from(env::var_os("XDG_CONFIG_HOME").unwrap_or_else(|| ".".into())).join("pennyos").join("cli-preferences.json")
}

fn load(path: &Path) -> Preferences {
    let Ok(bytes) = fs::read(path) else { return Preferences::default(); };
    let Ok(value) = serde_json::from_slice::<Preferences>(&bytes) else { return Preferences::default(); };
    if value.schema != "penny.cli-preferences.v1" || value.bank_version != BANK_VERSION { Preferences::default() } else { value }
}

fn save(path: &Path, value: &Preferences) -> Result<(), String> {
    if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
    let temporary = path.with_extension(format!("tmp-{}", std::process::id()));
    fs::write(&temporary, serde_json::to_vec_pretty(value).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
    fs::rename(&temporary, path).map_err(|error| error.to_string())
}

pub fn select(family: &str, seed: &str) -> String {
    let path = default_path();
    let mut preferences = load(&path);
    let selected = select_from(&mut preferences, family, seed).to_string();
    let _ = save(&path, &preferences);
    selected
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn bank_has_at_least_160_separate_fact_free_reactions() {
        assert!(FAMILIES.iter().map(|(_, values)| values.len()).sum::<usize>() >= 160);
        for (_, values) in FAMILIES { assert!(values.iter().all(|value| value.len() <= 72)); assert!(values.iter().all(|value| !value.contains('/') && !value.contains('\\'))); }
    }

    #[test]
    fn coverage_matrix_names_every_family_exactly_once() {
        let expected: BTreeSet<&str> = FAMILIES.iter().map(|(family, _)| *family).collect();
        let covered: Vec<&str> = COVERAGE_MATRIX.iter().flat_map(|(_, families)| families.iter().copied()).collect();
        assert_eq!(covered.iter().copied().collect::<BTreeSet<_>>(), expected);
        assert_eq!(covered.len(), expected.len(), "a family appears in more than one coverage row");
        assert!(COVERAGE_MATRIX.iter().all(|(_, families)| !families.is_empty()));
    }

    #[test]
    fn each_family_exhausts_its_pool_before_repeating() {
        for (family, values) in FAMILIES {
            let mut preferences = Preferences::default();
            let selected: BTreeSet<&str> = (0..values.len()).map(|index| select_from(&mut preferences, family, &format!("session-{index}"))).collect();
            assert_eq!(selected.len(), values.len(), "{family}");
        }
    }

    #[test]
    fn startup_avoids_last_twenty_and_event_families_avoid_last_eight() {
        let mut preferences = Preferences::default();
        let startup: Vec<&str> = (0..21).map(|index| select_from(&mut preferences, "startup", &index.to_string())).collect();
        assert_eq!(startup.iter().collect::<BTreeSet<_>>().len(), 21);
        let progress: Vec<&str> = (0..9).map(|index| select_from(&mut preferences, "progress", &index.to_string())).collect();
        assert_eq!(progress.iter().collect::<BTreeSet<_>>().len(), 9);
    }
}
