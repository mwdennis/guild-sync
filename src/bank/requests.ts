import { config } from '../config.js';
import type { LinkRow } from '../db.js';
import { audit, db, nowSec, stock, type Request, type RequestItem, type RequestRow, type RequestStatus } from './db.js';
import { discord, notify } from './hooks.js';

/** A problem worth showing to the person, e.g. "someone else already claimed that". */
export class BankError extends Error {}

const MAX_NOTE = 300;
export const clean = (s: unknown, max: number): string =>
  // eslint-disable-next-line no-control-regex
  (typeof s === 'string' ? s : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

function withItems(rows: RequestRow[]): Request[] {
  const items = db.prepare(
    `SELECT i.*, ri.qty, ri.pulled, ri.delivered FROM bank_request_items ri JOIN bank_items i ON i.key = ri.item_key
     WHERE ri.request_id = ? ORDER BY i.name COLLATE NOCASE`,
  );
  return rows.map((r) => ({ ...r, items: items.all(r.id) as RequestItem[] }));
}

export function getRequest(id: number): Request | undefined {
  const row = db.prepare('SELECT * FROM bank_requests WHERE id = ?').get(id) as RequestRow | undefined;
  return row && withItems([row])[0];
}

export function requestsFor(discordId: string): Request[] {
  return withItems(db.prepare('SELECT * FROM bank_requests WHERE discord_id = ? ORDER BY id DESC LIMIT 100').all(discordId) as RequestRow[]);
}

export function requestsWith(...statuses: RequestStatus[]): Request[] {
  const marks = statuses.map(() => '?').join(',');
  return withItems(db.prepare(`SELECT * FROM bank_requests WHERE status IN (${marks}) ORDER BY id`).all(...statuses) as RequestRow[]);
}

// ---------- Cart ----------

export interface CartItem { key: string; qty: number; name: string; item_id: number; quality: number; available: number }

export function cart(discordId: string): CartItem[] {
  const available = new Map(stock(false).map((s) => [s.key, s.available]));
  const rows = db
    .prepare(
      `SELECT c.item_key AS key, c.qty, i.name, i.item_id, i.quality FROM bank_cart c JOIN bank_items i ON i.key = c.item_key
       WHERE c.discord_id = ? ORDER BY i.name COLLATE NOCASE`,
    )
    .all(discordId) as Array<Omit<CartItem, 'available'>>;
  return rows.map((r) => ({ ...r, available: available.get(r.key) ?? 0 }));
}

const wholeNumber = (v: unknown): number => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 1_000_000 ? n : NaN;
};

/** Sets (or, with add, increases) how many of an item are in the cart. 0 removes it. */
export function setCart(discordId: string, key: string, rawQty: unknown, add = false): void {
  let qty = wholeNumber(rawQty);
  if (Number.isNaN(qty)) throw new BankError('Please enter a whole number.');
  if (qty === 0) {
    if (!add) db.prepare('DELETE FROM bank_cart WHERE discord_id = ? AND item_key = ?').run(discordId, key);
    return;
  }
  const item = stock(false).find((s) => s.key === key);
  if (!item) throw new BankError('That item is no longer in the bank.');
  if (add) {
    const had = db.prepare('SELECT qty FROM bank_cart WHERE discord_id = ? AND item_key = ?').get(discordId, key) as { qty: number } | undefined;
    qty += had?.qty ?? 0;
  }
  if (qty > item.available) throw new BankError(`Only ${item.available} of ${item.name} can be requested right now.`);
  db.prepare(
    `INSERT INTO bank_cart (discord_id, item_key, qty) VALUES (?, ?, ?)
     ON CONFLICT (discord_id, item_key) DO UPDATE SET qty = excluded.qty`,
  ).run(discordId, key, qty);
}

export const createRequest = db.transaction((link: LinkRow, note: unknown): number => {
  const items = cart(link.discord_id);
  if (!items.length) throw new BankError('Your cart is empty.');
  const short = items.filter((i) => i.qty > i.available);
  if (short.length) {
    throw new BankError(`Not enough left: ${short.map((i) => `${i.name} (${i.available} available)`).join(', ')}. Please update your cart.`);
  }
  const { n } = db
    .prepare(`SELECT COUNT(*) AS n FROM bank_requests WHERE discord_id = ? AND status IN ('open','claimed')`)
    .get(link.discord_id) as { n: number };
  if (n >= config.bank.maxOpenRequests) {
    throw new BankError(`You already have ${n} unfinished requests. Wait for one to be delivered, or cancel one.`);
  }
  const id = Number(
    db.prepare('INSERT INTO bank_requests (discord_id, character_name, note, created_at) VALUES (?, ?, ?, ?)')
      .run(link.discord_id, link.character_name, clean(note, MAX_NOTE), nowSec()).lastInsertRowid,
  );
  const add = db.prepare('INSERT INTO bank_request_items (request_id, item_key, qty) VALUES (?, ?, ?)');
  for (const i of items) {
    add.run(id, i.key, i.qty);
    audit({ type: 'requested', actor: link.character_name, discord_id: link.discord_id, item_key: i.key, count: i.qty, request_id: id, source: 'site' });
  }
  db.prepare('DELETE FROM bank_cart WHERE discord_id = ?').run(link.discord_id);
  return id;
});

