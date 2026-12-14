// ==UserScript==
// @name         Stardust: Gmail routing for support@ to HubSpot
// @namespace    https://github.com/taurus-industries/stardust-userscripts
// @version      0.1.0
// @description  Fills Google Admin's Gmail routing rule that copies a support@ group's mail to its HubSpot forwarding address. Never presses Save.
// @match        https://admin.google.com/ac/apps/gmail/routing*
// @grant        none
// @run-at       document-idle
// @noframes
// @updateURL    https://raw.githubusercontent.com/taurus-industries/stardust-userscripts/main/gmail-routing.user.js
// @downloadURL  https://raw.githubusercontent.com/taurus-industries/stardust-userscripts/main/gmail-routing.user.js
// ==/UserScript==

// Status: untested against the live Google Admin screen. Google's markup changes without notice,
// so the script only fills fields it can find by their label and shows every value in a panel to
// copy by hand. It never clicks, saves or submits anything: you press Save yourself.
//
// The values come from the link Stardust hands you, in the address after the #:
//   #stardust-from=support@example.com&stardust-to=example@123456.hs-inbox.com
// The same checks as Stardust's own forwarding rule apply: the "to" address must be a HubSpot
// hosted address (hs-inbox.com or hubspot.inbox.com) and must differ from the "from" address.

'use strict';

const EMAIL = /^[a-z0-9][a-z0-9._+-]{0,62}@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;
const HOSTED = /^[^@]+@[a-z0-9-]+\.(?:hs-inbox\.com|hubspot\.inbox\.com)$/;

function isEmail(x) { return typeof x === 'string' && x.length <= 254 && EMAIL.test(x); }
function isHosted(x) { return isEmail(x) && HOSTED.test(x); }

/** Reads and checks the two addresses from the page address's # part. Returns null if absent, throws if wrong. */
function parseRequest(hash) {
  const raw = String(hash ?? '').replace(/^#/, '');
  if (!raw.includes('stardust-from=') && !raw.includes('stardust-to=')) return null;
  const params = new URLSearchParams(raw);
  const from = (params.get('stardust-from') ?? '').trim().toLowerCase();
  const to = (params.get('stardust-to') ?? '').trim().toLowerCase();
  if (!isEmail(from)) throw new Error('The support address in the link is not an email address.');
  if (!isHosted(to)) throw new Error('The forwarding address in the link is not a HubSpot hosted address.');
  if (from === to) throw new Error('The two addresses are the same, which would loop mail.');
  return { from, to };
}

/** The rule as Stardust writes it, as the steps you check on the screen. */
function ruleValues({ from, to }) {
  return {
    description: `Stardust ${from} to HubSpot`,
    steps: [
      ['Description', `Stardust ${from} to HubSpot`],
      ['Email messages to affect', 'Inbound'],
      ['Envelope filter', `Only affect specific envelope recipients, Single recipient: ${from}`],
      ['Also deliver to', `Add more recipients, then add ${to}`],
      ['Account types to affect', 'Groups'],
      ['Spam', 'Do not deliver spam to this recipient'],
    ],
    envelopeRecipient: from,
    additionalRecipient: to,
  };
}

const labelOf = (el) => [el.getAttribute?.('aria-label'), el.getAttribute?.('placeholder'), el.labels?.[0]?.textContent]
  .filter(Boolean).join(' ');

/** Sets a text field the way a person typing would, so the page's own code sees the change. */
function setValue(win, el, value) {
  const proto = Object.getPrototypeOf(el);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
}

/**
 * Fills each empty text field whose label matches. Fills nothing that already has a value and
 * presses nothing. Returns the names it filled.
 */
function fillVisible(win, doc, values) {
  const targets = [
    ['description', /short description|description/i, values.description],
    ['envelope recipient', /envelope recipient|email address/i, values.envelopeRecipient],
  ];
  const used = new Set();
  const names = [];
  const fields = [...doc.querySelectorAll('input[type="text"], input:not([type]), input[type="email"], textarea')];
  for (const [name, pattern, value] of targets) {
    const el = fields.find((f) => !f.value && !used.has(f) && pattern.test(labelOf(f)));
    if (el) { setValue(win, el, value); used.add(el); names.push(name); }
  }
  return names;
}

function panel(win, doc, values, note) {
  const box = doc.createElement('div');
  box.setAttribute('data-stardust-helper', 'gmail-routing');
  box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:420px;background:#fff;color:#111;border:2px solid #a3470b;border-radius:8px;padding:12px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2)';
  const title = doc.createElement('strong');
  title.textContent = 'Stardust: routing rule to add, then press Save yourself';
  box.appendChild(title);
  const list = doc.createElement('ol');
  for (const [label, value] of values.steps) {
    const li = doc.createElement('li');
    li.textContent = `${label}: ${value} `;
    if (/@/.test(value)) {
      const copy = doc.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Copy address';
      const addr = value.match(/[^\s,:]+@[^\s,]+/)[0];
      copy.addEventListener('click', () => win.navigator.clipboard?.writeText(addr));
      li.appendChild(copy);
    }
    list.appendChild(li);
  }
  box.appendChild(list);
  const p = doc.createElement('p');
  p.textContent = note;
  box.appendChild(p);
  doc.body.appendChild(box);
  return box;
}

function run(win, doc) {
  let request;
  try { request = parseRequest(win.location.hash); } catch (e) {
    panel(win, doc, { steps: [] }, `Stardust link refused: ${e.message} Nothing was filled.`);
    return;
  }
  if (!request) return;
  const values = ruleValues(request);
  panel(win, doc, values, 'Open Configure (or Add another rule). Fields the helper finds are filled as the dialog opens. It never presses Save.');
  const fillOnce = () => fillVisible(win, doc, values);
  new win.MutationObserver(fillOnce).observe(doc.body, { childList: true, subtree: true });
  fillOnce();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseRequest, ruleValues, fillVisible, isHosted, panel };
} else {
  run(window, document);
}
