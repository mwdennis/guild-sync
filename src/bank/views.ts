import { config } from '../config.js';
import { CLASS_COLORS, esc, layout } from '../web/views.js';
import type { Device } from './api.js';
import type { AuditRow, Request, RequestStatus, StockRow, TabRow } from './db.js';
import { holding, type CartItem } from './requests.js';

export interface Viewer {
  csrf: string;
  officer: boolean;
  discordId: string;
  character: string;
  className: string | null;
  cartCount: number;
  openCount: number;
  flash?: { ok: boolean; text: string };
}

export type LogEntry = AuditRow & { item_name: string | null; item_quality: number | null; item_id: number | null };

/** Where officers download the addon and Windows app. The full list, because "latest" skips pre-releases. */
export const DOWNLOADS = 'https://github.com/mwdennis/guild-bank/releases';

const QUALITY = ['#9d9d9d', '#ffffff', '#1eff00', '#3f8fe8', '#b565f0', '#ff8000', '#e6cc80', '#00ccff'];

const CSS = `
  nav.bank { display:flex; gap:4px; flex-wrap:wrap; margin-bottom:16px; border-bottom:1px solid var(--line); }
  nav.bank a { color:var(--muted); text-decoration:none; font-weight:600; padding:10px 14px; border-bottom:2px solid transparent; margin-bottom:-1px; }
  nav.bank a:hover { color:var(--text); }
  nav.bank a[aria-current] { color:var(--gold); border-color:var(--gold); }
  nav.bank a.home { margin-left:auto; font-weight:400; }
  .count { display:inline-block; min-width:20px; text-align:center; font-size:.75rem; line-height:20px; border-radius:99px; background:var(--gold); color:#1a1408; margin-left:6px; padding:0 6px; }
  .alert.ok { border-left-color:var(--ok); background:#12221a; }
  .tools { display:flex; gap:10px; flex-wrap:wrap; margin-bottom:12px; }
  input, select, textarea { background:#0f1115; color:var(--text); border:1px solid #454c5a; border-radius:8px; padding:9px 12px; font:inherit; }
  input:focus-visible, select:focus-visible, textarea:focus-visible, .btn:focus-visible, nav a:focus-visible, summary:focus-visible { outline:2px solid var(--gold); outline-offset:2px; }
  .tools input[type=search] { flex:1 1 220px; min-width:0; }
  input[type=number] { width:78px; }
  textarea { width:100%; min-height:72px; resize:vertical; }
  table.list { width:100%; border-collapse:collapse; }
  table.list th { text-align:left; font-weight:600; color:var(--muted); font-size:.85rem; padding:6px 10px; border-bottom:1px solid var(--line); white-space:nowrap; }
  table.list td { padding:9px 10px; border-bottom:1px solid var(--line); vertical-align:middle; }
  table.list tr:last-child td { border-bottom:none; }
  table.list .num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .item { display:flex; align-items:center; gap:10px; font-weight:600; }
  .icon { position:relative; flex:none; width:32px; height:32px; border-radius:5px; border:1px solid var(--line); background:#0f1115; overflow:hidden; }
  .icon img { width:100%; height:100%; display:block; }
  .item.small .icon { width:22px; height:22px; border-radius:4px; } .item.small { font-weight:500; gap:8px; }
  .add { display:flex; gap:8px; justify-content:flex-end; }
  .btn-sm { padding:7px 12px; font-size:14px; }
  .btn-danger { background:transparent; color:#ff8f88; border:1px solid #6b3532; }
  .btn-text { background:none; border:0; color:var(--muted); font:inherit; font-size:.92rem; text-decoration:underline; cursor:pointer; padding:4px; }
  .req { padding:16px 20px; }
  .req-head { display:flex; gap:8px 14px; align-items:baseline; flex-wrap:wrap; margin-bottom:10px; }
  .req-head .when { margin-left:auto; }
  .req ul { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
  .req li { display:flex; gap:12px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
  .st { font-weight:600; font-size:.92rem; } .st-open { color:var(--warn); } .st-claimed { color:#6cb2ff; } .st-completed { color:var(--ok); } .st-declined { color:#ff8f88; } .st-cancelled { color:var(--muted); }
  .note { margin:10px 0 0; padding-left:12px; border-left:2px solid var(--line); overflow-wrap:anywhere; }
  .actions { display:flex; gap:10px; flex-wrap:wrap; align-items:flex-start; margin-top:14px; }
  details > summary { cursor:pointer; list-style:none; } details > summary::-webkit-details-marker { display:none; }
  details[open] { flex-basis:100%; } details form { margin-top:10px; display:flex; gap:10px; flex-wrap:wrap; } details form input[type=text] { flex:1 1 240px; min-width:0; }
  h2 { font-size:1.1rem; margin:26px 0 10px; }
  .card h2 { margin-top:0; }
  .empty { text-align:center; padding:36px 20px; color:var(--muted); } .empty b { display:block; color:var(--text); margin-bottom:4px; }
  .code { font:700 1.9rem/1.2 ui-monospace, Consolas, monospace; letter-spacing:.08em; color:var(--gold); margin:10px 0; }
  .check { display:flex; align-items:center; gap:10px; padding:6px 0; } .check input { width:18px; height:18px; accent-color:var(--gold); }
  .pager { display:flex; justify-content:space-between; gap:10px; margin-top:14px; }
  .log td { font-size:.95rem; } .log .when { white-space:nowrap; color:var(--muted); font-size:.88rem; } .log .what { overflow-wrap:anywhere; }
  .log a { color:var(--gold); }
  [hidden] { display:none !important; }
  @media (max-width:640px) {
    table.stock thead { display:none; }
    table.stock tr { display:grid; grid-template-columns:1fr auto; gap:4px 12px; padding:12px 0; border-bottom:1px solid var(--line); }
    table.stock td { border:0; padding:0; } table.stock td.num { align-self:center; } table.stock td.act { grid-column:1 / -1; margin-top:6px; }
    table.stock td.meta { display:none; }
    table.log tr { display:block; padding:10px 0; border-bottom:1px solid var(--line); } table.log thead { display:none; } table.log td { display:block; border:0; padding:0 0 2px; }
    .req-head .when { margin-left:0; flex-basis:100%; }
    .btn, nav.bank a { min-height:44px; } .btn-sm { min-height:40px; } .btn { display:inline-flex; align-items:center; justify-content:center; }
  }
`;

