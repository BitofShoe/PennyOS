#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
// Penny as a server for other apps, and the client she uses other apps with.
const BUNDLES = [
  [path.join(ROOT, 'scripts', 'penny-mcp-server.mjs'), path.join(ROOT, 'scripts', 'penny-mcp-server.bundle.cjs')],
  [path.join(ROOT, 'scripts', 'penny-mcp-client.mjs'), path.join(ROOT, 'lib', 'penny-mcp-client.bundle.cjs')],
];

async function build([entry, outfile]) {
  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    target: ['node24'],
    format: 'cjs',
    sourcemap: false,
    legalComments: 'none',
  });
  const generated = fs.readFileSync(outfile, 'utf8').replace(/[ \t]+$/gm, '');
  fs.writeFileSync(outfile, generated, 'utf8');
  const bytes = fs.statSync(outfile).size;
  process.stdout.write(`${JSON.stringify({ schema: 'penny.mcp.bundle.v1', ok: true, entry: path.relative(ROOT, entry), outfile: path.relative(ROOT, outfile), bytes })}\n`);
}

(async () => { for (const bundle of BUNDLES) await build(bundle); })().catch((error) => {
  process.stderr.write(`Penny MCP bundle failed: ${String(error?.message || error)}\n`);
  process.exitCode = 1;
});
