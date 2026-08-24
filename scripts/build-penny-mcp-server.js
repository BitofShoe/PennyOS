#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const entry = path.join(ROOT, 'scripts', 'penny-mcp-server.mjs');
const outfile = path.join(ROOT, 'scripts', 'penny-mcp-server.bundle.cjs');

async function main() {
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

main().catch((error) => {
  process.stderr.write(`Penny MCP bundle failed: ${String(error?.message || error)}\n`);
  process.exitCode = 1;
});
