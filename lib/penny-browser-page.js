'use strict';

// What runs inside a web page, in a room of its own that the page's scripts cannot see,
// and the rules for what Penny may press there without asking.

// Everything a person could see, top to bottom, with a number on whatever can be used.
// An element keeps its number for as long as it is on the page.
function readPage() {
  const store = (globalThis.pennyPage ||= { numbers: new WeakMap(), items: new Map(), next: 1 });
  const clean = (value, limit = 300) => { const text = String(value || '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim(); return text.length > limit ? `${text.slice(0, limit - 1)}…` : text; };
  const BLOCK = /^(?:block|flex|grid|list-item|table|table-row|flow-root|table-caption)$/;
  // A question on top of the page comes first, then what the page is about, then the menus around it.
  const places = { over: [], main: [], rest: [] };
  let place = 'rest';
  let lines = places.rest;
  let count = 0;
  let line = '';
  const end = () => {
    const text = line.replace(/\s+/g, ' ').replace(/^(?:\| ?)+|(?: ?\|)+$/g, '').trim();
    // A bullet waits for its words, which are often in a box of their own.
    if (/^(?:-|#+)$/.test(text)) { line = text; return; }
    if (text && text !== lines.at(-1)) { lines.push(text); count += 1; }
    line = '';
  };
  const cut = () => { end(); line = ''; };
  const add = (text) => { if (text) line += ` ${text}`; };
  const visible = (el) => { try { return el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false }); } catch { return el.getClientRects().length > 0; } };
  const secret = (el) => el.type === 'password' || /cc-|one-time-code|password/.test(el.autocomplete || '');
  store.secret = secret;
  const byIds = (el, name) => (el.getAttribute(name) || '').split(/\s+/).map((id) => id && el.getRootNode().getElementById?.(id)?.textContent).filter(Boolean).join(' ');
  // The words around a field, without what is inside the field.
  const ownWords = (node) => [...node.childNodes].map((child) => (child.nodeType === 3 ? child.nodeValue : /^(?:SELECT|TEXTAREA|INPUT|BUTTON|SCRIPT|STYLE)$/.test(child.nodeName) ? '' : ownWords(child))).join(' ');
  const label = (el) => clean(byIds(el, 'aria-labelledby') || el.getAttribute('aria-label') || [...(el.labels || [])].map(ownWords).join(' ')
    || (/^(?:INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? (['submit', 'button', 'reset'].includes(el.type) ? el.value || el.type : el.placeholder) : el.innerText)
    || el.title || el.querySelector?.('img[alt]:not([alt=""])')?.alt || el.querySelector?.('svg title')?.textContent || el.alt || el.name || '', 140).replace(/\s*[:*]+$/, '');
  store.label = label;
  const kindOf = (el, parentPointer) => {
    const role = (el.getAttribute('role') || '').toLowerCase();
    const tag = el.tagName;
    if (tag === 'INPUT') {
      if (el.type === 'hidden') return '';
      if (['checkbox', 'radio'].includes(el.type)) return el.type;
      if (['submit', 'button', 'reset', 'image'].includes(el.type)) return 'button';
      return el.type === 'file' ? 'file field' : el.type === 'range' ? 'slider' : 'field';
    }
    if (tag === 'TEXTAREA' || (el.isContentEditable && !el.parentElement?.isContentEditable)) return 'field';
    if (tag === 'SELECT') return 'choice';
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
    if (tag === 'A' && el.hasAttribute('href')) return 'link';
    if (['textbox', 'searchbox'].includes(role)) return 'field';
    if (['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'combobox', 'treeitem'].includes(role)) return role;
    // Many pages make plain boxes that can be pressed; the pointing hand gives them away.
    if (el.hasAttribute('onclick') || (!parentPointer && getComputedStyle(el).cursor === 'pointer' && tag !== 'LABEL')) return el.querySelector('a[href],button,input,select,textarea,[role=button],[role=link]') ? '' : 'button';
    return '';
  };
  store.kindOf = kindOf;
  const number = (el) => { let n = store.numbers.get(el); if (!n) { n = store.next; store.next += 1; store.numbers.set(el, n); store.items.set(n, el); } return n; };
  const describe = (el, kind) => {
    const mark = `[\u0001${number(el)}\u0001 ${kind}`;
    const name = label(el);
    const off = el.disabled || el.getAttribute('aria-disabled') === 'true' ? ' (switched off)' : '';
    if (kind === 'field') {
      const value = secret(el) ? (el.value ? '(filled in, hidden)' : '(empty, only the user may fill this in)') : clean('value' in el ? el.value : el.innerText, 200);
      return `${mark}: ${name || 'no name'} = ${secret(el) ? value : JSON.stringify(value)}${off}]`;
    }
    if (kind === 'choice') {
      const options = [...el.options].map((item) => clean(item.text, 40));
      return `${mark}: ${name || 'no name'} = ${JSON.stringify(clean(el.selectedOptions[0]?.text, 60))} (of: ${options.slice(0, 25).join(' | ')}${options.length > 25 ? ` | ${options.length - 25} more` : ''})${off}]`;
    }
    const on = 'checked' in el && /checkbox|radio/.test(kind) ? el.checked : { true: true, false: false }[el.getAttribute('aria-checked') ?? el.getAttribute('aria-selected') ?? el.getAttribute('aria-pressed')];
    const open = { true: ' (open)', false: ' (closed)' }[el.getAttribute('aria-expanded')] || '';
    return `${mark}: ${name || 'no name'}${on === undefined ? '' : on ? ' (on)' : ' (off)'}${open}${off}]`;
  };
  let seen = 0;
  const walk = (node, pointer) => {
    if (seen > 40000 || count > 4000) return;
    seen += 1;
    if (node.nodeType === 3) { add(clean(node.nodeValue, 4000)); return; }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      if (/^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|IFRAME|CANVAS|VIDEO|AUDIO|OBJECT)$/.test(node.tagName) || node.getAttribute('aria-hidden') === 'true') return;
      const style = getComputedStyle(node);
      if (style.display !== 'contents' && !visible(node)) return;
      if (node.tagName === 'svg') return;
      const role = node.getAttribute('role');
      const goes = place === 'over' ? '' : /^(?:alert)?dialog$/.test(role || '') || node.tagName === 'DIALOG' || node.getAttribute('aria-modal') === 'true'
        || (style.position === 'fixed' && place === 'rest' && !/^(?:HEADER|NAV|ASIDE)$/.test(node.tagName) && /cookie|consent|privacy/i.test(node.innerText?.slice(0, 1500) || '')) ? 'over'
        : place === 'rest' && (node.tagName === 'MAIN' || role === 'main') ? 'main' : '';
      if (goes) {
        const before = place;
        cut();
        place = goes;
        lines = places[goes];
        for (const child of (node.shadowRoot || node).childNodes) walk(child, false);
        cut();
        place = before;
        lines = places[before];
        return;
      }
      const kind = kindOf(node, pointer);
      const block = BLOCK.test(style.display);
      if (kind) {
        const long = ['link', 'button'].includes(kind) && node.innerText?.length > 160;
        if (block || kind !== 'link') end();
        add(describe(node, kind));
        if (block || kind !== 'link') end();
        if (!long) return;
      }
      if (node.tagName === 'BR' || node.tagName === 'HR') { end(); return; }
      if (node.tagName === 'IMG') { if (node.alt && !kind) add(`(picture: ${clean(node.alt, 100)})`); return; }
      if (block) end();
      const heading = /^H([1-6])$/.exec(node.tagName);
      if (heading) add('#'.repeat(Number(heading[1])));
      if (node.tagName === 'LI') add('-');
      const inner = style.cursor === 'pointer';
      const from = node.shadowRoot || node;
      for (const child of from.tagName === 'SLOT' && from.assignedNodes().length ? from.assignedNodes() : from.childNodes) walk(child, inner);
      if (node.tagName === 'TD' || node.tagName === 'TH') add('|');
      if (block) end();
      return;
    }
    for (const child of node.childNodes) walk(child, pointer);
  };
  if (document.body) walk(document.body, false);
  cut();
  for (const [n, el] of store.items) if (!el.isConnected) store.items.delete(n);
  const { over, main, rest } = places;
  const field = (text) => /^(?:- )?\[\S+ (?:field|choice|combobox)/.test(text);
  return { title: clean(document.title, 200), url: location.href, lines: [
    ...(over.length ? ['--- on top of the page:', ...over, '--- the page:'] : []),
    ...(main.length > 4 ? [...rest.filter(field), ...main, ...(rest.length ? ['--- menus and edges of the page:', ...rest.filter((text) => !field(text))] : [])] : [...main, ...rest]),
  ] };
}

// What an element is and what pressing it would do. Without a number: whatever has the focus.
function aboutElement(n) {
  const store = globalThis.pennyPage;
  let el = n ? store?.items.get(n) : document.activeElement;
  while (!n && el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (!store || !el?.isConnected) return null;
  const form = el.form || el.closest?.('form');
  const role = (el.getAttribute('role') || '').toLowerCase();
  const kind = store.kindOf(el, false) || 'text';
  const name = store.label(el);
  const link = el.closest?.('a[href]');
  const search = (item) => Boolean(item) && (item.type === 'search' || (item.getAttribute('role') || '').toLowerCase() === 'searchbox' || item.closest?.('[role=search],search') !== null
    || /^(?:q|query|search|search_query|keywords?|s)$/i.test(item.name || '') || /^search\b/i.test(store.label(item)));
  const submits = Boolean(form) && ((el.tagName === 'BUTTON' && el.type === 'submit') || (el.tagName === 'INPUT' && ['submit', 'image'].includes(el.type)));
  // A page can hide a form's real parts behind a field called "elements".
  const parts = form ? Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get.call(form) : [];
  const fields = form ? [...parts].filter((item) => !['hidden', 'submit', 'button', 'reset', 'fieldset'].includes(item.type) && item.tagName !== 'BUTTON' && item.tagName !== 'FIELDSET') : [];
  return {
    kind, label: name, tag: el.tagName, type: el.type || '', off: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
    secret: store.secret(el), search: search(el) || (submits && fields.some(search)), submits,
    method: form ? (form.getAttribute('method') || 'get').toLowerCase() : '', plainForm: Boolean(form?.hasAttribute('action')),
    href: link ? link.href : '', opens: el.tagName === 'SUMMARY' || el.hasAttribute('aria-expanded') || role === 'tab',
    signIn: fields.some((item) => item.type === 'password'), secrets: fields.some((item) => store.secret(item) && item.value),
    sends: fields.filter((item) => (['checkbox', 'radio'].includes(item.type) ? item.checked : item.value)).slice(0, 14)
      .map((item) => `${store.label(item) || item.name || 'a field'}: ${store.secret(item) ? '(hidden)' : item.tagName === 'SELECT' ? item.selectedOptions[0]?.text : ['checkbox', 'radio'].includes(item.type) ? 'on' : String(item.value).slice(0, 160)}`),
  };
}

const getElement = (n) => globalThis.pennyPage?.items.get(n) || null;

// What lies on top of the element, if something does.
function whatCovers() {
  const box = this.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  let top = document.elementFromPoint(x, y);
  while (top?.shadowRoot) { const inner = top.shadowRoot.elementFromPoint(x, y); if (!inner || inner === top) break; top = inner; }
  if (!top) return '';
  for (let up = top; up; up = up.parentNode || up.host) if (up === this) return '';
  if (this.contains(top) || top.contains(this) || top.closest?.('label')?.control === this) return '';
  return (top.innerText || top.getAttribute('aria-label') || 'something without words').replace(/\s+/g, ' ').trim().slice(0, 120) || 'something without words';
}

function clearField() {
  this.focus();
  if ('select' in this) this.select(); else getSelection().selectAllChildren(this);
}

function chooseOption(wanted) {
  const squash = (text) => String(text).toLowerCase().replace(/\s+/g, ' ').trim();
  const options = [...this.options];
  const option = options.find((item) => squash(item.text) === squash(wanted) || item.value === wanted) || options.find((item) => squash(item.text).includes(squash(wanted)));
  if (!option) return '';
  this.value = option.value;
  option.selected = true;
  this.dispatchEvent(new Event('input', { bubbles: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return option.text.trim() || option.value;
}

// Loaded, and nothing has moved for a moment.
function waitUntilQuiet(quietMs, limitMs) {
  return new Promise((resolve) => {
    let timer = 0;
    const done = (value) => { clearTimeout(timer); clearTimeout(limit); watcher.disconnect(); resolve(value); };
    const again = () => { clearTimeout(timer); timer = setTimeout(() => (document.readyState === 'loading' ? again() : done(true)), quietMs); };
    const watcher = new MutationObserver(again);
    const limit = setTimeout(() => done(false), limitMs);
    watcher.observe(document, { subtree: true, childList: true, characterData: true });
    again();
  });
}

// ---- what needs a yes ----
const COUNTS = new RegExp(`(?:^|[^\\p{L}])(?:${[
  'buy', 'purchase', 'order', 'check ?out', 'pay(?:ment)?', 'donate', 'tip', 'bid', 'subscribe', 'unsubscribe', 'start (?:free )?trial', 'upgrade', 'renew', 'book', 'reserve', 'transfer', 'withdraw', 'redeem',
  'send', 'post', 'publish', 'tweet', 'reply', 'comment', 'share', 'submit', 'invite', 'message', 'follow', 'join', 'vote', 'apply',
  'delete', 'remove', 'erase', 'reset', 'deactivate', 'close account', 'cancel (?:my |your |the )?(?:order|subscription|booking|membership|plan|account|reservation)', 'merge',
  'confirm', 'accept', 'agree', 'allow', 'authori[sz]e', 'approve', 'grant', 'sign ?(?:in|up|out)', 'log ?(?:in|out)', 'register', 'create (?:an? |my |your )?account', 'continue with', 'install', 'upload',
  'kaufen', 'bestellen', 'bezahlen', 'senden', 'löschen', 'abonnieren', 'zustimmen', 'akzeptieren', 'anmelden', 'comprar', 'pagar', 'enviar', 'eliminar', 'aceptar', 'acheter', 'payer', 'envoyer', 'supprimer', 'accepter',
].join('|')})(?![\\p{L}])`, 'iu');
// A link only goes somewhere, so for links only what does something right away counts.
const LINK_COUNTS = /^(?:log ?out|sign ?out|unsubscribe|delete|remove|confirm|approve|accept|agree|i agree|allow|authori[sz]e|buy now|order now|place (?:your |my )?order|pay(?: now)?|cancel (?:my |your |the )?(?:order|subscription|booking|membership|plan|account|reservation))\b/i;

// What can be measured about how a page looks: words nobody can see, words that are cut off, a
// page wider than its window. Only what is certain; the rest is for eyes.
function flaws() {
  const rgba = (text) => { const parts = /^rgba?\(([^)]+)\)$/.exec(text || ''); if (!parts) return null; const [r, g, b, a = 1] = parts[1].split(/[\s,/]+/).map(Number); return { r, g, b, a }; };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const light = ({ r, g, b }) => [r, g, b].map((part) => { const x = part / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((sum, part, i) => sum + part * [0.2126, 0.7152, 0.0722][i], 0);
  const say = ({ r, g, b }) => `rgb(${[r, g, b].map(Math.round).join(', ')})`;
  const nameOf = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList].slice(0, 2).map((name) => `.${name}`).join('')}`;
  const words = (el) => [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data).join(' ').replace(/\s+/g, ' ').trim();
  // What lies behind the words; null when it is a picture or cannot be told.
  const behind = (el, box) => {
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const stack = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementsFromPoint(x, y) : [];
    let list = stack.includes(el) ? stack.slice(stack.indexOf(el)) : null;
    if (!list) { list = []; for (let at = el; at; at = at.parentElement) { if (['absolute', 'fixed', 'sticky'].includes(getComputedStyle(at).position)) return null; list.push(at); } }
    const layers = [];
    for (const at of list) {
      const style = getComputedStyle(at);
      if (/^(?:img|canvas|video|svg|picture|iframe|object|embed)$/i.test(at.tagName) || at.ownerSVGElement || style.backgroundImage !== 'none' || style.mixBlendMode !== 'normal' || style.backdropFilter > 'none') return null;
      const colour = rgba(style.backgroundColor);
      if (!colour) return null;
      layers.push(colour);
      if (colour.a === 1) break;
    }
    return layers.reverse().reduce((under, top) => over(top, under), { r: 255, g: 255, b: 255, a: 1 });
  };
  const found = new Map();
  const add = (key, text, line) => { const had = found.get(key); if (had) had.texts.push(text); else found.set(key, { texts: [text], line }); };
  for (const el of [...document.body.querySelectorAll('*')].slice(0, 3000)) {
    const text = words(el);
    if (!text || /^(?:script|style|noscript|template|option|title)$/i.test(el.tagName) || el.ownerSVGElement) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    const style = getComputedStyle(el);
    const ink = rgba(style.color);
    const back = ink && style.textShadow === 'none' && !/text/.test(style.backgroundClip || style.webkitBackgroundClip || '') ? behind(el, box) : null;
    if (back) {
      const [a, b] = [light(over(ink, back)), light(back)];
      if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 1.4) add(`ink ${nameOf(el)} ${say(back)}`, text, (all) => `Nobody can read ${all} in ${nameOf(el)}: the words are ${say(over(ink, back))} on ${say(back)}.`);
    }
    if (/hidden|clip/.test(style.overflowX) && style.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 6 && box.width > 20) add(`cut ${nameOf(el)}`, text, (all) => `${all} in ${nameOf(el)} is cut off: it needs ${el.scrollWidth} pixels and has ${el.clientWidth}.`);
  }
  const wide = document.scrollingElement.scrollWidth - innerWidth;
  const lines = [...found.values()].slice(0, 6).map(({ texts, line }) => line(`${texts.slice(0, 3).map((text) => `"${text.slice(0, 40)}"`).join(', ')}${texts.length > 3 ? ` and ${texts.length - 3} more` : ''}`));
  if (wide > 12 && !/hidden|clip/.test(getComputedStyle(document.body).overflowX + getComputedStyle(document.documentElement).overflowX)) lines.push(`The page is ${wide} pixels wider than its window, so it scrolls sideways.`);
  return lines;
}

// 'user': only the user may do that. 'ask': ask every time. 'site': ask once for this site. 'free': just do it.
function weigh(about, action = 'click') {
  if (action === 'type') return about.secret ? 'user' : about.search ? 'free' : 'site';
  if (action === 'choose') return 'site';
  if (about.type === 'file') return 'user';
  const entered = action === 'enter' && about.kind === 'field';
  if (entered || about.submits) {
    if (about.signIn || about.secrets) return 'ask';
    if (about.search && about.method !== 'post') return 'free';
    if (about.method === 'post' || (!entered && COUNTS.test(about.label))) return 'ask';
    // A form that only asks for a page is a question; without an address the page's own script gets it, and that can be anything.
    return about.method === 'get' && about.plainForm ? 'site' : 'ask';
  }
  if (/^https?:/i.test(about.href)) return LINK_COUNTS.test(about.label) ? 'ask' : 'free';
  if (about.opens) return 'free';
  if (['checkbox', 'radio', 'switch', 'option'].includes(about.kind)) return 'site';
  return COUNTS.test(about.label) ? 'ask' : 'site';
}

module.exports = { aboutElement, chooseOption, clearField, flaws, getElement, readPage, waitUntilQuiet, weigh, whatCovers };
