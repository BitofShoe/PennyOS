'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { licenseExpression, npmName } = require('../scripts/build-penny-sbom');

const ROOT = path.resolve(__dirname, '..');

test('SBOM and license review cover both locked ecosystems without unresolved licenses', () => {
  const sbom = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'penny-sbom.cdx.json'), 'utf8'));
  const review = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'penny-third-party-license-review.json'), 'utf8'));
  assert.equal(sbom.bomFormat, 'CycloneDX');
  assert.equal(sbom.specVersion, '1.6');
  assert.equal(sbom.metadata.component.name, 'pennyos');
  assert.equal(sbom.components.length, review.componentCount);
  assert.equal(review.unknownLicenseCount, 0);
  assert.ok(sbom.components.some((item) => item.properties.some((entry) => entry.name === 'pennyos:ecosystem' && entry.value === 'npm')));
  assert.ok(sbom.components.some((item) => item.properties.some((entry) => entry.name === 'pennyos:ecosystem' && entry.value === 'cargo')));
  assert.ok(sbom.components.every((item) => !item.licenses[0].expression.includes('/')));
  assert.equal(new Set(sbom.components.map((item) => item['bom-ref'])).size, sbom.components.length);
});

test('SBOM helpers normalize scoped package names and legacy dual-license separators', () => {
  assert.equal(npmName('node_modules/@scope/example', {}), '@scope/example');
  assert.equal(licenseExpression('MIT/Apache-2.0'), 'MIT OR Apache-2.0');
  assert.equal(licenseExpression(''), 'NOASSERTION');
});
