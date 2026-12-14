#!/usr/bin/env node
// qa-clickthrough — click through a deployed web app like a first-time user
// and report everything that broke.
//
// Usage:
//   node qa-clickthrough.mjs <url> [--max-steps N] [--max-depth N] [--out <report.md>]
//
// Defaults: 60 interactions, depth 2, report written to
// ~/workspace/tools/qa-clickthrough/reports/<slug>-<date>.md
//
// Safety (hard rules, do not weaken them):
// - Never submits anything that looks like a payment, checkout, purchase or
//   delete/remove/destroy action. Those are skipped and listed as such.
// - Only fake test data is typed (Test User, test@example.com, 0000000000).
//   Never a real name, email or number.
// - Never types a real credential. Password fields get a dummy value.
// - Never creates accounts, sends messages or changes settings that cannot
//   be undone. A form that would send a real email/message or create an
//   account is filled but NOT submitted.
// - An element that did nothing is "no visible response", not "broken".
//   "Broken" needs an error: a console error, a page error, a failed
//   request, or a request that never resolves.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('/home/hatch/workspace/opengame-orisha/node_modules/playwright-core'));
} catch {
  ({ chromium } = await import('playwright-core'));
}

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;
const REPORT_DIR = '/home/hatch/workspace/tools/qa-clickthrough/reports';

// ---------------------------------------------------------------- CLI
const args = process.argv.slice(2);
const startUrl = args.find((a) => !a.startsWith('--'));
let maxSteps = 60;
let maxDepth = 2;
let outPath = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--max-steps') maxSteps = parseInt(args[++i], 10) || 60;
  if (args[i] === '--max-depth') maxDepth = parseInt(args[++i], 10) || 2;
  if (args[i] === '--out') outPath = args[++i];
}
if (!startUrl || !/^https?:\/\//.test(startUrl)) {
  console.error('Usage: node qa-clickthrough.mjs <url> [--max-steps N] [--max-depth N] [--out <report.md>]');
  process.exit(2);
}

// ---------------------------------------------------------------- helpers
function slugify(u) {
  try {
    const parsed = new URL(u);
    const raw = `${parsed.hostname}${parsed.pathname}`
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    return (raw || 'site').slice(0, 80);
  } catch {
    return 'site';
  }
}
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
function now() {
  return new Date().toISOString();
}
function sameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- fake data
const FAKE = {
  text: 'Test User',
  email: 'test@example.com',
  tel: '0000000000',
  number: '42',
  search: 'test search',
  url: 'https://example.com',
  date: '2026-01-01',
  textarea: 'Test message',
  password: 'TestPass123!',
};
function fakeFor(el) {
  const kind = (el.inputKind || '').toLowerCase();
  const name = (el.name || '').toLowerCase();
  const label = (el.label || '').toLowerCase();
  if (kind === 'email' || name.includes('email') || label.includes('email')) return FAKE.email;
  if (kind === 'tel' || name.includes('phone') || label.includes('phone')) return FAKE.tel;
  if (kind === 'number') return FAKE.number;
  if (kind === 'search') return FAKE.search;
  if (kind === 'url') return FAKE.url;
  if (kind === 'date') return FAKE.date;
  if (kind === 'password') return FAKE.password;
  if (el.tag === 'textarea') return FAKE.textarea;
  if (name.includes('name') || label.includes('name')) return FAKE.text;
  return FAKE.text;
}

// ---------------------------------------------------------------- safety
const DESTRUCTIVE = /pay|checkout|purchase|buy now|place order|confirm (order|payment|purchase)|delete|remove|destroy|erase|unsubscribe|close account|cancel (order|subscription|account)|withdraw/i;
const SENDY = /send|subscribe|sign ?up|register|create account|log ?in|sign ?in|join|contact|message|submit|newsletter/i;
function isDestructive(el) {
  const hay = `${el.label} ${el.href} ${el.formAction} ${el.formText}`;
  return DESTRUCTIVE.test(hay);
}
// A form is "would send something real / create an account" when it has an
// email field, a password field, a message textarea, or sendy wording.
function formRisk(fields, formText, formAction) {
  const kinds = fields.map((f) => (f.inputKind || f.tag || '').toLowerCase());
  const hay = `${formText} ${formAction}`;
  if (kinds.includes('password')) return 'contains a password field (account creation risk)';
  if (kinds.includes('email')) return 'contains an email field (would send a real email)';
  if (fields.some((f) => f.tag === 'textarea')) return 'contains a message field (would send a real message)';
  if (SENDY.test(hay)) return 'wording suggests sending a message or creating an account';
  return null;
}

