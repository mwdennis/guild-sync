/**
 * Takes in what the officers' addon recorded: bank contents, the game's own bank log, and each
 * officer's withdrawals, deposits, mails and trades.
 *
 * Every upload repeats data the site may already have (several officers scan the same bank, and the
 * same file can arrive twice), so everything here is safe to run again.
 */
import { config, slugify } from '../config.js';
import { audit, db, nowSec, type AuditRow } from './db.js';
import { discord, notify } from './hooks.js';
import { clean, getRequest, requestsWith } from './requests.js';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
/** The game writes an empty list as {}, so anything that isn't a list counts as empty. */
const list = (v: unknown, max: number): Obj[] => (Array.isArray(v) ? v.slice(0, max).map(obj) : []);
const int = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && Math.floor(v) >= min && Math.floor(v) <= max ? Math.floor(v) : null;
const itemKey = (v: unknown): string | null => (typeof v === 'string' && v.length <= 250 && /^\d+[0-9:-]*$/.test(v) ? v : null);

/** "Peyter-Elder", "peyter elder" and "Peyter Elder" are the same character. */
export const normalName = (s: string): string => s.toLowerCase().replace(/[\s-]+/g, ' ').trim();
/** The in-game log may show only a first name, so "Peyter" also matches "Peyter Elder". */
const sameWho = (a: string, b: string): boolean => {
  const [x, y] = [normalName(a), normalName(b)];
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
};

export interface IngestResult { tabs: number; events: number; logEntries: number; skipped: string[] }

interface Uploader { discordId: string; name: string }

const MAX_SLOTS = 98;
const MAX_TABS = 8;

const nearby = db.prepare(
  `SELECT * FROM bank_audit WHERE type = @type AND tab = @tab AND tab_to IS @tab_to AND item_key = @item_key
     AND source != 'site' AND ABS(at - @at) <= @fuzz + fuzz + 300 ORDER BY ABS(at - @at), id`,
);

/** Stores one withdrawal or deposit the addon saw first-hand, merging it with bank log lines already stored. */
function storeMovement(row: Pick<AuditRow, 'type' | 'actor'> & Partial<AuditRow> & { at: number; tab: number; item_key: string; count: number }): void {
  const seen = (nearby.all({ type: row.type, tab: row.tab, tab_to: null, item_key: row.item_key, at: row.at, fuzz: 0 }) as AuditRow[]).filter(
    (r) => r.source === 'game' && sameWho(r.actor, row.actor),
  );
  let match = seen.filter((r) => r.count === row.count).slice(0, 1);
  if (!match.length) {
    // Quick clicks can reach the addon as one withdrawal of 10 that the game logged as 5 + 5.
    let sum = 0;
    const parts = seen.filter((r) => (sum + r.count! <= row.count ? ((sum += r.count!), true) : false));
    if (sum === row.count) match = parts;
  }
  for (const m of match) db.prepare('DELETE FROM bank_audit WHERE id = ?').run(m.id);
  audit({ ...row, source: match.length ? 'both' : 'addon' });
}

/** Adds bank log lines that aren't stored yet. Returns how many were new. */
function storeLog(tab: number, scannedAt: number, entries: Obj[]): number {
  /** How much of each stored row this scan has already accounted for. */
  const used = new Map<number, number>();
  let added = 0;
  for (const e of entries) {
    const type = e.type === 'withdraw' || e.type === 'deposit' || e.type === 'move' ? e.type : null;
    const key = itemKey(e.key);
    const count = int(e.count, 1, 100_000);
    const age = int(e.age, 0, 24 * 366 * 20);
    if (!type || !key || !count || age === null) continue;
    const actor = clean(e.name, 60) || 'Unknown';
    const from = type === 'move' ? int(e.from, 1, MAX_TABS) ?? tab : tab;
    const to = type === 'move' ? int(e.to, 1, MAX_TABS) : null;
    // Hours are exact to the hour. Beyond a month the game only gives rough month counts.
    const fuzz = age >= 24 * 30 ? 3 * 86400 : 3600;
    const at = scannedAt - age * 3600;

    const rows = (nearby.all({ type, tab: from, tab_to: to, item_key: key, at, fuzz }) as AuditRow[]).filter((r) => sameWho(r.actor, actor));
    const free = (r: AuditRow) => r.count! - (used.get(r.id) ?? 0);
    const hit =
      rows.find((r) => !used.has(r.id) && r.count === count) ?? rows.find((r) => r.source !== 'game' && free(r) >= count);
    if (hit) {
      used.set(hit.id, (used.get(hit.id) ?? 0) + count);
      if (hit.source === 'addon') db.prepare(`UPDATE bank_audit SET source = 'both' WHERE id = ?`).run(hit.id);
      continue;
    }
    used.set(audit({ type, actor, at, fuzz, tab: from, tab_to: to, item_key: key, count, source: 'game' }), count);
    added++;
  }
  return added;
}

