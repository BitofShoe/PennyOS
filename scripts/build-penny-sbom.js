#!/usr/bin/env node
'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const LOCK = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
const SBOM_PATH = path.join(ROOT, 'docs', 'penny-sbom.cdx.json');
const LICENSE_PATH = path.join(ROOT, 'docs', 'penny-third-party-license-review.json');

function npmName(lockPath, value) {
  if (value?.name) return String(value.name);
  const marker = 'node_modules/';
  const index = lockPath.lastIndexOf(marker);
  return index >= 0 ? lockPath.slice(index + marker.length) : lockPath;
}

function licenseExpression(value) {
  if (Array.isArray(value)) return value.map(String).join(' OR ');
  return String(value || '').trim().replace(/\s*\/\s*/g, ' OR ') || 'NOASSERTION';
}

function npmComponents() {
  const components = Object.entries(LOCK.packages || {})
    .filter(([lockPath, value]) => lockPath && value?.version)
    .map(([lockPath, value]) => {
      const name = npmName(lockPath, value);
      const version = String(value.version);
      return {
        type: 'library',
        'bom-ref': `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(version)}`,
        name,
        version,
        scope: value.dev ? 'optional' : 'required',
        licenses: [{ expression: licenseExpression(value.license) }],
        purl: `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(version)}`,
        properties: [
          { name: 'pennyos:ecosystem', value: 'npm' },
          { name: 'pennyos:bundled-runtime', value: String(!value.dev || ['@modelcontextprotocol/server', 'zod'].includes(name)) },
        ],
      };
    });
  return [...new Map(components.map((item) => [item['bom-ref'], item])).values()];
}

function cargoMetadata(manifestPath) {
  const result = childProcess.spawnSync('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', manifestPath], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr || `cargo metadata failed for ${manifestPath}`);
  return JSON.parse(result.stdout);
}

function cargoComponents() {
  const byRef = new Map();
  for (const manifest of ['src-cli/Cargo.toml', 'src-tauri/Cargo.toml']) {
    const metadata = cargoMetadata(manifest);
    for (const value of metadata.packages || []) {
      if (value.manifest_path && path.resolve(value.manifest_path).startsWith(ROOT) && ['penny-cli', 'pennyos'].includes(value.name)) continue;
      const name = String(value.name);
      const version = String(value.version);
      const ref = `pkg:cargo/${encodeURIComponent(name)}@${encodeURIComponent(version)}`;
      byRef.set(ref, {
        type: 'library',
        'bom-ref': ref,
        name,
        version,
        scope: 'required',
        licenses: [{ expression: licenseExpression(value.license) }],
        purl: ref,
        ...(value.repository ? { externalReferences: [{ type: 'vcs', url: value.repository }] } : {}),
        properties: [{ name: 'pennyos:ecosystem', value: 'cargo' }],
      });
    }
  }
  return [...byRef.values()];
}

function main() {
  const components = [...npmComponents(), ...cargoComponents()]
    .sort((a, b) => a['bom-ref'].localeCompare(b['bom-ref']));
  const sbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:00000000-0000-4000-8000-${Buffer.from(`${PACKAGE.name}@${PACKAGE.version}`).toString('hex').slice(0, 12).padEnd(12, '0')}`,
    version: 1,
    metadata: {
      component: {
        type: 'application',
        'bom-ref': `pkg:npm/${PACKAGE.name}@${PACKAGE.version}`,
        name: PACKAGE.name,
        version: PACKAGE.version,
        licenses: [{ expression: licenseExpression(PACKAGE.license) }],
      },
      properties: [
        { name: 'pennyos:generated-by', value: 'scripts/build-penny-sbom.js' },
        { name: 'pennyos:source-locks', value: 'package-lock.json;src-cli/Cargo.lock;src-tauri/Cargo.lock' },
      ],
    },
    components,
    dependencies: components.map((item) => ({ ref: item['bom-ref'], dependsOn: [] })),
  };
  const licenseRows = components.map((item) => ({
    ecosystem: item.properties.find((entry) => entry.name === 'pennyos:ecosystem')?.value || 'unknown',
    name: item.name,
    version: item.version,
    license: item.licenses[0].expression,
    review: item.licenses[0].expression === 'NOASSERTION' ? 'manual-review-required' : 'declared-by-package-metadata',
  }));
  const licenseReview = {
    schema: 'penny.third-party-license-review.v1',
    product: `${PACKAGE.name}@${PACKAGE.version}`,
    generatedFrom: ['package-lock.json', 'src-cli/Cargo.lock', 'src-tauri/Cargo.lock'],
    componentCount: licenseRows.length,
    unknownLicenseCount: licenseRows.filter((item) => item.license === 'NOASSERTION').length,
    policy: {
      allowAutomaticReleaseWhenUnknown: false,
      note: 'Declared metadata is inventory evidence, not legal advice. Unknown licenses block a release claim until manually resolved.',
    },
    components: licenseRows,
  };
  fs.writeFileSync(SBOM_PATH, `${JSON.stringify(sbom, null, 2)}\n`, 'utf8');
  fs.writeFileSync(LICENSE_PATH, `${JSON.stringify(licenseReview, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify({ schema: 'penny.sbom-build.v1', ok: true, components: components.length, unknownLicenses: licenseReview.unknownLicenseCount, sbom: path.relative(ROOT, SBOM_PATH), licenseReview: path.relative(ROOT, LICENSE_PATH) })}\n`);
  if (licenseReview.unknownLicenseCount) process.exitCode = 2;
}

if (require.main === module) main();

module.exports = { cargoComponents, licenseExpression, main, npmComponents, npmName };