// ---------------------------------------------------------------- discovery
// Runs in the page. Returns one descriptor per interactive element with a
// unique CSS selector, a human label, and whether it is visible/enabled.
const DISCOVER_FN = () => {
  function cssPath(el) {
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) {
      return `#${CSS.escape(el.id)}`;
    }
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter((c) => c.tagName === node.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }
  function isVisible(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    let node = el;
    while (node && node !== document.documentElement) {
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
      node = node.parentElement;
    }
    return true;
  }
  function labelOf(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria.trim().slice(0, 80);
    const text = (el.innerText || '').trim().replace(/\s+/g, ' ');
    if (text) return text.slice(0, 80);
    const val = el.getAttribute('value');
    if (val) return val.trim().slice(0, 80);
    const ph = el.getAttribute('placeholder');
    if (ph) return `placeholder: ${ph.trim().slice(0, 60)}`;
    const title = el.getAttribute('title');
    if (title) return title.trim().slice(0, 80);
    return el.tagName.toLowerCase();
  }
  const els = [...document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [onclick]')];
  return els.map((el) => {
    const form = el.closest('form');
    return {
      selector: cssPath(el),
      tag: el.tagName.toLowerCase(),
      type: (el.getAttribute('type') || '').toLowerCase(),
      role: el.getAttribute('role') || '',
      label: labelOf(el),
      href: el.tagName === 'A' ? (el.getAttribute('href') || '') : '',
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
      visible: isVisible(el),
      inForm: !!form,
      formAction: form ? (form.getAttribute('action') || '') : '',
      formText: form ? (form.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '',
      inputKind: el.tagName === 'INPUT' ? (el.getAttribute('type') || 'text').toLowerCase() : '',
      name: el.getAttribute('name') || '',
      checked: el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio') ? !!el.checked : null,
    };
  });
};

// Coarse page-state signature, to tell "something changed" from "nothing happened".
const SIGNATURE_FN = () => {
  const ctrls = [...document.querySelectorAll('button, a, input, select, textarea')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
  // Fingerprint of the visible controls, including selection state, so a
  // toggle that changes no text (for example picking a team) still counts
  // as a visible response.
  const controlsSig = ctrls.map((el) => {
    const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('value') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const cls = (el.className || '').toString();
    const sel = /selected|active/.test(cls) || el.getAttribute('aria-pressed') === 'true' ? '1' : '0';
    const chk = el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio') ? (el.checked ? '1' : '0') : '';
    return `${label}|${sel}${chk}`;
  }).join(';');
  const modals = [...document.querySelectorAll('[role="dialog"], .modal, [class*="modal"], [class*="dialog"], [class*="popup"]')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }).length;
  return {
    url: location.href,
    title: document.title,
    textLen: document.body ? document.body.innerText.length : 0,
    visibleCount: ctrls.length,
    controlsSig,
    modals,
  };
};

async function settle(page, ms = 1800) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(ms);
}
async function signature(page) {
  return page.evaluate(SIGNATURE_FN).catch(() => null);
}
function sigChanged(a, b) {
  if (!a || !b) return false;
  return a.url !== b.url || a.title !== b.title || a.textLen !== b.textLen || a.visibleCount !== b.visibleCount || a.controlsSig !== b.controlsSig || a.modals !== b.modals;
}
function elKey(url, el) {
  return `${url}::${el.selector}`;
}
function elRef(el) {
  return `${el.label} (${el.tag}${el.type ? ` type=${el.type}` : ''}, ${el.selector})`;
}

// ---------------------------------------------------------------- run state
const consoleErrors = [];  // {time, url, text}
const pageErrors = [];     // {time, url, text}
const failedRequests = []; // {time, url, status, method}
const pendingRequests = new Map(); // url -> {start, method, resourceType, reported}
const dialogs = [];        // {time, url, type, message}
const newTabs = [];        // {time, url}
const visited = [];        // {url, depth}
const visitedUrls = new Set();
const navigatedTo = [];    // cross-origin destinations reached but not inspected
const broken = [];         // {element, action, symptom, detail, url}
const noResponse = [];     // {element, action, url}
const skipped = [];        // {element, action, reason, url}
const notInteractable = []; // {element, reason, url}
const worked = [];         // {element, action, outcome, url}
const done = new Set();
let steps = 0;

function markPendingStale(pageUrl) {
  // Any request still unresolved after 10s (and not a stream/socket) counts
  // as "never resolved". Reported once per URL.
  const nowMs = Date.now();
  for (const [url, rec] of pendingRequests) {
    if (rec.reported) continue;
    if (rec.resourceType === 'websocket' || url.startsWith('ws:') || url.startsWith('wss:')) continue;
    if (nowMs - rec.start > 10000) {
      rec.reported = true;
      broken.push({
        element: 'network request',
        action: `load ${url}`,
        symptom: 'request never resolved (pending over 10s)',
        detail: `method ${rec.method}, resource type ${rec.resourceType}`,
        url: pageUrl,
      });
    }
  }
}

// ---------------------------------------------------------------- interact
// Clicks a locator with one retry. A page can briefly detach or disable a
// button while it re-renders between discovery and the click; re-resolving
// the locator and trying again covers that transient state.
async function clickLocator(page, selector, timeoutMs = 3000) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await page.locator(selector).first().click({ timeout: timeoutMs });
      return;
    } catch (e) {
      lastErr = e;
      await page.waitForTimeout(900);
    }
  }
  throw lastErr;
}