const isoDate = (sec: number) => new Date(sec * 1000).toISOString();
/** Shown in the visitor's own time zone by the script below; UTC without JavaScript. */
const time = (sec: number, approx = false) =>
  `<time datetime="${isoDate(sec)}"${approx ? ' data-approx' : ''}>${approx ? '~' : ''}${isoDate(sec).slice(0, 16).replace('T', ' ')} UTC</time>`;

const SCRIPT = `<script>
for (const t of document.querySelectorAll('time')) {
  const d = new Date(t.dateTime), o = { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' };
  if ('approx' in t.dataset) { o.minute = undefined; t.title = "The in-game bank log only gives the hour"; }
  t.textContent = ('approx' in t.dataset ? 'around ' : '') + d.toLocaleString([], o);
}
for (const i of document.querySelectorAll('.icon img')) { i.onerror = () => i.remove(); if (i.complete && !i.naturalWidth) i.remove(); }
</script>`;

function icon(id: number | null, quality: number | null): string {
  return `<span class="icon" style="border-color:${QUALITY[quality ?? 1] ?? QUALITY[1]}80">${id ? `<img src="/bank/icon/${id}" alt="" loading="lazy">` : ''}</span>`;
}
const itemName = (name: string, quality: number | null) => `<span style="color:${QUALITY[quality ?? 1] ?? QUALITY[1]}">${esc(name)}</span>`;
const item = (i: { item_id: number; name: string; quality: number }, small = false) =>
  `<span class="item${small ? ' small' : ''}">${icon(i.item_id, i.quality)}${itemName(i.name, i.quality)}</span>`;
const hidden = (v: Viewer, extra: Record<string, string> = {}) =>
  Object.entries({ csrf: v.csrf, ...extra }).map(([k, x]) => `<input type="hidden" name="${k}" value="${esc(x)}">`).join('');