/** Splits an event's item count over the requests the addon matched it to. */
function allocations(e: Obj, count: number): Array<{ id: number; n: number }> {
  let left = count;
  const out: Array<{ id: number; n: number }> = [];
  for (const a of list(e.alloc, 20)) {
    const id = int(a.req, 1, Number.MAX_SAFE_INTEGER);
    const n = Math.min(int(a.n, 1, 100_000) ?? 0, left);
    if (id && n > 0) out.push({ id, n });
    left -= n;
  }
  return out;
}

/**
 * The addon only learns about a request at a /reload, so an officer who claims one and goes straight
 * to the bank leaves events that name no request. This adds matches for whatever the addon left
 * over: unfinished requests claimed by this officer, made before the event, oldest first.
 */
function withMissed(given: Array<{ id: number; n: number }>, count: number, key: string, at: number, who: Uploader): Array<{ id: number; n: number }> {
  const left = count - given.reduce((sum, g) => sum + g.n, 0);
  const missed = requestsWith('claimed').filter(
    (r) => r.claimed_by === who.discordId && r.created_at <= at && !given.some((g) => g.id === r.id) && r.items.some((i) => i.key === key),
  );
  return [...given, ...missed.map((r) => ({ id: r.id, n: left }))];
}

function storeEvent(e: Obj, who: Uploader, touched: Set<number>): void {
  const key = itemKey(e.key);
  const count = int(e.count, 1, 100_000);
  const at = Math.min(int(e.at, 1, 4_102_444_800) ?? nowSec(), nowSec());
  const actor = clean(e.char, 60) || who.name;
  if (!key || !count || !db.prepare('SELECT 1 FROM bank_items WHERE key = ?').get(key)) return;

  const delivery = e.type === 'mail' || e.type === 'trade';
  const recipient = delivery ? clean(e.to, 60) || 'Unknown' : null;
  const credited: Array<{ id: number; n: number }> = [];

  if (delivery || e.type === 'withdraw') {
    let left = count;
    for (const a of withMissed(allocations(e, count), count, key, at, who)) {
      const r = getRequest(a.id);
      const item = r?.items.find((i) => i.key === key);
      // Only unfinished requests for this item, and only when it went to the person who asked.
      if (!r || !item || (r.status !== 'open' && r.status !== 'claimed')) continue;
      if (delivery && normalName(r.character_name) !== normalName(recipient!)) continue;
      const n = Math.min(a.n, left, item.qty - (delivery ? item.delivered : item.pulled));
      if (n <= 0) continue;
      if (delivery) {
        db.prepare(
          `UPDATE bank_request_items SET delivered = delivered + @n, pulled = MAX(pulled, delivered + @n) WHERE request_id = @id AND item_key = @key`,
        ).run({ n, id: a.id, key });
      } else {
        db.prepare('UPDATE bank_request_items SET pulled = pulled + ? WHERE request_id = ? AND item_key = ?').run(n, a.id, key);
      }
      left -= n;
      credited.push({ id: a.id, n });
      touched.add(a.id);
    }
  }

  if (e.type === 'deposit') {
    // Putting items for a request back in the bank: they count as "still to take out" again.
    for (const a of allocations(e, count)) {
      db.prepare(
        `UPDATE bank_request_items SET pulled = MAX(delivered, pulled - ?) WHERE request_id = ? AND item_key = ?
           AND request_id IN (SELECT id FROM bank_requests WHERE status IN ('open','claimed'))`,
      ).run(a.n, a.id, key);
    }
  }

  const total = credited.reduce((s, c) => s + c.n, 0);
  const notes: string[] = [];
  if (credited.length > 1) notes.push(credited.map((c) => `${c.n} for request #${c.id}`).join(', '));
  else if (credited.length === 1 && total < count) notes.push(`${total} for the request`);
  const cod = delivery ? int(e.cod, 1, 1e12) : null;
  if (cod) notes.push(`Sent C.O.D. for ${Math.floor(cod / 10000)}g ${Math.floor((cod % 10000) / 100)}s ${cod % 100}c`);

  const row = {
    type: String(e.type), actor, discord_id: who.discordId, at, item_key: key, count, recipient,
    request_id: credited[0]?.id ?? null, detail: notes.join(' · ') || null,
  };
  if (e.type === 'withdraw' || e.type === 'deposit') {
    const tab = int(e.tab, 1, MAX_TABS);
    if (tab) storeMovement({ ...row, tab });
  } else if (delivery) {
    // For deliveries that weren't for a request, remember the tab so hidden tabs stay hidden in the log.
    const tab = credited.length ? null : int(e.tab, 1, MAX_TABS);
    audit({ ...row, tab, type: e.type === 'mail' ? 'mailed' : 'traded', source: 'addon' });
  }
}

function finishDelivered(ids: Set<number>, who: Uploader): void {
  for (const id of ids) {
    const r = getRequest(id);
    if (!r) continue;
    if ((r.status === 'claimed' || r.status === 'open') && r.items.every((i) => i.delivered >= i.qty)) {
      db.prepare(
        `UPDATE bank_requests SET status = 'completed', closed_at = ?, claimed_by = COALESCE(claimed_by, ?), claimed_name = COALESCE(claimed_name, ?) WHERE id = ?`,
      ).run(nowSec(), who.discordId, who.name, id);
      audit({ type: 'completed', actor: r.claimed_name ?? who.name, discord_id: who.discordId, recipient: r.character_name, request_id: id, source: 'addon' });
      notify(discord.requestChanged(id));
    }
  }
}