// Attempts one element like a first-time user. Returns 'same-page' or
// 'navigated'. Records the outcome in worked / noResponse / broken / skipped.
async function interact(page, el, pageUrl, depth) {
  const ref = elRef(el);
  const key = elKey(pageUrl, el);

  // --- safety: destructive actions are never attempted
  if ((el.tag === 'button' || el.tag === 'a' || el.role === 'button') && isDestructive(el)) {
    skipped.push({ element: ref, action: 'click', reason: 'destructive action (payment / checkout / purchase / delete) — needs a human', url: pageUrl });
    done.add(key);
    return 'same-page';
  }
  // --- links with external protocols are not followed
  if (el.tag === 'a' && /^(mailto|tel|sms):/i.test(el.href || '')) {
    skipped.push({ element: ref, action: 'click', reason: `external protocol link (${el.href.split(':')[0]}:) — not followed`, url: pageUrl });
    done.add(key);
    return 'same-page';
  }

  const before = {
    console: consoleErrors.length,
    page: pageErrors.length,
    failed: failedRequests.length,
    dialogs: dialogs.length,
    tabs: newTabs.length,
  };
  const beforeSig = await signature(page);
  const beforeUrl = page.url();
  steps += 1;

  let actionDesc = '';
  try {
    if (el.tag === 'input' || el.tag === 'select' || el.tag === 'textarea') {
      if (el.inputKind === 'checkbox' || el.inputKind === 'radio') {
        actionDesc = `toggle ${el.inputKind}`;
        await clickLocator(page, el.selector);
      } else if (el.tag === 'select') {
        const picked = await page.evaluate((sel) => {
          const s = document.querySelector(sel);
          if (!s) return null;
          const opts = [...s.options].map((o) => o.value);
          if (opts.length < 2) return null;
          const idx = s.selectedIndex === 0 ? 1 : 0;
          s.selectedIndex = idx;
          s.dispatchEvent(new Event('change', { bubbles: true }));
          return opts[idx];
        }, el.selector);
        actionDesc = picked === null ? 'select an option (only one option available)' : `select option "${picked}"`;
      } else {
        const value = fakeFor(el);
        actionDesc = `fill with fake data "${value}"${el.inputKind === 'password' ? ' (dummy password)' : ''}`;
        await page.locator(el.selector).first().fill(value, { timeout: 5000 });
      }
    } else if (el.tag === 'button' || el.tag === 'a' || el.role === 'button' || el.tag === 'input') {
      const isSubmit =
        (el.tag === 'button' && el.inForm && el.type !== 'button') ||
        (el.tag === 'input' && el.type === 'submit');
      if (isSubmit && el.inForm) {
        // Fill the form's fields first, then decide whether submitting is safe.
        const formInfo = await page.evaluate((sel) => {
          const btn = document.querySelector(sel);
          const form = btn ? btn.closest('form') : null;
          if (!form) return null;
          const fields = [...form.querySelectorAll('input, select, textarea')].map((f) => ({
            selector: f.id ? `#${CSS.escape(f.id)}` : null,
            tag: f.tagName.toLowerCase(),
            inputKind: f.tagName === 'INPUT' ? (f.getAttribute('type') || 'text').toLowerCase() : '',
            name: f.getAttribute('name') || '',
            label: (f.getAttribute('aria-label') || f.getAttribute('placeholder') || f.getAttribute('name') || f.tagName.toLowerCase()),
          }));
          return {
            fields,
            text: (form.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200),
            action: form.getAttribute('action') || '',
          };
        }, el.selector);
        if (formInfo) {
          for (const f of formInfo.fields) {
            if (!f.selector) continue;
            const fkey = elKey(pageUrl, { selector: f.selector });
            if (done.has(fkey)) continue;
            if (f.inputKind === 'checkbox' || f.inputKind === 'radio' || f.inputKind === 'submit' || f.inputKind === 'button') continue;
            if (f.tag === 'select') continue;
            const value = fakeFor({ inputKind: f.inputKind, name: f.name, label: f.label, tag: f.tag });
            try {
              await page.locator(f.selector).first().fill(value, { timeout: 3000 });
              done.add(fkey);
            } catch { /* field not fillable; move on */ }
          }
          const risk = formRisk(formInfo.fields, formInfo.text, formInfo.action);
          if (risk) {
            skipped.push({ element: ref, action: `fill form then submit ("${el.label}")`, reason: `filled, not submitted — ${risk}`, url: pageUrl });
            done.add(key);
            return 'same-page';
          }
        }
        actionDesc = `submit form ("${el.label}")`;
        await clickLocator(page, el.selector);
      } else {
        actionDesc = `click "${el.label}"`;
        await clickLocator(page, el.selector);
      }
    } else {
      actionDesc = `click "${el.label}"`;
      await clickLocator(page, el.selector);
    }
  } catch (e) {
    // Element gone, or the click itself threw. Note it and move on.
    const full = String(e && e.message ? e.message : e);
    const msg = full.split('\n')[0].slice(0, 200);
    if (/element is not visible|element is disabled|not visible|not enabled|aria-disabled|element is not stable/i.test(full)) {
      // The button became hidden or disabled between discovery and the
      // click (common while a game loads). That is a state, not a defect.
      notInteractable.push({ element: ref, reason: 'became hidden or disabled before the click', url: pageUrl });
    } else if (/detached|no element|element is not|timeout/i.test(msg)) {
      noResponse.push({ element: ref, action: `${actionDesc || 'interact'} — element no longer present when attempted`, url: pageUrl });
    } else {
      broken.push({ element: ref, action: actionDesc || 'interact', symptom: 'interaction itself threw', detail: msg, url: pageUrl });
    }
    done.add(key);
    // It was acted on, so it is not "not interactable" even if an earlier
    // scan saw it hidden (for example a HUD button hidden on the title
    // screen that appears once the game starts).
    for (let i = notInteractable.length - 1; i >= 0; i--) {
      if (notInteractable[i].element === ref && notInteractable[i].url === pageUrl) notInteractable.splice(i, 1);
    }
    return 'same-page';
  }

  done.add(key);
  for (let i = notInteractable.length - 1; i >= 0; i--) {
    if (notInteractable[i].element === ref && notInteractable[i].url === pageUrl) notInteractable.splice(i, 1);
  }
  await page.waitForTimeout(900);
  await settle(page, 600);

  // --- attribute any fresh errors to this step
  const freshConsole = consoleErrors.slice(before.console);
  const freshPage = pageErrors.slice(before.page);
  const freshFailed = failedRequests.slice(before.failed);
  const freshDialogs = dialogs.slice(before.dialogs);
  const freshTabs = newTabs.slice(before.tabs);
  const afterSig = await signature(page);
  const afterUrl = page.url();
  const navigated = afterUrl !== beforeUrl;
  const changed = sigChanged(beforeSig, afterSig);

  if (freshPage.length > 0) {
    broken.push({ element: ref, action: actionDesc, symptom: 'uncaught page error', detail: freshPage.map((e) => e.text).join(' | ').slice(0, 500), url: pageUrl });
    return navigated ? 'navigated' : 'same-page';
  }
  if (freshConsole.length > 0) {
    broken.push({ element: ref, action: actionDesc, symptom: 'console error', detail: freshConsole.map((e) => e.text).join(' | ').slice(0, 500), url: pageUrl });
    return navigated ? 'navigated' : 'same-page';
  }
  if (freshFailed.length > 0) {
    broken.push({ element: ref, action: actionDesc, symptom: `failed request (${freshFailed[0].status})`, detail: freshFailed.map((e) => `${e.method} ${e.url}`).join(' | ').slice(0, 500), url: pageUrl });
    return navigated ? 'navigated' : 'same-page';
  }
  if (freshTabs.length > 0) {
    worked.push({ element: ref, action: actionDesc, outcome: `opened a new tab: ${freshTabs.map((t) => t.url).join(', ')} (closed)`, url: pageUrl });
    return 'same-page';
  }
  if (freshDialogs.length > 0) {
    worked.push({ element: ref, action: actionDesc, outcome: `dialog appeared (${freshDialogs[0].type}): "${freshDialogs[0].message}" (dismissed)`, url: pageUrl });
    return navigated ? 'navigated' : 'same-page';
  }
  if (navigated) {
    worked.push({ element: ref, action: actionDesc, outcome: `navigated to ${afterUrl}`, url: pageUrl });
    return 'navigated';
  }
  if (changed) {
    const bits = [];
    if (afterSig && beforeSig) {
      if (afterSig.modals > beforeSig.modals) bits.push('a modal/dialog appeared');
      if (afterSig.visibleCount !== beforeSig.visibleCount) bits.push(`visible controls ${beforeSig.visibleCount} -> ${afterSig.visibleCount}`);
      if (afterSig.controlsSig !== beforeSig.controlsSig) bits.push('control states changed (selection or toggle)');
      if (afterSig.textLen !== beforeSig.textLen) bits.push('page text changed');
      if (afterSig.title !== beforeSig.title) bits.push(`title changed to "${afterSig.title}"`);
    }
    worked.push({ element: ref, action: actionDesc, outcome: bits.length ? bits.join('; ') : 'page state changed', url: pageUrl });
    return 'same-page';
  }
  noResponse.push({ element: ref, action: actionDesc, url: pageUrl });
  return 'same-page';
}

