'use strict';

// Whether what Penny made in this answer was tried out. It only goes by what happened: a file
// she changed is open until she ran something or looked at it, and a run or a page that went
// wrong is open until a later one goes right.

const path = require('node:path');

const CODE = /\.(?:py|pyw|js|mjs|cjs|jsx|ts|tsx|rs|go|java|kt|c|cc|cpp|cs|rb|php|lua|ps1|sh|bat|cmd|gd)$/i;
const PAGE = /\.html?$/i;
const SEEN = /\.(?:html?|svg|css|png|jpe?g|gif|webp|bmp)$/i;
const PART_OF_A_PAGE = /\.(?:css|m?js|svg|png|jpe?g|gif|webp)$/i;
// Commands that only look around or move things. They prove nothing about a file.
const ONLY_LOOKS = /^(?:cd|chdir|pushd|popd|dir|ls|type|cat|more|head|tail|echo|where|which|whoami|findstr|find|grep|rg|tree|set|mkdir|md|copy|cp|xcopy|robocopy|move|mv|ren|rename|del|rm|rd|rmdir|attrib|git|pip3?|winget|get-\w+|set-location|test-path|select-string|write-(?:host|output)|new-item|copy-item|move-item|remove-item|npm\s+(?:i|install|ci|ls|list|view)|(?:py|python3?|node)\s+(?:-v|-V|--version)|exit)(?=$|[\s.;/\\])/i;
const MOST_ROUNDS = 3;

