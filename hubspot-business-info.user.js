// ==UserScript==
// @name         Stardust: HubSpot business info for full access
// @namespace    https://github.com/taurus-industries/stardust-userscripts
// @version      0.1.0
// @description  Fills HubSpot's "Give more information to get full access" business form with the business's name and website from Stardust's link. Never submits.
// @match        https://app.hubspot.com/*
// @grant        none
// @run-at       document-start
// @noframes
// @updateURL    https://raw.githubusercontent.com/taurus-industries/stardust-userscripts/main/hubspot-business-info.user.js
// @downloadURL  https://raw.githubusercontent.com/taurus-industries/stardust-userscripts/main/hubspot-business-info.user.js
// ==/UserScript==

// Status: untested against the live HubSpot form. HubSpot keeps forms, email, CTAs and other tools
// off in a new account until it is told about the business. This helper fills that form's text
// fields with what Stardust knows, and shows a panel with what it filled and which fields it left
// for you. It never clicks, submits or sends anything: you check the form and submit it yourself.
//
// The values come from the link Stardust hands you, in the address after the #:
//   #stardust-company=Example&stardust-website=https://example.com
// with stardust-industry and stardust-size when the business file has them. The script reads them
// as the page starts, keeps them only in memory, and fills the form when it appears, also after
// you move to another HubSpot page in the same tab. A value that looks wrong fills nothing.

'use strict';

const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const KEYS = { company: 'stardust-company', website: 'stardust-website', industry: 'stardust-industry', size: 'stardust-size' };

function plainText(v) { return typeof v === 'string' && v.length > 0 && v.length <= 120 && v === v.trim() && !/[\x00-\x1f<>]/.test(v); }

