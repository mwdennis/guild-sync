import { db } from '../db.js';

// Times in these tables are unix seconds, the same unit the game client uses.
db.exec(`
  CREATE TABLE IF NOT EXISTS bank_tabs (
    idx         INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    -- Tabs start hidden from ordinary members until an officer turns them on.
    visible     INTEGER NOT NULL DEFAULT 0,
    scanned_at  INTEGER NOT NULL DEFAULT 0,
    scanned_by  TEXT
  );
  CREATE TABLE IF NOT EXISTS bank_slots (
    tab       INTEGER NOT NULL,
    slot      INTEGER NOT NULL,
    item_key  TEXT NOT NULL,
    count     INTEGER NOT NULL,
    PRIMARY KEY (tab, slot)
  );
  CREATE TABLE IF NOT EXISTS bank_items (
    key        TEXT PRIMARY KEY,
    item_id    INTEGER NOT NULL,
    name       TEXT NOT NULL,
    quality    INTEGER NOT NULL DEFAULT 1,
    type       TEXT NOT NULL DEFAULT '',
    subtype    TEXT NOT NULL DEFAULT '',
    req_level  INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS bank_requests (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id      TEXT NOT NULL,
    character_name  TEXT NOT NULL,
    note            TEXT NOT NULL DEFAULT '',
    -- 'open' | 'claimed' | 'completed' | 'declined' | 'cancelled'
    status          TEXT NOT NULL DEFAULT 'open',
    claimed_by      TEXT,
    claimed_name    TEXT,
    reason          TEXT,
    created_at      INTEGER NOT NULL,
    closed_at       INTEGER
  );
  CREATE INDEX IF NOT EXISTS bank_requests_status ON bank_requests (status);
  CREATE TABLE IF NOT EXISTS bank_request_items (
    request_id  INTEGER NOT NULL,
    item_key    TEXT NOT NULL,
    qty         INTEGER NOT NULL,
    pulled      INTEGER NOT NULL DEFAULT 0,
    delivered   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (request_id, item_key)
  );
  CREATE TABLE IF NOT EXISTS bank_cart (
    discord_id  TEXT NOT NULL,
    item_key    TEXT NOT NULL,
    qty         INTEGER NOT NULL,
    PRIMARY KEY (discord_id, item_key)
  );
  CREATE TABLE IF NOT EXISTS bank_audit (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    at            INTEGER NOT NULL,
    -- Seconds the time could be off by: the game's own bank log only says "3 hours ago".
    fuzz          INTEGER NOT NULL DEFAULT 0,
    type          TEXT NOT NULL,
    -- Who did it: a character name for in-game actions and requests.
    actor         TEXT NOT NULL,
    discord_id    TEXT,
    recipient     TEXT,
    item_key      TEXT,
    count         INTEGER,
    tab           INTEGER,
    tab_to        INTEGER,
    request_id    INTEGER,
    detail        TEXT,
    -- 'site' | 'addon' | 'game' (the in-game bank log) | 'both' (addon event confirmed by the bank log)
    source        TEXT NOT NULL,
    officer_only  INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS bank_audit_at ON bank_audit (at);
  CREATE INDEX IF NOT EXISTS bank_audit_match ON bank_audit (type, tab, item_key);
  CREATE TABLE IF NOT EXISTS bank_dms (
    request_id  INTEGER NOT NULL,
    channel_id  TEXT NOT NULL,
    message_id  TEXT PRIMARY KEY
  );
  CREATE TABLE IF NOT EXISTS bank_devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash  TEXT NOT NULL UNIQUE,
    discord_id  TEXT NOT NULL,
    name        TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    last_seen   INTEGER
  );
  CREATE TABLE IF NOT EXISTS bank_pairing (
    code_hash   TEXT PRIMARY KEY,
    discord_id  TEXT NOT NULL,
    expires_at  INTEGER NOT NULL
  );
  -- One row per copy of the addon's saved data. last_seq is the newest event already stored, so
  -- uploading the same file twice never counts anything twice.
  CREATE TABLE IF NOT EXISTS bank_installs (
    install_id  TEXT PRIMARY KEY,
    discord_id  TEXT NOT NULL,
    last_seq    INTEGER NOT NULL DEFAULT 0
  );
`);