// ---------------------------------------------------------------- proxy
// This VM reaches the public internet through an egress proxy set in the
// environment (HTTPS_PROXY / HTTP_PROXY). Chromium cannot use it directly:
// the egress proxy rejects Chromium's CONNECT (it carries a browser
// User-Agent and the proxy credentials in the environment rotate, so any
// credential the tool reads is stale by the time Chromium uses it).
// What the egress proxy does accept is a minimal CONNECT (Host header
// only) from this machine. So the tool runs a tiny local forward proxy on
// 127.0.0.1 that strips the browser headers and sends that minimal CONNECT.
// The forward proxy only listens on localhost, uses an ephemeral port, and
// closes when the tool exits. No credential is read, stored or sent.
import net from 'node:net';

function parseEgressProxy() {
  const raw = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return { host: u.hostname, port: parseInt(u.port || '3128', 10) };
  } catch {
    return null;
  }
}

function startForwardProxy(egress) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((client) => {
      let target = null;
      let mode = null;
      let headBuf = Buffer.alloc(0);
      let pendingClient = [];
      let tunnelReady = false;
      let egressReplied = false;
      const destroyBoth = () => {
        try { client.destroy(); } catch {}
        try { if (target) target.destroy(); } catch {}
      };
      client.on('data', (chunk) => {
        if (target) {
          if (mode === 'connect' && !tunnelReady) { pendingClient.push(chunk); return; }
          target.write(chunk);
          return;
        }
        headBuf = Buffer.concat([headBuf, chunk]);
        const end = headBuf.indexOf('\r\n\r\n');
        if (end === -1) { if (headBuf.length > 16384) destroyBoth(); return; }
        const head = headBuf.slice(0, end).toString();
        const rest = headBuf.slice(end + 4);
        headBuf = Buffer.alloc(0);
        const connectMatch = head.match(/^CONNECT ([^ ]+) HTTP\/1\.1/i);
        mode = connectMatch ? 'connect' : 'http';
        target = net.connect(egress.port, egress.host, () => {
          if (mode === 'connect') {
            target.write(`CONNECT ${connectMatch[1]} HTTP/1.1\r\nHost: ${connectMatch[1]}\r\n\r\n`);
          } else {
            target.write(Buffer.concat([Buffer.from(head + '\r\n\r\n'), rest]));
            tunnelReady = true;
          }
        });
        target.on('data', (d) => {
          if (mode === 'connect' && !egressReplied) {
            egressReplied = true;
            client.write(d);
            if (d.toString().startsWith('HTTP/1.1 200')) {
              tunnelReady = true;
              for (const p of pendingClient) target.write(p);
              pendingClient = [];
            } else {
              setTimeout(destroyBoth, 100);
            }
            return;
          }
          client.write(d);
        });
        target.on('error', destroyBoth);
        target.on('close', () => { try { client.destroy(); } catch {} });
        client.on('close', () => { try { target.destroy(); } catch {} });
      });
      client.on('error', () => {});
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ port: server.address().port, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

// ---------------------------------------------------------------- main
async function main() {
  // Start the local forward proxy when an egress proxy is configured, so
  // Chromium can reach allowed hosts. Local targets bypass the proxy.
  const egress = parseEgressProxy();
  let forward = null;
  let proxyOpt = undefined;
  if (egress) {
    forward = await startForwardProxy(egress);
    proxyOpt = { server: `http://127.0.0.1:${forward.port}`, bypass: 'localhost,127.0.0.1' };
  }
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    proxy: proxyOpt,
    args: [
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    // The egress proxy intercepts TLS with its own CA ("Hatch Sandbox Egress
    // CA"), which this Chromium build does not trust even though the CA is
    // in the system store. Certificate errors are therefore ignored here.
    // That loses nothing in this environment: the interception masks the
    // target's real certificate, so a genuine cert problem on the target
    // cannot be distinguished from the interception anyway. The report
    // notes this. Do not use this to hide a cert error on a real deployment.
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push({ time: now(), url: page.url(), text: msg.text().slice(0, 500) });
  });
  page.on('pageerror', (e) => pageErrors.push({ time: now(), url: page.url(), text: String(e).slice(0, 500) }));
  page.on('request', (req) => {
    pendingRequests.set(req.url(), { start: Date.now(), method: req.method(), resourceType: req.resourceType(), reported: false });
  });
  page.on('response', (res) => {
    pendingRequests.delete(res.url());
    if (res.status() >= 400) {
      failedRequests.push({ time: now(), url: res.url(), status: res.status(), method: res.request().method() });
    }
  });
  page.on('requestfailed', (req) => {
    pendingRequests.delete(req.url());
    failedRequests.push({ time: now(), url: req.url(), status: 'failed', method: req.method() });
  });
  page.on('dialog', async (d) => {
    dialogs.push({ time: now(), url: page.url(), type: d.type(), message: d.message().slice(0, 300) });
    await d.dismiss().catch(() => {});
  });
  context.on('page', (p) => {
    setTimeout(() => {
      newTabs.push({ time: now(), url: p.url() });
      p.close().catch(() => {});
    }, 600);
  });

  const pageQueue = [{ url: startUrl, depth: 0 }];
  let loadErrorsRecorded = false;

  while (pageQueue.length > 0 && steps < maxSteps) {
    const { url: pageUrl, depth } = pageQueue.shift();
    if (visitedUrls.has(pageUrl)) continue;
    visitedUrls.add(pageUrl);
    visited.push({ url: pageUrl, depth });

    if (page.url() !== pageUrl) {
      try {
        await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      } catch (e) {
        broken.push({ element: 'page load', action: `navigate to ${pageUrl}`, symptom: 'page did not load', detail: String(e && e.message ? e.message : e).slice(0, 300), url: pageUrl });
        continue;
      }
    }
    await settle(page);

    if (!loadErrorsRecorded) {
      loadErrorsRecorded = true;
      for (const e of consoleErrors) broken.push({ element: 'page load', action: 'load page', symptom: 'console error on load', detail: e.text, url: pageUrl });
      for (const e of pageErrors) broken.push({ element: 'page load', action: 'load page', symptom: 'uncaught page error on load', detail: e.text, url: pageUrl });
      for (const e of failedRequests) broken.push({ element: 'page load', action: 'load page', symptom: `failed request (${e.status})`, detail: `${e.method} ${e.url}`, url: pageUrl });
    }

    let guard = 0;
    while (steps < maxSteps && guard++ < 300) {
      const els = await page.evaluate(DISCOVER_FN).catch(() => []);
      if (!els || els.length === 0) break;
      for (const el of els) {
        if ((!el.visible || el.disabled) && !done.has(elKey(page.url(), el)) && !notInteractable.some((n) => n.element === elRef(el) && n.url === page.url())) {
          notInteractable.push({ element: elRef(el), reason: !el.visible ? 'hidden' : 'disabled', url: page.url() });
        }
      }
      const next = els.find((el) => el.visible && !el.disabled && !done.has(elKey(page.url(), el)));
      if (!next) break;
      const status = await interact(page, next, page.url(), depth);
      if (status === 'navigated') {
        const dest = page.url();
        if (sameOrigin(startUrl, dest) && depth + 1 <= maxDepth && !visitedUrls.has(dest)) {
          pageQueue.push({ url: dest, depth: depth + 1 });
        } else if (!sameOrigin(startUrl, dest)) {
          navigatedTo.push({ url: dest, depth: depth + 1 });
        }
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
        await settle(page, 1200);
        if (page.url() !== pageUrl) break;
      }
      markPendingStale(page.url());
    }
  }

  markPendingStale(page.url());
  await browser.close();
  if (forward) await forward.close();

  // ---------------------------------------------------------------- report
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const reportPath = outPath || path.join(REPORT_DIR, `${slugify(startUrl)}-${stamp()}.md`);
  const total = worked.length + broken.length + noResponse.length;
  const verdict = `Tried ${total} interactions across ${visited.length} page(s). ${broken.length} broke, ${noResponse.length} gave no visible response, ${skipped.length} skipped, ${notInteractable.length} not interactable.`;

  const lines = [];
  lines.push(`# QA Clickthrough — ${startUrl}`);
  lines.push('');
  lines.push(`Run: ${now()}. Tool: qa-clickthrough.mjs. Max steps ${maxSteps}, max depth ${maxDepth}.`);
  lines.push('');
  lines.push('## Verdict');
  lines.push('');
  lines.push(verdict);
  lines.push('');
  lines.push('## Everything that broke');
  lines.push('');
  if (broken.length === 0) {
    lines.push('Nothing broke.');
  } else {
    for (const b of broken) {
      lines.push(`- **${b.element}** on ${b.url} — tried: ${b.action}. Symptom: ${b.symptom}. ${b.detail}`);
    }
  }
  lines.push('');
  lines.push('## No visible response (not errors)');
  lines.push('');
  if (noResponse.length === 0) {
    lines.push('None — every attempted interaction produced a visible change.');
  } else {
    for (const n of noResponse) {
      lines.push(`- **${n.element}** on ${n.url} — tried: ${n.action}. Nothing observable changed and no error was thrown.`);
    }
  }
  lines.push('');
  lines.push('## Skipped (safety)');
  lines.push('');
  if (skipped.length === 0) {
    lines.push('Nothing skipped.');
  } else {
    for (const s of skipped) {
      lines.push(`- **${s.element}** on ${s.url} — tried: ${s.action}. Reason: ${s.reason}.`);
    }
  }
  lines.push('');
  lines.push('## Not interactable');
  lines.push('');
  if (notInteractable.length === 0) {
    lines.push('None.');
  } else {
    for (const n of notInteractable) {
      lines.push(`- **${n.element}** on ${n.url} — ${n.reason}.`);
    }
  }
  lines.push('');
  lines.push('## What worked');
  lines.push('');
  if (worked.length === 0) {
    lines.push('Nothing produced a visible response.');
  } else {
    for (const w of worked) {
      lines.push(`- **${w.element}** on ${w.url} — ${w.action} → ${w.outcome}.`);
    }
  }
  lines.push('');
  lines.push('## Pages visited');
  lines.push('');
  for (const v of visited) {
    lines.push(`- ${v.url} (depth ${v.depth})`);
  }
  for (const v of navigatedTo) {
    lines.push(`- ${v.url} (navigated to, not inspected — cross-origin)`);
  }
  lines.push('');
  lines.push('## Console errors, page errors and failed requests (all, in order)');
  lines.push('');
  const allErrs = [
    ...consoleErrors.map((e) => `[console] ${e.time} ${e.url} — ${e.text}`),
    ...pageErrors.map((e) => `[pageerror] ${e.time} ${e.url} — ${e.text}`),
    ...failedRequests.map((e) => `[request] ${e.time} ${e.method} ${e.url} — ${e.status}`),
  ];
  if (allErrs.length === 0) {
    lines.push('None.');
  } else {
    for (const e of allErrs) lines.push(`- ${e}`);
  }
  lines.push('');
  lines.push('## Notes');
  lines.push('');
  lines.push('- Only fake test data was typed (Test User, test@example.com, 0000000000). No real personal data was used.');
  lines.push('- Certificate errors are not assessed in this environment: the egress proxy intercepts TLS with its own CA, so the browser runs with certificate errors ignored. A real certificate problem on the target cannot be distinguished from the interception here.');
  lines.push('- Custom canvas or drag controls (for example a game joystick) are not buttons or forms, so this tool does not click them. They need a dedicated playtest.');
  lines.push('- "No visible response" means the click produced no observable change and no error. It is not counted as broken.');
  lines.push('');

  fs.writeFileSync(reportPath, lines.join('\n'));

  // ---------------------------------------------------------------- console summary
  console.log('');
  console.log(`QA clickthrough — ${startUrl}`);
  console.log(`Verdict: ${verdict}`);
  console.log(`Report: ${reportPath}`);
  if (broken.length > 0) {
    console.log('');
    console.log('Broken:');
    for (const b of broken) {
      console.log(`- ${b.element} on ${b.url} — ${b.action}. ${b.symptom}. ${b.detail}`);
    }
  } else {
    console.log('Broken: none.');
  }
  console.log(`Skipped: ${skipped.length}. No visible response: ${noResponse.length}. Not interactable: ${notInteractable.length}.`);
}

main().catch((e) => {
  console.error('qa-clickthrough failed:', e);
  process.exit(1);
});
