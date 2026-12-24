'use strict';

// A small model likes to make up a web address that looks right. The app knows every address
// that came by, in a file, a page, a search or a message, and holds the others back.

const ADDRESS = /https?:\/\/[^\s<>"'`\]\)|\\]+/gi;
const TEXT = /\.(?:md|markdown|txt|rst|adoc|wiki)$/i;
const MOST = 3000;

const addressesIn = (text) => [...new Set((String(text || '').match(ADDRESS) || []).map((url) => url.replace(/[.,;:!?*_]+$/, '')))];
const plain = (url) => url.toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').replace(/[/#?]+$/, '');
const letters = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

// `seen` is kept with the job, so it is still known after a restart.
function createLinks({ seen = [] } = {}) {
  const known = new Set(seen.map(plain));
  const told = new Set();

  // The address of the same thing among those she has seen: by the last part of its name.
  function meant(url) {
    const name = letters(plain(url).split(/[?#]/)[0].split('/').at(-1) || '');
    return name.length < 5 ? '' : seen.find((other) => plain(other).split(/[/?#]/).some((part) => letters(part) === name)) || '';
  }

  return {
    saw(text) {
      for (const url of addressesIn(text)) {
        if (seen.length >= MOST) return;
        if (!known.has(plain(url))) { known.add(plain(url)); seen.push(url); }
      }
    },
    // Runs ahead of a write. Gives back why it is held, or ''.
    before(name, args = {}) {
      if (!TEXT.test(String(args.path || ''))) return '';
      const text = { write_project_file: args.content, insert_in_project_file: args.text, replace_in_project_file: args.replace }[name];
      const strange = addressesIn(text).filter((url) => {
        const short = plain(url);
        return !known.has(short) && !told.has(short) && (short.includes('/') || !seen.some((other) => plain(other).startsWith(`${short}/`)))
          && !/^(?:localhost|127\.|\[|(?:[\w-]+\.)*example\.)/.test(short);
      });
      if (!strange.length) return '';
      for (const url of strange) told.add(plain(url));
      const rows = strange.slice(0, 12).map((url) => { const right = meant(url); return right ? `${url} (what you have seen is ${right})` : url; });
      return `NOT saved. These web addresses are in none of the things you opened or were told, so they are probably made up: ${rows.join('; ')}. Make the call again with the address you have really seen, or with the name alone and no link. Only if you are certain that an address exists, leave it as it is.`;
    },
  };
}

module.exports = { addressesIn, createLinks };
