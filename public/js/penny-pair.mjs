// The one page a phone sees before it is paired. The code sits behind the # of the
// address, so it is never sent along with a page request or written down anywhere.
const say = document.getElementById('pairSay');
const form = document.getElementById('pairForm');
const input = document.getElementById('pairCode');

const post = async (path, body = {}) => {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'That did not work.');
  return data;
};

// A name keeps working when the router gives the PC another number. Not every phone can look it up.
async function reachable(base, instance) {
  if (!base) return false;
  try { return (await (await fetch(`${base}/ping`, { cache: 'no-store', signal: AbortSignal.timeout(2500) })).json()).instance === instance; } catch { return false; }
}

async function pair(code) {
  form.hidden = true;
  say.textContent = 'One moment…';
  try {
    const { byName, instance } = await post('/pair', { code });
    history.replaceState(null, '', '/pair');
    if (await reachable(byName, instance)) {
      const { code: ticket } = await post('/pair/move');
      location.replace(`${byName}/pair#${ticket}`);
      return;
    }
    say.textContent = 'Paired.';
    location.replace('/');
  } catch (error) {
    history.replaceState(null, '', '/pair');
    form.hidden = false;
    say.textContent = error instanceof TypeError ? 'Penny did not answer. Is PennyOS open on the PC?' : error.message;
  }
}

form.addEventListener('submit', (event) => { event.preventDefault(); if (input.value.trim()) void pair(input.value); });
const start = () => { const given = location.hash.slice(1); if (given) void pair(given); };
addEventListener('hashchange', start);
start();