const baseOf = (file) => path.posix.basename(String(file || '').replace(/\\/g, '/').split(/[?#]/)[0]).toLowerCase();

function triesSomething(command = '') {
  const inner = String(command).replace(/^\s*(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+(?!["'{])(?:bypass\s+)?)*(?:-(?:command|c)\s+)?["']?/i, '');
  return inner.split(/&&|\|\||[;|&\n]/).map((part) => part.trim().replace(/^["'({\s]+/, '')).filter(Boolean).some((part) => !ONLY_LOOKS.test(part));
}

// "Just write it, don't run it" is theirs to say.
const wantsNoTrying = (asked = '') => /\b(?:don['’]?t|do not|no need to|without)\s+(?:\w+\s+){0,2}(?:run|running|test|testing|check|checking|try|trying|open|opening|execute|executing)\b/i.test(asked);

const admits = (text = '') => /\b(?:not|never|\w+n['’]t|cannot|untested|unchecked|untried|unverified|fail(?:s|ed|ing)?|errors?|broken|crash(?:es|ed)?)\b/i.test(text);

function createProof({ asked = '', canRun = true, canLook = true, sees = () => true } = {}) {
  const open = new Map(); // base name -> { name, how: 'run' | 'look' }
  const tried = new Set();
  const told = new Set();
  const off = wantsNoTrying(asked);
  let wrong = null; // { kind: 'run' | 'page', what, detail }
  let page = ''; // The page file that is open in her browser.
  let happened = 0;
  let rounds = 0;
  let asOf = -1;
  let quick = false;

  const settle = (fits) => { for (const [base, item] of open) if (fits(base, item)) { open.delete(base); tried.add(item.name); } };

  return {
    // Gives back a line for the tool result, so she knows it before she wants to answer.
    changed(file) {
      const base = baseOf(file);
      const how = SEEN.test(base) ? 'look' : CODE.test(base) ? 'run' : '';
      if (!how) return '';
      happened += 1;
      open.set(base, { name: path.basename(String(file)), how, file: String(file) });
      if (off || told.has(base)) return '';
      told.add(base);
      if (how === 'look') return canLook && !/\.css$/i.test(base) ? 'Not looked at yet. When it is complete, look_at_picture shows you how it turned out.' : '';
      return canRun ? 'Not tried yet. When it is complete, run it, or a test that uses it, before you say it works.' : '';
    },
    ran(command, data = {}) {
      if (data.denied || data.blocked || (data.exitCode == null && !data.timedOut) || !triesSomething(command)) return '';
      happened += 1;
      const had = [...open.values()].filter((item) => item.how === 'run');
      settle((_base, item) => item.how === 'run');
      if (data.timedOut) return '';
      if (data.exitCode !== 0) {
        wrong = { kind: 'run', what: command, detail: `exit code ${data.exitCode}` };
        return '';
      }
      if (wrong?.kind === 'run') wrong = null;
      return had.length ? 'It ran. Now compare what it gave with what it should give: running is not the same as being right.' : '';
    },
    opened(file) { page = PAGE.test(baseOf(file)) || /\.svg$/i.test(baseOf(file)) ? baseOf(file) : ''; },
    // `file` is empty for the page in her browser. `seen` is false when she only got its words.
    looked(file, { errors = [], seen = true } = {}) {
      const base = file ? baseOf(file) : page;
      if (!base) return '';
      const mine = open.has(base) || (PAGE.test(base) && [...open.keys()].some((name) => PART_OF_A_PAGE.test(name)));
      happened += 1;
      if (errors.length) { if (mine || tried.size || wrong?.what === base) wrong = { kind: 'page', what: base, detail: errors.slice(0, 3).join('; ') }; } else if (wrong?.kind === 'page' && wrong.what === base) wrong = null;
      if (seen || !sees()) settle((name) => name === base || (PAGE.test(base) && PART_OF_A_PAGE.test(name)));
      return mine && seen ? 'Compare it with what they asked for. If something is missing, cut off, overlapping or hard to read, find out which file it comes from, fix it there and look again. If it is right, leave it alone.' : '';
    },
    // What she is told when she wants to finish while something is open. Empty when all is well.
    beforeAnswer(text = '') {
      quick = false;
      if (off || (!wrong && !open.size)) return '';
      if (rounds < MOST_ROUNDS && asOf !== happened) {
        rounds += 1;
        asOf = happened;
        if (wrong?.kind === 'page') return `${wrong.what} still has errors in its code: ${wrong.detail}. Fix them and look at it again. If you cannot, tell the user plainly what does not work.`;
        // A failing run is hers to fix only when she changed something.
        if (wrong && (tried.size || open.size)) return `The last thing you ran failed (${wrong.detail}). If your change has to do with it, fix it and run it again. If not, or if you cannot, tell the user plainly what fails.`;
        const names = (how) => [...open.values()].filter((item) => item.how === how).map((item) => item.name).slice(0, 4).join(', ');
        const [run, look] = [canRun ? names('run') : '', canLook ? names('look') : ''];
        if (!run && !look) return '';
        quick = true;
        return [run && `You changed ${run} but have not run anything since. Run it, or a test that uses it, and check that the result is right.`,
          look && `You changed ${look} but have not looked at how it turned out. ${sees() ? 'look_at_picture shows you' : 'look_at_picture at least lists the errors in its code'}; for a page look at the HTML file.`,
          'Do that first, there is nothing to work out before it. If something is wrong then, fix it. If it cannot be tried here, give your answer again and say that it has not been tried.'].filter(Boolean).join(' ');
      }
      if ((wrong && !tried.size && !open.size) || admits(text) || rounds > MOST_ROUNDS) return '';
      rounds = MOST_ROUNDS + 1;
      return `Your answer sounds finished, but ${wrong ? `${wrong.what} did not work the last time (${wrong.detail})` : `${[...open.values()].map((item) => item.name).slice(0, 4).join(', ')} was never tried`}. Give your answer again and say that plainly.`;
    },
    // Whether that was only "go and try it", which takes no thinking.
    onlyTry: () => quick,
    settled: () => !wrong && !open.size,
    // The one page or picture that only needs a look, or '' when there is more to it than that.
    unseen() {
      const all = [...open.values()];
      if (!quick || !canLook || all.some((item) => item.how !== 'look')) return '';
      const pages = all.filter((item) => PAGE.test(item.file));
      const rest = pages.length ? pages : all;
      return rest.length === 1 && !/\.css$/i.test(rest[0].file) ? rest[0].file : '';
    },
    // For the card under the answer: { tried: [names], untried: [names], failed: '' }
    result: () => ({ tried: [...tried].filter((name) => !open.has(baseOf(name))), untried: [...open.values()].map((item) => item.name), failed: wrong && (tried.size || open.size) ? (wrong.kind === 'page' ? wrong.what : 'the last run') : '' }),
  };
}

module.exports = { admits, createProof, triesSomething, wantsNoTrying };