type Tab = 'items' | 'cart' | 'requests' | 'log' | 'officer';
export function shell(v: Viewer, here: Tab, title: string, body: string, css = ''): string {
  const link = (id: Tab, href: string, label: string, n = 0) =>
    `<a href="${href}"${here === id ? ' aria-current="page"' : ''}>${label}${n ? `<span class="count">${n}</span>` : ''}</a>`;
  return layout(
    title,
    `<nav class="bank" aria-label="Guild bank">
      ${link('items', '/bank', 'Items')}${link('cart', '/bank/cart', 'Cart', v.cartCount)}${link('requests', '/bank/requests', 'My requests')}
      ${link('log', '/bank/log', 'Audit log')}${v.officer ? link('officer', '/bank/officer', 'Officers', v.openCount) : ''}
      <a class="home" href="/">Back to my character</a>
    </nav>
    ${v.flash ? `<div class="alert${v.flash.ok ? ' ok' : ''}" role="status">${esc(v.flash.text)}</div>` : ''}
    ${body}${SCRIPT}`,
    { wide: true, css: CSS + css, safety: false, sub: 'Guild bank' },
  );
}

// ---------- Items ----------

export function itemsPage(v: Viewer, items: StockRow[], tabs: TabRow[]): string {
  const shown = tabs.filter((t) => v.officer || t.visible);
  const byIdx = new Map(shown.map((t) => [t.idx, t]));
  const types = [...new Set(items.map((i) => i.type).filter(Boolean))].sort();
  if (!items.length) {
    const why = !tabs.length
      ? 'Contents appear after an officer opens the guild bank in game with the addon.'
      : shown.length ? 'The tabs you can see are empty right now.' : "The officers haven't made any bank tabs visible yet.";
    return shell(v, 'items', 'Guild bank', `<div class="card empty"><b>Nothing to show yet</b>${why}</div>`);
  }
  const rows = items
    .map((i) => {
      const where = i.tabs.map((t) => byIdx.get(t)).filter((t): t is TabRow => !!t);
      const canAsk = i.available > 0;
      return `<tr data-name="${esc(i.name.toLowerCase())}" data-tabs="${i.tabs.join(' ')}" data-type="${esc(i.type)}">
        <td class="wide">${item(i)}</td>
        <td class="meta muted">${esc(i.subtype || i.type)}${i.req_level > 1 ? `<br>Level ${i.req_level}` : ''}</td>
        <td class="meta muted">${where.map((t) => esc(t.name) + (t.visible ? '' : ' (hidden)')).join(', ')}</td>
        <td class="num">${i.stock}${i.available < i.stock ? `<br><span class="muted">${i.available} available</span>` : ''}</td>
        <td class="act">${
          canAsk
            ? `<form class="add" method="post" action="/bank/cart/add">${hidden(v, { key: i.key })}
                <input type="number" name="qty" value="1" min="1" max="${i.available}" required aria-label="How many ${esc(i.name)}"><button class="btn btn-gold btn-sm">Add</button></form>`
            : `<div class="add muted">${where.some((t) => t.visible) ? 'All requested' : 'Officers only'}</div>`
        }</td></tr>`;
    })
    .join('');
  const last = shown.reduce<TabRow | null>((a, t) => (!a || t.scanned_at > a.scanned_at ? t : a), null);
  return shell(v, 'items', 'Guild bank', `
    <div class="card">
      <div class="tools">
        <input type="search" id="q" placeholder="Search items" aria-label="Search items">
        <select id="tab" aria-label="Bank tab"><option value="">All tabs</option>${shown.map((t) => `<option value="${t.idx}">${esc(t.name)}</option>`).join('')}</select>
        <select id="type" aria-label="Item type"><option value="">All types</option>${types.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
      </div>
      <table class="list stock"><thead><tr><th>Item</th><th>Type</th><th>Tab</th><th class="num">In bank</th><th></th></tr></thead><tbody id="rows">${rows}</tbody></table>
      <p class="empty" id="none" hidden><b>No items match</b>Try a shorter search or another tab.</p>
    </div>
    ${last?.scanned_at ? `<p class="muted">Last updated ${time(last.scanned_at)} by ${esc(last.scanned_by)}.</p>` : ''}
    <script>
    (() => {
      const $ = (id) => document.getElementById(id), rows = [...$('rows').rows];
      const save = () => { try { sessionStorage.bank = JSON.stringify([$('q').value, $('tab').value, $('type').value]); } catch {} };
      const run = () => {
        const words = $('q').value.toLowerCase().split(/\\s+/).filter(Boolean); let n = 0;
        for (const r of rows) {
          const ok = words.every((w) => r.dataset.name.includes(w)) && (!$('tab').value || r.dataset.tabs.split(' ').includes($('tab').value)) && (!$('type').value || r.dataset.type === $('type').value);
          r.hidden = !ok; n += ok;
        }
        $('none').hidden = n > 0;
      };
      try { const s = JSON.parse(sessionStorage.bank || '[]'); ['q', 'tab', 'type'].forEach((id, i) => { if (s[i]) $(id).value = s[i]; }); } catch {}
      for (const id of ['q', 'tab', 'type']) $(id).addEventListener('input', () => { run(); save(); });
      run();
    })();
    </script>`);
}

