'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkFileSyntax, tagTrouble } = require('../lib/penny-syntax-check');

const page = (body) => `<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>a < b</title></head>\n<body>\n${body}\n</body>\n</html>`;

test('a page whose tags are fine is called fine', () => {
  for (const body of [
    '<h1>Hi</h1><p>one<p>two<br><img src="a.png"><ul><li>a<li>b</ul>',
    '<script>if (a<b) { document.write("<div>"); }</script><!-- <div> -->',
    '<button onclick="go(1 > 0)" title=\'a > b\'>Go</button> 3 < 4 and 5 > 4',
    '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg><input disabled/>',
    '<table><tr><td>1<td>2<tr><td>3</table>',
  ]) assert.equal(tagTrouble(page(body)), '', body);
});

test('broken tags are named with their line', () => {
  assert.match(tagTrouble(page('<span>Espresso</span\n<b>x</b>')), /line 5: <\/span has no ">"/);
  assert.match(tagTrouble(page('<span>Espresso</span>>')), /line 5: <\/span> has a ">" too many/);
  assert.match(tagTrouble(page('<div><span>Hi</div>')), /line 5: <span> is never closed/);
  assert.match(tagTrouble(page('Hi</div>')), /line 5: <\/div> closes nothing/);
  assert.match(tagTrouble('<div>\n<b>bold'), /line 1: <div> is never closed/);
});

test('a template and a half-written page get no verdict', async (t) => {
  assert.equal(tagTrouble('<div>{% if a %}<b>{% endif %}'), null);
  assert.equal(tagTrouble('<html><body><div>first part'), null);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-syntax-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const put = (name, text) => { fs.writeFileSync(path.join(folder, name), text); return path.join(folder, name); };
  assert.deepEqual(await checkFileSyntax(put('a.html', '<html><body><div>')), { checked: false, ok: true, error: '' });
  assert.equal((await checkFileSyntax(put('b.html', page('<p>x')))).note, 'every tag in it is complete and closed');
  assert.equal((await checkFileSyntax(put('c.html', page('<b>x')))).ok, false);
});
