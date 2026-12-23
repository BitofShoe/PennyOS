'use strict';

// Brings the installed PennyOS up to date with this folder, without a rebuild.
//   npm run app:update   copy what changed, then compare every file
//   npm run app:check    only compare
// The app reads its server and pages straight from its penny-runtime folder. Only the
// Windows shell (src-tauri) and the command line tool (src-cli) are compiled; when those
// changed after the installed programs were built, this says so and does not call it done.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildManifest } = require('./penny-tauri-build-sidecar');

const ROOT = path.resolve(__dirname, '..');
const OWN_FOLDERS = ['lib', 'public'];

function filesUnder(folder) {
  let entries = [];
  try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((entry) => (entry.isDirectory() ? filesUnder(path.join(folder, entry.name)) : [path.join(folder, entry.name)]));
}

const same = (left, right) => {
  try { return fs.statSync(left).size === fs.statSync(right).size && fs.readFileSync(left).equals(fs.readFileSync(right)); } catch { return false; }
};

// Compares every file, copies the ones that differ unless only checking, and looks again.
function bringUpToDate({ files, root = ROOT, runtime, check = false }) {
  const pairs = files.map((file) => ({ name: file.target, from: path.resolve(root, file.source), to: path.join(runtime, file.target) }));
  const differ = () => pairs.filter((pair) => !same(pair.from, pair.to));
  const changed = differ();
  if (!check) {
    for (const pair of changed) {
      fs.mkdirSync(path.dirname(pair.to), { recursive: true });
      fs.copyFileSync(pair.from, pair.to);
    }
  }
  const known = new Set(pairs.map((pair) => path.normalize(pair.to).toLowerCase()));
  const leftOver = OWN_FOLDERS.flatMap((name) => filesUnder(path.join(runtime, name))).filter((file) => !known.has(path.normalize(file).toLowerCase()));
  return { total: pairs.length, copied: check ? [] : changed.map((pair) => pair.name), wrong: (check ? changed : differ()).map((pair) => pair.name), leftOver };
}

function needsBuild({ root = ROOT, app }) {
  const programs = [['pennyos.exe', 'src-tauri'], ['penny.exe', 'src-cli']];
  return programs.filter(([program, folder]) => {
    let built = 0;
    try { built = fs.statSync(path.join(app, program)).mtimeMs; } catch { return true; }
    const sources = [...filesUnder(path.join(root, folder, 'src')), path.join(root, folder, 'Cargo.toml'), path.join(root, folder, 'tauri.conf.json')];
    return sources.some((file) => { try { return fs.statSync(file).mtimeMs > built; } catch { return false; } });
  }).map(([program]) => program);
}

function runningSince() {
  if (process.platform !== 'win32') return [];
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-Process penny-node,pennyos -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }; exit 0'], { encoding: 'utf8', windowsHide: true });
    return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } catch { return []; }
}

function main(args = process.argv.slice(2)) {
  const check = args.includes('--check');
  const at = args.indexOf('--app');
  const app = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : path.join(os.homedir(), '.pennyos', 'PennyOS'));
  const runtime = path.join(app, 'penny-runtime');
  if (!fs.existsSync(path.join(runtime, 'server.js'))) {
    console.error(`PennyOS is not installed in ${app}. Name its folder with --app.`);
    return 2;
  }
  const { files } = buildManifest().runtime;
  const result = bringUpToDate({ files, runtime, check });
  const build = needsBuild({ app });
  if (result.copied.length) console.log(`Copied ${result.copied.length}:\n${result.copied.map((name) => `  ${name}`).join('\n')}`);
  if (result.leftOver.length) console.log(`No longer part of PennyOS, left where they are:\n${result.leftOver.map((name) => `  ${path.relative(runtime, name)}`).join('\n')}`);
  if (result.wrong.length) console.log(`Different from this folder:\n${result.wrong.map((name) => `  ${name}`).join('\n')}`);
  if (build.length) console.log(`${build.join(' and ')} ${build.length > 1 ? 'are' : 'is'} older than the source. That part needs a build and an install.`);
  const good = !result.wrong.length && !build.length;
  console.log(good ? `The installed app is up to date: all ${result.total} files match.` : 'The installed app is NOT up to date.');
  if (result.copied.length && runningSince().some((file) => file.toLowerCase().startsWith(`${app.toLowerCase()}${path.sep}`))) {
    console.log('PennyOS is running now. Quit it from the tray and open it again to use the new version.');
  }
  return good ? 0 : 1;
}

if (require.main === module) process.exitCode = main();

module.exports = { bringUpToDate, needsBuild };
