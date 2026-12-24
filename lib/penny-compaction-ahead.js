'use strict';

// A long chat is summed up from time to time so it keeps fitting. This does it in the quiet
// after an answer, so nobody waits for it at the start of the next one. What was prepared is
// only kept in memory: the chat itself changes when the next message uses it.

function createCompactionAhead({ compact, compactTurns, getSession, contextWindowProvider, canPrepare = () => true, quietly = (work) => work(), wait = 1500, log = () => {} }) {
  let prepared = null; // { sessionId, key, stop, result }
  let timer = null;
  const keyOf = (turns) => turns.map((turn) => turn.id).join(' ');
  const drop = () => { clearTimeout(timer); prepared?.stop.abort(); prepared = null; };

  async function prepare(sessionId, options = {}) {
    let session;
    try { session = getSession(sessionId); } catch { return; }
    if (!session || !canPrepare()) return;
    const stop = new AbortController();
    try {
      await compact({
        ...options, sessionId, session, requestMessages: session.messages, sessionStore: { getSession, addCompactionCheckpoint: () => { throw new Error('only prepared'); } },
        contextWindowProvider, persistCheckpoint: false, signal: stop.signal,
        compactTurnsFn: (request) => {
          drop();
          const mine = { sessionId, key: keyOf(request.turns), stop, result: quietly(() => compactTurns(request)) };
          mine.result = Promise.resolve(mine.result).catch((error) => { if (!stop.signal.aborted) log(`[penny:compaction] not prepared: ${error.message}`); return null; });
          prepared = mine;
          return mine.result.then((result) => result || Promise.reject(new Error('nothing prepared')));
        },
      });
    } catch { /* then it is done when it is needed */ }
  }

  return {
    // Stands in for the usual one during a turn, and takes what is ready or nearly ready.
    compact(request) {
      const { compactTurnsFn = compactTurns } = request;
      return compact({ ...request, compactTurnsFn: async (wanted) => {
        const had = prepared;
        if (had?.sessionId === request.sessionId && had.key === keyOf(wanted.turns)) {
          prepared = null;
          const result = await had.result;
          if (result) return result;
        }
        return compactTurnsFn(wanted);
      } });
    },
    turnStarted: drop,
    turnEnded(sessionId, options) {
      clearTimeout(timer);
      if (!sessionId) return;
      timer = setTimeout(() => { void prepare(sessionId, options); }, wait);
      timer.unref?.();
    },
  };
}

module.exports = { createCompactionAhead };