// ---------- Status changes ----------

/** Who is acting: their linked character, or their Discord name if they have none. */
export interface Actor { discordId: string; name: string }

function must(id: number, ...allowed: RequestStatus[]): Request {
  const r = getRequest(id);
  if (!r) throw new BankError('That request no longer exists.');
  if (!allowed.includes(r.status)) {
    throw new BankError(
      r.status === 'claimed' ? `Request #${id} is already claimed by ${r.claimed_name}.` : `Request #${id} is already ${r.status}.`,
    );
  }
  return r;
}

/** Items an officer has taken out of the bank for this request but not handed over yet. */
export const holding = (r: Request): RequestItem[] => r.items.filter((i) => i.pulled > i.delivered);

const holdingText = (r: Request): string | null => {
  const held = holding(r);
  return held.length ? `${r.claimed_name ?? 'An officer'} still holds ${held.map((i) => `${i.pulled - i.delivered}x ${i.name}`).join(', ')}` : null;
};

/** Items not handed over go back to "still to pull" when a request stops being worked on. */
const resetPulled = (id: number) => db.prepare('UPDATE bank_request_items SET pulled = delivered WHERE request_id = ?').run(id);

function change(type: string, r: Request, who: Actor, detail: string | null): void {
  audit({ type, actor: who.name, discord_id: who.discordId, recipient: r.character_name, request_id: r.id, detail, source: 'site' });
  notify(discord.requestChanged(r.id));
}

export function claim(id: number, who: Actor): void {
  const r = must(id, 'open');
  db.prepare(`UPDATE bank_requests SET status = 'claimed', claimed_by = ?, claimed_name = ? WHERE id = ?`).run(who.discordId, who.name, id);
  change('claimed', r, who, null);
}

export function release(id: number, who: Actor): void {
  const r = must(id, 'claimed');
  const held = holdingText(r);
  resetPulled(id);
  db.prepare(`UPDATE bank_requests SET status = 'open', claimed_by = NULL, claimed_name = NULL WHERE id = ?`).run(id);
  change('released', r, who, held);
}

function close(r: Request, status: RequestStatus, reason: string | null): void {
  resetPulled(r.id);
  db.prepare('UPDATE bank_requests SET status = ?, reason = ?, closed_at = ? WHERE id = ?').run(status, reason, nowSec(), r.id);
}

export function decline(id: number, who: Actor, reason: unknown): void {
  const r = must(id, 'open', 'claimed');
  if (r.status === 'claimed' && r.claimed_by !== who.discordId) throw new BankError(`Request #${id} is claimed by ${r.claimed_name}. Release it first.`);
  const why = clean(reason, MAX_NOTE);
  if (!why) throw new BankError('Please give a reason, so the member knows why.');
  const held = holdingText(r);
  close(r, 'declined', why);
  change('declined', r, who, [why, held].filter(Boolean).join(' · '));
}

export function cancel(id: number, who: Actor): void {
  const r = must(id, 'open', 'claimed');
  if (r.discord_id !== who.discordId) throw new BankError('You can only cancel your own requests.');
  if (r.items.some((i) => i.pulled > 0)) throw new BankError('An officer has already taken items out for this request. Please ask them to decline it.');
  close(r, 'cancelled', null);
  change('cancelled', r, who, null);
}

/** For deliveries the addon couldn't match, such as handing items to someone's alt. */
export function completeManually(id: number, who: Actor, reason: unknown): void {
  const r = must(id, 'claimed');
  if (r.claimed_by !== who.discordId) throw new BankError(`Request #${id} is claimed by ${r.claimed_name}.`);
  const why = clean(reason, MAX_NOTE);
  if (!why) throw new BankError('Please say how it was delivered, for the audit log.');
  db.prepare('UPDATE bank_request_items SET pulled = qty, delivered = qty WHERE request_id = ?').run(id);
  close(r, 'completed', why);
  change('completed_manually', r, who, why);
}
