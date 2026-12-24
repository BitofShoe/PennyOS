'use strict';

// A small model likes to make up a web address that looks right. The app knows every address
// that came by, in a file, a page, a search or a message, and holds the others back.

const ADDRESS = /https?:\/\/[^\s<>"'`\]\)|\\]+/gi;
const TEXT = /\.(?:md|markdown|txt|rst|adoc|wiki)$/i;
const MOST = 3000;
const COMMON = /^(?:readme(?:md)?|license(?:txt|md)?|master|releases?|index(?:html?)?|download|status|article|search)$/;

const addressesIn = (text) => [...new Set((String(text || '').match(ADDRESS) || []).map((url) => url.replace(/[.,;:!?*_]+$/, '')))];
const plain = (url) => url.toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').replace(/[/#?]+$/, '');
const letters = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

// `seen` is kept with the job, so it is still known after a restart.
function createLinks({ seen = [] } = {}) {
  const known = new Set(seen.map(plain));
  const told = new Set();
  let written = ''; // what she wrote in this answer, letters only
  const used = new Set();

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
    wrote(text) {
      written = (written + letters(String(text || ''))).slice(-400000);
      for (const url of addressesIn(text)) used.add(plain(url));
    },
    // The addresses she has seen of things she wrote about: "name: address", without those already in.
    fitting(most = 12) {
      const rows = new Map();
      for (const url of seen) {
        const last = plain(url).split(/[?#]/)[0].split('/').slice(1).at(-1) || '';
        const name = letters(last);
        if (name.length < 6 || !/[a-z]{4}/.test(name) || COMMON.test(name) || used.has(plain(url)) || rows.has(name) || !written.includes(name)) continue;
        rows.set(name, `${last}: ${url}`);
        if (rows.size >= most) break;
      }
      return [...rows.values()].join('; ');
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
      return `NOT saved. These web addresses are in none of the things you opened or were told, so they are probably made up: ${rows.join('; ')}. Make the call again with the address you have really seen, or, for these only, with the name alone; the addresses you did see belong in. Only if you are certain that an address exists, leave it as it is.`;
    },
  };
}

module.exports = { addressesIn, createLinks };
