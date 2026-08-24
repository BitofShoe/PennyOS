#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST = path.join(ROOT, 'src-cli', 'Cargo.toml');
const BINARIES = path.join(ROOT, 'src-tauri', 'binaries');

function run(command, args, options = {}) {
  const result = childProcess.spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', stdio: options.capture ? 'pipe' : 'inherit', shell: false, windowsHide: true });
  if (result.error || result.status !== 0) throw result.error || new Error(`${command} exited with ${result.status}`);
  return String(result.stdout || '').trim();
}
function targetTriple(configured = '') {
  if (configured) return configured;
  const direct = run('rustc', ['--print', 'host-tuple'], { capture: true });
  if (!direct) throw new Error('Could not determine Rust target triple.');
  return direct.split(/\r?\n/)[0].trim();
}
function parseArgs(argv = process.argv.slice(2)) {
  const value = { dryRun: false, json: false, target: process.env.PENNY_TAURI_TARGET_TRIPLE || '' };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--dry-run') value.dryRun = true;
    else if (argv[index] === '--json') value.json = true;
    else if (argv[index] === '--target') value.target = argv[++index] || '';
    else throw new Error(`Unknown argument: ${argv[index]}`);
  }
  return value;
}
function build(options = {}) {
  const target = targetTriple(options.target);
  const extension = /windows/i.test(target) ? '.exe' : '';
  const source = path.join(ROOT, 'src-cli', 'target', target, 'release', `penny${extension}`);
  const destination = path.join(BINARIES, `penny-${target}${extension}`);
  if (!options.dryRun) {
    run('cargo', ['build', '--manifest-path', MANIFEST, '--release', '--target', target]);
    if (!fs.existsSync(source)) throw new Error(`Native Penny CLI build output is missing: ${source}`);
    fs.mkdirSync(BINARIES, { recursive: true });
    fs.copyFileSync(source, destination);
  }
  return { schema: 'penny.cli-build.v1', dryRun: options.dryRun === true, target, manifest: path.relative(ROOT, MANIFEST).replace(/\\/g, '/'), externalBin: 'binaries/penny', destination: path.relative(ROOT, destination).replace(/\\/g, '/'), exists: fs.existsSync(destination) };
}

if (require.main === module) {
  try {
    const options = parseArgs();
    const result = build(options);
    process.stdout.write(options.json ? `${JSON.stringify(result, null, 2)}\n` : `Penny CLI staged: ${result.destination}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { build, parseArgs, targetTriple };
