'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSessionAuthority } = require('../lib/penny-session-authority');

test('bulk deletion and lost work ask first; everyday commands do not', () => {
  const authority = createSessionAuthority({ cwd: process.cwd() });
  const asks = (command) => authority.requiresApproval({ kind: 'shell', command });
  for (const command of ['del /q *.log', 'rmdir /s /q build', 'rd /s /q build', 'rm -r build', 'rm -fr build', 'powershell -NoProfile -Command "Remove-Item build -Recurse -Force"',
    'python -c "import shutil; shutil.rmtree(\'build\')"', 'robocopy a b /MIR', 'format d:', 'git restore .', 'git checkout -- .', 'git stash drop', 'git push origin main', 'git reset --hard HEAD~1']) {
    assert.equal(asks(command), true, command);
  }
  for (const command of ['del old.txt', 'ruff format .', 'git log --format oneline', 'npm test', 'python check.py', 'dir /s *.py', 'git status', 'npm run rm-cache', 'git restore notes.md', 'findstr /s /i "del" *.js']) {
    assert.equal(asks(command), false, command);
  }
});
