'use strict';

// Lets Penny change models without restarting. Every model request already goes
// through a handful of injected network functions; this redirects them to
// whichever server is active right now (Penny's own engine, or another local
// server the user picked) and leaves everything else alone.

function trimBase(value = '') {
  return String(value || '').trim().replace(/\/+$/, '');
}

function isLoopbackBase(value = '') {
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

function createEndpointSwitch({ chatBase = '', nativeBase = '', embedBase = '' } = {}) {
  const configured = { chat: trimBase(chatBase), native: trimBase(nativeBase), embed: trimBase(embedBase) };
  let chat = null;
  let embed = null;

  function setChat(base, details = {}) {
    if (!base) { chat = null; return; }
    if (!isLoopbackBase(base)) throw new TypeError('Penny can only switch to a server on this PC.');
    chat = { base: trimBase(base), ...details };
  }

  function setEmbed(base) {
    if (base && !isLoopbackBase(base)) throw new TypeError('Penny can only switch to a server on this PC.');
    embed = base ? { base: trimBase(base) } : null;
  }

  function rewrite(input) {
    const url = String(input || '');
    const startsWith = (base) => base && (url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`));
    if (embed && startsWith(configured.embed) && (configured.embed !== configured.chat || /\/embeddings(?:\?|$)/.test(url))) {
      return `${embed.base}${url.slice(configured.embed.length)}`;
    }
    if (!chat) return url;
    if (startsWith(configured.native)) return `${chat.base.replace(/\/v1$/, '')}/api/v1${url.slice(configured.native.length)}`;
    if (startsWith(configured.chat)) return `${chat.base}${url.slice(configured.chat.length)}`;
    const root = configured.chat.replace(/\/v1$/, '');
    if (root !== configured.chat && startsWith(root)) return `${chat.base.replace(/\/v1$/, '')}${url.slice(root.length)}`;
    return url;
  }

  // The configured key belongs to the configured server, so it stays home when
  // a request is sent somewhere else.
  function rewriteOptions(url, target, options = {}) {
    if (url === target || !options?.headers) return options;
    const headers = Object.fromEntries(Object.entries(options.headers).filter(([key]) => key.toLowerCase() !== 'authorization'));
    return { ...options, headers };
  }

  const wrap = (fn) => (url, options) => {
    const original = typeof url === 'string' ? url : String(url?.href || url);
    const target = rewrite(original);
    return target === original ? fn(url, options) : fn(target, rewriteOptions(original, target, options));
  };

  return { active: () => (chat ? { ...chat } : null), rewrite, setChat, setEmbed, wrap };
}

module.exports = { createEndpointSwitch, isLoopbackBase };
