const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function read(relative) {
  return fs.readFileSync(path.join(ROOT, relative), 'utf8');
}

test('consumer CLI reference covers the complete command and safety surface', () => {
  const doc = read('docs/penny-cli-reference.md');
  for (const command of ['penny ask', 'penny status', 'penny doctor', 'penny sessions', 'penny memory', 'penny web', 'penny writes', 'penny voice', 'penny model', 'penny provider', 'penny runtime', 'penny path', 'penny completion', 'penny acp', 'penny mcp', 'penny mcp-config']) {
    assert.match(doc, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(doc, /--verbose/);
  assert.match(doc, /one-use/i);
  assert.match(doc, /do(?:es)? not delete canonical memory/i);
  assert.match(doc, /typed fallback/i);
});

test('data guide declares retention, authority separation, diagnostics exclusions, and model preservation', () => {
  const doc = read('docs/penny-data-diagnostics.md');
  assert.match(doc, /100 sessions/i);
  assert.match(doc, /200 visible messages/i);
  assert.match(doc, /Raw bytes are never retained/i);
  assert.match(doc, /canonical memory.*advisory archive/i);
  assert.match(doc, /penny doctor bundle/i);
  for (const excluded of ['full transcripts', 'attachments', 'provider secrets', 'absolute local paths']) assert.match(doc, new RegExp(excluded, 'i'));
  assert.match(doc, /must not call LM Studio CLI/i);
});

test('protocol, visual language, copy, release, security, and uninstall docs ship together', () => {
  const protocol = read('docs/penny-protocol-compatibility-policy.md');
  const visual = read('docs/penny-cli-interaction-visual-language.md');
  const copy = read('docs/penny-interface-copy-contribution-guide.md');
  const release = read('docs/penny-release-notes-0.1.4.md');
  const security = read('SECURITY.md');
  const help = read('public/pennyos-help.html');
  assert.match(protocol, /penny\.client\.v1/);
  assert.match(protocol, /version skew/i);
  assert.match(protocol, /reduced fidelity/i);
  assert.match(visual, /Viewport::Inline/);
  assert.match(visual, /18.14 logical-pixel/i);
  assert.match(visual, /normal-font Windows Terminal/i);
  assert.match(copy, /reactions, not facts/i);
  assert.match(copy, /previous 20/i);
  assert.match(copy, /previous eight/i);
  assert.match(release, /signed-package.*human installed-terminal gates/i);
  assert.match(security, /private security-reporting channel/i);
  assert.match(help, /id="uninstall"/);
  assert.match(help, /Both preserve local transcripts, memory, config, and logs/i);
});

test('supported-platform contract keeps proven and external release gates distinct', () => {
  const platforms = read('docs/penny-supported-platforms.md');
  assert.match(platforms, /Windows 11 x64/i);
  assert.match(platforms, /Windows PowerShell 5\.1/i);
  assert.match(platforms, /PowerShell 7\+/i);
  assert.match(platforms, /cmd\.exe/i);
  assert.match(platforms, /Windows Terminal 1\.20\+/i);
  assert.match(platforms, /actual Windows Terminal screenshot/i);
  assert.match(platforms, /uninstall-current-then-install-prior/i);
  assert.match(platforms, /Never overlay an older installer/i);
});

test('every required file also gets into the source archive', (t) => {
  if (!fs.existsSync(path.join(ROOT, '.git'))) return t.skip('only in the repository itself');
  const { REQUIRED } = require('../scripts/check-required-release-files');
  const out = require('node:child_process').execFileSync('git', ['check-attr', '--stdin', 'export-ignore'], { cwd: ROOT, input: REQUIRED.join('\n'), encoding: 'utf8' });
  assert.deepEqual(out.split(/\r?\n/).filter((line) => /: export-ignore: set$/.test(line)), []);
});
