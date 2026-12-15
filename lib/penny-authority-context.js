'use strict';

// Per-turn session authority context.
//
// Authority (accessMode / approvalMode / cwd / workspaces) is scoped to the
// async execution context of a single turn via AsyncLocalStorage. It is NOT a
// process-global variable. This guarantees:
//   - two concurrent sessions run interleaved tool turns without leaking mode/cwd;
//   - a replayed / aborted / timed-out / disconnected turn cannot leave stale
//     authority behind for the next context;
//   - a delayed tool callback (created during turn A) cannot observe a later
//     turn B's authority, because it still belongs to turn A's async context.
//
// The route handlers call setActiveSessionAuthority(authority) once at turn
// begin (via AsyncLocalStorage.enterWith), and clearActiveSessionAuthority()
// at completeTurn / failTurn / stateless exit. enterWith binds the store to the
// CURRENT async execution context and all of its downstream continuations, so
// the normal awaited tool loop inherits the right authority automatically.

const { AsyncLocalStorage } = require('node:async_hooks');

const authorityStorage = new AsyncLocalStorage();

function setActiveSessionAuthority(authority) {
  authorityStorage.enterWith(authority || null);
}

function getActiveSessionAuthority() {
  return authorityStorage.getStore() || null;
}

function clearActiveSessionAuthority() {
  authorityStorage.enterWith(null);
}

// Run `fn` with `authority` bound for its entire async execution, regardless of
// how many awaits / continuations it spans. Used by tests and by any call path
// that wants explicit scoping instead of relying on the current context.
function runWithAuthority(authority, fn) {
  return authorityStorage.run(authority || null, fn);
}

module.exports = {
  setActiveSessionAuthority,
  getActiveSessionAuthority,
  clearActiveSessionAuthority,
  runWithAuthority,
  _storage: authorityStorage,
};