export { db };
export const nowSec = (): number => Math.floor(Date.now() / 1000);

export interface TabRow { idx: number; name: string; visible: number; scanned_at: number; scanned_by: string | null }
export interface ItemRow { key: string; item_id: number; name: string; quality: number; type: string; subtype: string; req_level: number }
export type RequestStatus = 'open' | 'claimed' | 'completed' | 'declined' | 'cancelled';
export interface RequestRow {
  id: number;
  discord_id: string;
  character_name: string;
  note: string;
  status: RequestStatus;
  claimed_by: string | null;
  claimed_name: string | null;
  reason: string | null;
  created_at: number;
  closed_at: number | null;
}
export interface RequestItem extends ItemRow { qty: number; pulled: number; delivered: number }
export interface Request extends RequestRow { items: RequestItem[] }

export interface AuditRow {
  id: number;
  at: number;
  fuzz: number;
  type: string;
  actor: string;
  discord_id: string | null;
  recipient: string | null;
  item_key: string | null;
  count: number | null;
  tab: number | null;
  tab_to: number | null;
  request_id: number | null;
  detail: string | null;
  source: 'site' | 'addon' | 'game' | 'both';
  officer_only: number;
}

export function audit(row: Pick<AuditRow, 'type' | 'actor' | 'source'> & Partial<AuditRow>): number {
  const full = {
    at: nowSec(), fuzz: 0, discord_id: null, recipient: null, item_key: null, count: null, tab: null,
    tab_to: null, request_id: null, detail: null, officer_only: 0, ...row,
  };
  const info = db.prepare(
    `INSERT INTO bank_audit (at, fuzz, type, actor, discord_id, recipient, item_key, count, tab, tab_to, request_id, detail, source, officer_only)
     VALUES (@at, @fuzz, @type, @actor, @discord_id, @recipient, @item_key, @count, @tab, @tab_to, @request_id, @detail, @source, @officer_only)`,
  ).run(full);
  return Number(info.lastInsertRowid);
}

export const allTabs = (): TabRow[] => db.prepare('SELECT * FROM bank_tabs ORDER BY idx').all() as TabRow[];

export interface StockRow extends ItemRow {
  /** In the bank right now, in tabs this viewer may see. */
  stock: number;
  /** Still free to request: stock minus what other unfinished requests are waiting for. */
  available: number;
  tabs: number[];
}

/**
 * Bank contents, one row per item. Members see visible tabs only; officers see every tab, but
 * `available` always counts visible tabs only, because those are the ones members can request from.
 */
export function stock(includeHidden: boolean): StockRow[] {
  const rows = db
    .prepare(
      `SELECT i.*, SUM(CASE WHEN t.visible = 1 OR @all = 1 THEN s.count ELSE 0 END) AS stock,
              SUM(CASE WHEN t.visible = 1 THEN s.count ELSE 0 END) AS shown,
              GROUP_CONCAT(DISTINCT CASE WHEN t.visible = 1 OR @all = 1 THEN s.tab END) AS tab_list
       FROM bank_slots s JOIN bank_items i ON i.key = s.item_key JOIN bank_tabs t ON t.idx = s.tab
       GROUP BY i.key HAVING stock > 0 ORDER BY i.name COLLATE NOCASE, i.key`,
    )
    .all({ all: includeHidden ? 1 : 0 }) as Array<ItemRow & { stock: number; shown: number; tab_list: string }>;
  const waiting = reserved();
  return rows.map(({ shown, tab_list, ...r }) => ({
    ...r,
    available: Math.max(0, shown - (waiting.get(r.key) ?? 0)),
    tabs: tab_list.split(',').map(Number).sort((a, b) => a - b),
  }));
}

/** Items promised to unfinished requests that are still sitting in the bank. */
export function reserved(): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT ri.item_key AS k, SUM(ri.qty - ri.pulled) AS n FROM bank_request_items ri
       JOIN bank_requests r ON r.id = ri.request_id WHERE r.status IN ('open','claimed') GROUP BY ri.item_key`,
    )
    .all() as Array<{ k: string; n: number }>;
  return new Map(rows.map((r) => [r.k, r.n]));
}
