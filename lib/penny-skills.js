'use strict';

// How-tos Penny keeps for herself: one folder per skill with a SKILL.md, the same format
// other agents use, so a skill folder made elsewhere can be dropped in.

const fs = require('node:fs');
const path = require('node:path');
const { words } = require('./penny-past-chats');

const MOST_LISTED = 40;
const MOST_TEXT = 12_000;
const NEEDED_STEPS = 4;

const SKILL_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'use_skill',
      description: 'Read one of your saved skills before doing that kind of work. Your skills are listed in your instructions.',
      parameters: { type: 'object', properties: { name: { type: 'string', description: 'The skill, by name.' } }, required: ['name'], additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_skill',
      description: 'Save how to do something as a skill, when the user asks you to remember how to do it or to make a skill. Saving under a name you already have replaces it.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Two to five words.' },
          when: { type: 'string', description: 'One sentence: when to use it.' },
          steps: { type: 'string', description: 'The steps, with the exact commands, folders and settings that worked, and what to avoid.' },
        },
        required: ['name', 'when', 'steps'],
        additionalProperties: false,
      },
    },
  },
];

const oneLine = (value, most) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, most);
const slugOf = (name) => oneLine(name, 60).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
const asksToKeepHowTo = (text = '') => /\b(?:remember|save|learn|note|keep) (?:how (?:to|we|you|i)\b|the steps|these steps|this (?:process|workflow)|that (?:process|workflow))|\b(?:make|save|keep) (?:this|that|it|a|an)?\s*(?:as )?(?:a |an |new )*skill\b/i.test(text) && !/\b(?:do|did|can) you (?:still )?remember\b/i.test(text);
const asksForSkill = (text = '') => /\bskills?\b/i.test(text) || asksToKeepHowTo(text);