/** Reads and checks the values from the page address's # part. Returns null if absent, throws if wrong. */
function parseRequest(hash) {
  const raw = String(hash ?? '').replace(/^#/, '');
  if (!raw.includes('stardust-company=')) return null;
  const params = new URLSearchParams(raw);
  const company = params.get(KEYS.company) ?? '';
  if (!plainText(company)) throw new Error('The business name in the link is missing or not plain text.');
  const out = { company };
  const website = params.get(KEYS.website);
  if (website !== null) {
    let url = null;
    try { url = new URL(website); } catch { /* reported below */ }
    if (!url || url.protocol !== 'https:' || !HOST.test(url.hostname) || url.username || url.password || url.port || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')
      || website !== `https://${url.hostname}`) {
      throw new Error('The website in the link is not a plain https address.');
    }
    out.website = website;
  }
  for (const k of ['industry', 'size']) {
    const v = params.get(KEYS[k]);
    if (v === null) continue;
    if (!plainText(v)) throw new Error(`The ${k} in the link is not plain text.`);
    out[k] = v;
  }
  return out;
}

/** The fields to fill, in order: name, how a field's label reads, and the value. */
function targets(values) {
  const t = [['Company name', /(company|business|organi[sz]ation)\s*name|^\s*(company|business)\s*\*?\s*$/i, values.company]];
  if (values.website) t.push(['Website', /website|domain|\burl\b/i, values.website]);
  if (values.industry) t.push(['Industry', /industry/i, values.industry]);
  if (values.size) t.push(['Company size', /size|employees|how many people/i, values.size]);
  return t;
}

/** How a field is named on the page: its aria label, placeholder, label elements and aria-labelledby. */
function labelOf(doc, el) {
  const parts = [el.getAttribute?.('aria-label'), el.getAttribute?.('placeholder'), ...[...(el.labels ?? [])].map((l) => l.textContent)];
  for (const id of String(el.getAttribute?.('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) parts.push(doc.getElementById?.(id)?.textContent);
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** Sets a text field the way a person typing would, so the page's own code sees the change. */
function setValue(win, el, value) {
  const proto = Object.getPrototypeOf(el);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
}

const TEXT_FIELDS = 'input[type="text"], input:not([type]), input[type="url"], textarea';

/**
 * Fills each empty text field whose label matches one of the values. Fills nothing that already
 * has a value and presses nothing. Returns what it filled, and the labels of the form's other
 * fields that are still empty, which are yours to fill.
 */
function fill(win, doc, values) {
  const fields = [...doc.querySelectorAll(TEXT_FIELDS)].filter((f) => !f.disabled && !f.readOnly);
  const filled = [];
  const used = new Set();
  for (const [name, pattern, value] of targets(values)) {
    const el = fields.find((f) => !used.has(f) && !f.value && pattern.test(labelOf(doc, f)) && !/search/i.test(labelOf(doc, f)));
    if (el) { setValue(win, el, value); used.add(el); filled.push(name); }
  }
  const blank = [...doc.querySelectorAll(`${TEXT_FIELDS}, select`)]
    .filter((f) => !used.has(f) && !f.value && !f.disabled && f.getAttribute?.('type') !== 'hidden')
    .map((f) => labelOf(doc, f)).filter((l) => l && !/search/i.test(l));
  return { filled, blank: [...new Set(blank)] };
}

const PANEL = 'data-stardust-helper';

function panel(win, doc, values, note) {
  doc.querySelector?.(`[${PANEL}="hubspot-business-info"]`)?.remove();
  const box = doc.createElement('div');
  box.setAttribute(PANEL, 'hubspot-business-info');
  box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:420px;background:#fff;color:#111;border:2px solid #a3470b;border-radius:8px;padding:12px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2)';
  const title = doc.createElement('strong');
  title.textContent = 'Stardust: business info for HubSpot. Check it, then submit it yourself';
  box.appendChild(title);
  const list = doc.createElement('ul');
  for (const [name, , value] of values ? targets(values) : []) {
    const li = doc.createElement('li');
    li.textContent = `${name}: ${value} `;
    const copy = doc.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.addEventListener('click', () => win.navigator.clipboard?.writeText(value));
    li.appendChild(copy);
    list.appendChild(li);
  }
  box.appendChild(list);
  const p = doc.createElement('p');
  p.setAttribute('data-stardust-note', '');
  p.textContent = note;
  box.appendChild(p);
  doc.body.appendChild(box);
  return box;
}

/** The panel's note for what the last fill did. */
function noteFor({ filled, blank }) {
  const did = filled.length ? `Filled: ${filled.join(', ')}.` : 'The form is not on this page yet, or its fields were already filled.';
  const left = blank.length ? ` Left for you: ${blank.join(', ')}.` : '';
  return `${did}${left} Stardust's business file has nothing for the other fields. It never submits.`;
}

function run(win, doc) {
  let values;
  try { values = parseRequest(win.location.hash); } catch (e) {
    const show = () => panel(win, doc, null, `Stardust link refused: ${e.message} Nothing was filled.`);
    if (doc.body) show(); else doc.addEventListener('DOMContentLoaded', show);
    return;
  }
  if (!values) return;
  const start = () => {
    const box = panel(win, doc, values, 'Waiting for the business info form. Open it from HubSpot\'s "Give more information" notice.');
    const noteEl = box.querySelector('[data-stardust-note]');
    const done = new Set();
    let last = '';
    let timer = null;
    const fillOnce = () => {
      timer = null;
      const result = fill(win, doc, values);
      for (const n of result.filled) done.add(n);
      if (!done.size && !result.blank.length) return;
      const note = noteFor({ filled: [...done], blank: result.blank });
      if (note !== last) { last = note; noteEl.textContent = note; }
    };
    // HubSpot changes its page often; fill at most a few times a second.
    new win.MutationObserver(() => { timer ??= win.setTimeout(fillOnce, 300); }).observe(doc.body, { childList: true, subtree: true });
    fillOnce();
  };
  if (doc.body) start(); else doc.addEventListener('DOMContentLoaded', start);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseRequest, targets, fill, noteFor, panel };
} else {
  run(window, document);
}