// ---------- Cart ----------

export function cartPage(v: Viewer, items: CartItem[]): string {
  if (!items.length) {
    return shell(v, 'cart', 'Cart', `<div class="card empty"><b>Your cart is empty</b>Add items from the bank first.<div class="row" style="justify-content:center"><a class="btn btn-gold" href="/bank">Browse items</a></div></div>`);
  }
  const rows = items
    .map(
      (i) => `<li><span>${item(i)}${i.qty > i.available ? `<span class="st-declined">Only ${i.available} available now</span>` : ''}</span>
        <form class="add" method="post" action="/bank/cart/set">${hidden(v, { key: i.key })}
          <input type="number" name="qty" value="${i.qty}" min="1" max="${Math.max(1, i.available)}" required aria-label="How many ${esc(i.name)}">
          <button class="btn btn-ghost btn-sm">Update</button><button class="btn-text" name="remove" value="1" formnovalidate>Remove</button></form></li>`,
    )
    .join('');
  return shell(v, 'cart', 'Cart', `
    <div class="card req"><ul>${rows}</ul></div>
    <form class="card" method="post" action="/bank/checkout">${hidden(v)}
      <p style="margin:0 0 12px">Items go to <b style="color:${CLASS_COLORS[v.className ?? ''] ?? 'inherit'}">${esc(v.character)}</b> by mail or trade.</p>
      <label for="note">Note for the officers <span class="muted">(optional)</span></label>
      <textarea id="note" name="note" maxlength="300" style="margin-top:6px"></textarea>
      <div class="row"><button class="btn btn-gold">Send request</button><a class="btn btn-ghost" href="/bank">Keep browsing</a></div>
    </form>`);
}

// ---------- Requests ----------

const STATUS: Record<RequestStatus, string> = {
  open: 'Waiting for an officer', claimed: 'Claimed', completed: 'Delivered', declined: 'Declined', cancelled: 'Cancelled',
};

function requestCard(r: Request, opts: { who?: boolean; actions?: string }): string {
  const progress = (i: Request['items'][number]) => {
    if (r.status === 'completed' || (r.status !== 'claimed' && !i.delivered)) return '';
    if (i.delivered >= i.qty) return '<span class="st st-completed">Delivered</span>';
    if (i.delivered) return `<span class="muted">${i.delivered} of ${i.qty} delivered</span>`;
    if (i.pulled) return `<span class="muted">${i.pulled >= i.qty ? 'Taken from the bank' : `${i.pulled} of ${i.qty} taken from the bank`}</span>`;
    return '';
  };
  return `<div class="card req">
    <div class="req-head"><b>#${r.id}${opts.who ? ` · ${esc(r.character_name)}` : ''}</b>
      <span class="st st-${r.status}">${STATUS[r.status]}${r.status === 'claimed' ? ` by ${esc(r.claimed_name)}` : ''}</span>
      <span class="when muted">${time(r.created_at)}</span></div>
    <ul>${r.items.map((i) => `<li><span class="item small">${icon(i.item_id, i.quality)}<span>${i.qty}x ${itemName(i.name, i.quality)}</span></span>${progress(i)}</li>`).join('')}</ul>
    ${r.note ? `<p class="note">${esc(r.note)}</p>` : ''}
    ${r.reason ? `<p class="note"><b>${r.status === 'declined' ? 'Reason' : 'Delivery note'}:</b> ${esc(r.reason)}</p>` : ''}
    ${opts.actions ? `<div class="actions">${opts.actions}</div>` : ''}
  </div>`;
}

export function requestsPage(v: Viewer, requests: Request[]): string {
  if (!requests.length) {
    return shell(v, 'requests', 'My requests', `<div class="card empty"><b>No requests yet</b>Add items to your cart and send a request to the officers.<div class="row" style="justify-content:center"><a class="btn btn-gold" href="/bank">Browse items</a></div></div>`);
  }
  return shell(v, 'requests', 'My requests', requests
    .map((r) => {
      const canCancel = (r.status === 'open' || r.status === 'claimed') && r.items.every((i) => !i.pulled);
      return requestCard(r, {
        actions: canCancel ? `<form method="post" action="/bank/requests/${r.id}/cancel">${hidden(v)}<button class="btn btn-ghost btn-sm">Cancel request</button></form>` : '',
      });
    })
    .join(''));
}