export const ingest = db.transaction((raw: unknown, who: Uploader): IngestResult => {
  const p = obj(raw);
  const result: IngestResult = { tabs: 0, events: 0, logEntries: 0, skipped: [] };
  const install = clean(p.install, 64);
  if (p.v !== 1 || !/^[0-9a-zA-Z-]{8,64}$/.test(install)) throw new Error('Unrecognised data. Is the addon up to date?');

  const ours = (g: unknown): boolean => {
    if (typeof g === 'string' && slugify(g) === slugify(config.guild.name)) return true;
    const note = `Ignored data from another guild (${clean(g, 60) || 'unknown'})`;
    if (!result.skipped.includes(note)) result.skipped.push(note);
    return false;
  };

  const putItem = db.prepare(
    `INSERT INTO bank_items (key, item_id, name, quality, type, subtype, req_level) VALUES (@key, @id, @name, @quality, @type, @subtype, @level)
     ON CONFLICT (key) DO UPDATE SET
       name = CASE WHEN @known THEN excluded.name ELSE name END, quality = CASE WHEN @known THEN excluded.quality ELSE quality END,
       type = CASE WHEN excluded.type != '' THEN excluded.type ELSE type END,
       subtype = CASE WHEN excluded.subtype != '' THEN excluded.subtype ELSE subtype END,
       req_level = MAX(req_level, excluded.req_level)`,
  );
  for (const i of list(p.items, 5000)) {
    const key = itemKey(i.key);
    if (!key) continue;
    const id = parseInt(key, 10);
    const name = clean(i.name, 120);
    putItem.run({
      key, id, name: name || `Item ${id}`, known: name ? 1 : 0, quality: int(i.quality, 0, 10) ?? 1,
      type: clean(i.type, 40), subtype: clean(i.subtype, 40), level: int(i.level, 0, 100) ?? 0,
    });
  }

  // First-hand events, each stored once.
  const known = db.prepare('SELECT last_seq FROM bank_installs WHERE install_id = ?').get(install) as { last_seq: number } | undefined;
  let lastSeq = known?.last_seq ?? 0;
  const touched = new Set<number>();
  const events = list(p.events, 5000)
    .map((e) => ({ e, seq: int(e.seq, 1, Number.MAX_SAFE_INTEGER) ?? 0 }))
    .filter((x) => x.seq > lastSeq)
    .sort((a, b) => a.seq - b.seq);
  for (const { e, seq } of events) {
    if (seq <= lastSeq) continue;
    lastSeq = seq;
    if (!ours(e.guild)) continue;
    storeEvent(e, who, touched);
    result.events++;
  }
  db.prepare(
    `INSERT INTO bank_installs (install_id, discord_id, last_seq) VALUES (?, ?, ?)
     ON CONFLICT (install_id) DO UPDATE SET discord_id = excluded.discord_id, last_seq = excluded.last_seq`,
  ).run(install, who.discordId, lastSeq);
  finishDelivered(touched, who);

  // Bank contents: the newest look at each tab wins, whoever took it.
  for (const t of list(p.tabs, MAX_TABS)) {
    const idx = int(t.i, 1, MAX_TABS);
    const at = int(t.at, 1, nowSec() + 600);
    if (!idx || !at || !ours(t.guild)) continue;
    const current = db.prepare('SELECT scanned_at FROM bank_tabs WHERE idx = ?').get(idx) as { scanned_at: number } | undefined;
    if (current && current.scanned_at >= at) continue;
    db.prepare(
      `INSERT INTO bank_tabs (idx, name, scanned_at, scanned_by) VALUES (@idx, @name, @at, @by)
       ON CONFLICT (idx) DO UPDATE SET name = excluded.name, scanned_at = excluded.scanned_at, scanned_by = excluded.scanned_by`,
    ).run({ idx, name: clean(t.name, 40) || `Tab ${idx}`, at, by: clean(t.char, 60) || who.name });
    db.prepare('DELETE FROM bank_slots WHERE tab = ?').run(idx);
    const put = db.prepare('INSERT OR REPLACE INTO bank_slots (tab, slot, item_key, count) VALUES (?, ?, ?, ?)');
    for (const s of list(t.slots, MAX_SLOTS)) {
      const slot = int(s.s, 1, MAX_SLOTS);
      const key = itemKey(s.key);
      const count = int(s.n, 1, 100_000);
      if (slot && key && count && db.prepare('SELECT 1 FROM bank_items WHERE key = ?').get(key)) put.run(idx, slot, key, count);
    }
    result.tabs++;
  }

  for (const l of list(p.logs, MAX_TABS)) {
    const idx = int(l.i, 1, MAX_TABS);
    const at = int(l.at, 1, nowSec() + 600);
    if (idx && at && ours(l.guild)) result.logEntries += storeLog(idx, at, list(l.entries, 100));
  }
  return result;
});