function readSkill(folder, id) {
  try {
    const file = path.join(folder, id, 'SKILL.md');
    const text = fs.readFileSync(file, 'utf8').slice(0, MOST_TEXT * 2);
    const head = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    const field = (name) => oneLine(head?.[1].match(new RegExp(`^${name}:\\s*(.+)$`, 'mi'))?.[1].replace(/^(["'])(.*)\1$/, '$2'), 300);
    return { id, name: field('name') || id, when: field('description'), madeBy: field('made-by'), steps: text.slice(head?.[0].length || 0).trim().slice(0, MOST_TEXT), savedAt: fs.statSync(file).mtimeMs };
  } catch { return null; }
}

const REVIEW = `You are Penny's memory for how-tos. Below is work she just finished with tools. Decide whether she would do this KIND of work again and would save time knowing how.
Save only what is reusable: the order that worked, exact commands, folders and settings, and what failed first. Leave out one-off details and anything private.
Usually the answer is {}. If it is worth keeping, answer with JSON only: {"name": "two to five words", "when": "one sentence: when to use it", "steps": "numbered steps, each on its own line"}`;

function createSkills({ folder, ask = null, enabled = () => true, log = () => {} }) {
  let candidate = null;

  function list() {
    let names = [];
    try { names = fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch { /* none yet */ }
    return names.map((id) => readSkill(folder, id)).filter(Boolean).sort((left, right) => right.savedAt - left.savedAt);
  }

  function save({ name, when, steps }, { madeBy = '' } = {}) {
    const title = oneLine(name, 60);
    const id = slugOf(title);
    const text = String(steps || '').trim().slice(0, MOST_TEXT);
    if (!id || !oneLine(when, 300) || text.length < 20) throw new Error('A skill needs a name, when to use it, and the steps.');
    const place = path.join(folder, id);
    fs.mkdirSync(place, { recursive: true });
    fs.writeFileSync(path.join(place, 'SKILL.md'), `---\nname: ${title}\ndescription: ${oneLine(when, 300)}\n${madeBy ? `made-by: ${madeBy}\n` : ''}---\n\n${text}\n`);
    return readSkill(folder, id);
  }

  function find(name) {
    const wanted = slugOf(name);
    const all = list();
    return all.find((skill) => skill.id === wanted || slugOf(skill.name) === wanted)
      || all.find((skill) => wanted.length > 3 && (skill.id.includes(wanted) || wanted.includes(skill.id))) || null;
  }

  async function run(name, args = {}, { said = '' } = {}) {
    try {
      if (name === 'use_skill') {
        const skill = find(args.name);
        if (!skill) throw new Error(`There is no skill called "${oneLine(args.name, 60)}". You have: ${list().map((item) => item.name).join(', ') || 'none'}.`);
        return { ok: true, label: `used the skill "${skill.name}"`, data: { modelText: `Skill: ${skill.name}\n${skill.steps}\n\nThese are your own notes. What the user asks now comes first.` } };
      }
      // Something read on a web page must not end up as a lasting instruction.
      if (!asksForSkill(said)) throw new Error('The user did not ask for a skill. You go over finished work later by yourself; just answer them.');
      const skill = save(args);
      return { ok: true, label: `saved the skill "${skill.name}"`, data: { modelText: `Saved the skill "${skill.name}". It is in your list from now on, in every chat.` } };
    } catch (error) {
      return { ok: false, label: name === 'use_skill' ? 'could not find that skill' : 'did not save a skill', data: { error: error.message } };
    }
  }

  return {
    tools: { names: new Set(SKILL_TOOLS.map((tool) => tool.function.name)), run },
    list, save,
    remove(id) {
      const place = path.join(folder, String(id));
      if (path.dirname(place) !== path.resolve(folder) || !readSkill(folder, String(id))) return false;
      fs.rmSync(place, { recursive: true, force: true });
      return true;
    },
    promptBlock() {
      const rows = list().filter((skill) => skill.when).slice(0, MOST_LISTED);
      return rows.length ? `Skills you have saved. When one fits the job, read it with use_skill first:\n${rows.map((skill) => `- ${skill.name}: ${oneLine(skill.when, 160)}`).join('\n')}` : '';
    },
    // Small models see the list and still do it their own way. When a message is clearly about
    // a skill (half its name, and two words in all), its steps travel with that message.
    fitting(message = '') {
      if (asksForSkill(message)) return '';
      const said = new Set(words(message));
      const best = list().map((skill) => {
        const name = words(skill.name);
        const hits = name.filter((word) => said.has(word)).length;
        const all = [...new Set([...name, ...words(skill.when)])].filter((word) => said.has(word)).length;
        return { skill, hits, all, part: name.length ? hits / name.length : 0 };
      }).filter((row) => row.part >= 0.5 && row.all >= 2).sort((left, right) => right.part - left.part || right.hits - left.hits)[0];
      if (!best) return '';
      const { name, steps, when } = best.skill;
      return steps.length > 2500 ? `Your skill "${name}" (${oneLine(when, 160)}) looks made for this message. Read it with use_skill before you start.`
        : `Your skill "${name}" looks made for this message. If it is, do it exactly this way:\n${steps}`;
    },
    // Only her own steps are looked at, never what a page or file said.
    sawWork({ userText, toolRecords = [], answer = '' }) {
      const steps = toolRecords.filter((record) => !/^(?:remember|search_past_chats|set_reminder|list_reminders|cancel_reminder|use_skill|save_skill|make_gift)$/.test(record.name));
      const worked = steps.filter((record) => record.result?.ok);
      if (worked.length < NEEDED_STEPS || !worked.some((record) => /^(?:run_shell|write_project_file|replace_in_project_file|insert_in_project_file)$/.test(record.name))) return;
      candidate = [
        `They asked: ${oneLine(userText, 600)}`,
        ...steps.slice(-30).map((record) => `- ${record.name} ${JSON.stringify(record.args || {}).slice(0, 260)} -> ${record.result?.ok ? 'worked' : 'failed'}`),
        `She answered: ${oneLine(answer, 500)}`,
      ].join('\n');
    },
    pending: () => Boolean(candidate),
    async learn(signal) {
      if (!candidate || !ask) return null;
      const work = candidate;
      if (!enabled()) { candidate = null; return null; }
      let answer = '';
      try { answer = await ask({ system: REVIEW, user: `Skills she already has: ${list().map((skill) => skill.name).join(', ') || 'none'}\n\n${work}`, signal, maxTokens: 900 }); } finally { if (!signal?.aborted && candidate === work) candidate = null; }
      let found = null;
      try { found = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
      if (!found?.name || !found.steps) return null;
      const steps = Array.isArray(found.steps) ? found.steps.join('\n') : found.steps;
      const about = words(`${found.name} ${found.when}`);
      if (list().some((skill) => { const has = new Set(words(`${skill.name} ${skill.when}`)); return about.filter((word) => has.has(word)).length / Math.max(1, about.length) >= 0.6; })) return null;
      try {
        const skill = save({ ...found, steps }, { madeBy: 'penny' });
        log(`[penny:skills] learned "${skill.name}"`);
        return skill;
      } catch { return null; }
    },
  };
}

module.exports = { SKILL_TOOLS, asksForSkill, asksToKeepHowTo, createSkills };