// ---------- Officers ----------

export function officerPage(v: Viewer, d: { open: Request[]; claimed: Request[]; tabs: TabRow[]; devices: Device[]; code?: string }): string {
  const post = (r: Request, what: string, label: string, cls: string) =>
    `<form method="post" action="/bank/officer/requests/${r.id}/${what}">${hidden(v)}<button class="btn ${cls} btn-sm">${label}</button></form>`;
  const withReason = (r: Request, what: string, label: string, ask: string, cls: string) =>
    `<details><summary class="btn ${cls} btn-sm">${label}</summary><form method="post" action="/bank/officer/requests/${r.id}/${what}">${hidden(v)}
      <input type="text" name="reason" required maxlength="300" placeholder="${ask}" aria-label="${ask}"><button class="btn ${cls} btn-sm">Confirm</button></form></details>`;
  const declineBtn = (r: Request) => withReason(r, 'decline', 'Decline', 'Reason the member will see', 'btn-danger');

  const mine = d.claimed.filter((r) => r.claimed_by === v.discordId);
  const others = d.claimed.filter((r) => r.claimed_by !== v.discordId);
  const section = (title: string, list: Request[], actions: (r: Request) => string) =>
    list.length ? `<h2>${title}</h2>${list.map((r) => requestCard(r, { who: true, actions: actions(r) })).join('')}` : '';

  const requests =
    section('Waiting for an officer', d.open, (r) => post(r, 'claim', 'Claim', 'btn-gold') + declineBtn(r)) +
    section('Claimed by you', mine, (r) => {
      const held = holding(r);
      return `${held.length ? `<p class="muted" style="flex-basis:100%;margin:0">You're holding ${held.map((i) => `${i.pulled - i.delivered}x ${esc(i.name)}`).join(', ')}. If you release or decline this, put them back in the bank.</p>` : ''}
        ${withReason(r, 'complete', 'Mark delivered', 'How was it delivered?', 'btn-ghost')}${post(r, 'release', 'Release', 'btn-ghost')}${declineBtn(r)}`;
    }) +
    section('Claimed by other officers', others, (r) => post(r, 'release', 'Release', 'btn-ghost'));

  const tabs = d.tabs.length
    ? `<form method="post" action="/bank/officer/tabs">${hidden(v)}
        ${d.tabs.map((t) => `<label class="check"><input type="checkbox" name="tab" value="${t.idx}"${t.visible ? ' checked' : ''}><span>${esc(t.name)} <span class="muted">· updated ${time(t.scanned_at)} by ${esc(t.scanned_by)}</span></span></label>`).join('')}
        <div class="row"><button class="btn btn-gold btn-sm">Save</button></div></form>`
    : '<p class="muted">Tabs are listed here after the first sync from the game.</p>';

  const code = d.code
    ? `<p style="margin:14px 0 0">Type this code into Guild Bank Sync on your PC. It works once, for ten minutes.</p><p class="code">${esc(d.code)}</p>`
    : `<form method="post" action="/bank/officer/pair" class="row">${hidden(v)}<button class="btn btn-gold btn-sm">Get a code for this PC</button></form>`;

  return shell(v, 'officer', 'Officers', `
    <div class="step" style="margin-bottom:16px"><span class="muted">New to this? The guide shows each step, from claiming to delivery.</span><a class="btn btn-ghost btn-sm" href="/bank/officer/guide">How to deliver a request</a></div>
    ${requests || '<div class="card empty"><b>No requests waiting</b>New ones are sent to every officer on Discord.</div>'}
    <h2>Setup</h2>
    <div class="card"><h2>Tabs members can see</h2>
      <p class="muted" style="margin:-4px 0 8px">Members can browse and request from ticked tabs only. Anything taken from or put into other tabs is left out of their audit log.</p>${tabs}</div>
    <div class="card" id="pc"><h2>Your PCs</h2>
      <p class="muted" style="margin:-4px 0 8px">The Guild Bank Sync app sends what the addon records in game to this site. You need both the addon and the app, and the newest version is at the top of the download page.</p>
      <div class="row" style="margin:12px 0"><a class="btn btn-ghost btn-sm" href="${DOWNLOADS}" target="_blank" rel="noopener">Download the addon and app</a></div>
      ${d.devices.map((x) => `<div class="step" style="padding:6px 0"><span>${esc(x.name)} <span class="muted">· ${x.last_seen ? `last seen ${time(x.last_seen)}` : 'never synced'}</span></span>
        <form method="post" action="/bank/officer/devices/${x.id}/remove">${hidden(v)}<button class="btn-text">Disconnect</button></form></div>`).join('')}
      ${code}</div>`);
}

// ---------- Audit log ----------

function describe(e: LogEntry, tabName: (idx: number | null) => string): string {
  const what = e.item_name ? `${e.count}x ${itemName(e.item_name, e.item_quality)}` : '';
  const actor = `<b>${esc(e.actor)}</b>`;
  const to = `<b>${esc(e.recipient)}</b>`;
  const req = e.request_id ? `<a href="/bank/log?q=%23${e.request_id}">request #${e.request_id}</a>` : '';
  const forReq = req ? ` for ${req}` : '';
  switch (e.type) {
    case 'withdraw': return `${actor} withdrew ${what} from ${tabName(e.tab)}${forReq}`;
    case 'deposit': return `${actor} deposited ${what} in ${tabName(e.tab)}`;
    case 'move': return `${actor} moved ${what} from ${tabName(e.tab)} to ${tabName(e.tab_to)}`;
    case 'mailed': return `${actor} mailed ${what} to ${to}${forReq}`;
    case 'traded': return `${actor} traded ${what} to ${to}${forReq}`;
    case 'requested': return `${actor} requested ${what} in ${req}`;
    case 'claimed': return `${actor} claimed ${req} from ${to}`;
    case 'released': return `${actor} released ${req} from ${to}`;
    case 'declined': return `${actor} declined ${req} from ${to}`;
    case 'cancelled': return `${actor} cancelled ${req}`;
    case 'completed': return `${req ? req.replace('request', 'Request') : 'Request'} to ${to} was fully delivered by ${actor}`;
    case 'completed_manually': return `${actor} marked ${req} to ${to} as delivered by hand`;
    case 'tab_visibility': return `${actor} changed who can see ${tabName(e.tab)}`;
    default: return `${actor}: ${esc(e.type)} ${what}`;
  }
}

export function logPage(v: Viewer, log: { rows: LogEntry[]; more: boolean }, q: { group: string; text: string; page: number }, tabs: TabRow[]): string {
  const names = new Map(tabs.map((t) => [t.idx, t.name]));
  const tabName = (idx: number | null) => esc(names.get(idx ?? 0) ?? `tab ${idx}`);
  const url = (page: number) => `/bank/log?${esc(new URLSearchParams({ ...(q.group && { show: q.group }), ...(q.text && { q: q.text }), page: String(page) }))}`;
  const option = (value: string, label: string) => `<option value="${value}"${q.group === value ? ' selected' : ''}>${label}</option>`;
  const body = log.rows.length
    ? `<table class="list log"><thead><tr><th>When</th><th>What happened</th></tr></thead><tbody>${log.rows
        .map((e) => `<tr><td class="when">${time(e.at, e.fuzz > 0)}</td><td class="what">${describe(e, tabName)}${e.detail ? `<br><span class="muted">${esc(e.detail)}</span>` : ''}</td></tr>`)
        .join('')}</tbody></table>
       <div class="pager"><span>${q.page > 1 ? `<a class="btn btn-ghost btn-sm" href="${url(q.page - 1)}">Newer</a>` : ''}</span><span>${log.more ? `<a class="btn btn-ghost btn-sm" href="${url(q.page + 1)}">Older</a>` : ''}</span></div>`
    : `<p class="empty"><b>${q.text || q.group ? 'Nothing matches' : 'Nothing recorded yet'}</b>${q.text || q.group ? 'Try a different search.' : `Activity in ${esc(config.guild.name)}'s bank will show up here.`}</p>`;
  return shell(v, 'log', 'Audit log', `<div class="card">
    <form class="tools" method="get" action="/bank/log"><input type="search" name="q" value="${esc(q.text)}" placeholder="Item, character or #request" aria-label="Search the audit log">
      <select name="show" aria-label="Show">${option('', 'Everything')}${option('bank', 'Withdrawals and deposits')}${option('requests', 'Requests')}${option('delivered', 'Deliveries')}</select>
      <button class="btn btn-ghost btn-sm">Search</button></form>${body}</div>`);
}

