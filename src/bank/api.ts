/** The JSON API used by the officers' Windows app (Guild Bank Sync). */
import crypto from 'node:crypto';
import express, { type NextFunction, type Request as Req, type Response as Res, type Router } from 'express';
import { config } from '../config.js';
import { getLink } from '../db.js';
import { db, nowSec, type Request } from './db.js';
import { isBankOfficer } from './hooks.js';
import { ingest } from './ingest.js';
import { clean, requestsWith } from './requests.js';

const hash = (s: string): string => crypto.createHash('sha256').update(s).digest('hex');

// ---------- Connecting a PC ----------

const CODE_TTL = 10 * 60;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

/** A short code an officer types into the app. Works once, for ten minutes. */
export function newPairingCode(discordId: string): string {
  const code = Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  db.prepare('DELETE FROM bank_pairing WHERE discord_id = ? OR expires_at < ?').run(discordId, nowSec());
  db.prepare('INSERT INTO bank_pairing (code_hash, discord_id, expires_at) VALUES (?, ?, ?)').run(hash(code), discordId, nowSec() + CODE_TTL);
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

const usePairingCode = db.transaction((code: string): string | null => {
  const h = hash(code.toUpperCase().replace(/[^A-Z0-9]/g, ''));
  const row = db.prepare('SELECT discord_id, expires_at FROM bank_pairing WHERE code_hash = ?').get(h) as { discord_id: string; expires_at: number } | undefined;
  db.prepare('DELETE FROM bank_pairing WHERE code_hash = ?').run(h);
  return row && row.expires_at >= nowSec() ? row.discord_id : null;
});

export interface Device { id: number; discord_id: string; name: string; created_at: number; last_seen: number | null }
export const devicesOf = (discordId: string): Device[] =>
  db.prepare('SELECT id, discord_id, name, created_at, last_seen FROM bank_devices WHERE discord_id = ? ORDER BY id').all(discordId) as Device[];
export const removeDevice = (id: number, discordId: string): void => {
  db.prepare('DELETE FROM bank_devices WHERE id = ? AND discord_id = ?').run(id, discordId);
};

// ---------- What the addon gets back ----------

const forAddon = (r: Request) => ({
  id: r.id,
  to: r.character_name,
  note: r.note,
  at: r.created_at,
  items: r.items.map((i) => ({ key: i.key, id: i.item_id, name: i.name, quality: i.quality, qty: i.qty, pulled: i.pulled, delivered: i.delivered })),
});

/** Requests for this officer, plus which of their recorded events are safely stored. */
function inbox(discordId: string): { rev: string; inbox: string; claimed: number; open: number } {
  const all = requestsWith('open', 'claimed');
  const claimed = all.filter((r) => r.claimed_by === discordId).map(forAddon);
  const open = all.filter((r) => r.status === 'open').map(forAddon);
  const installs = db.prepare('SELECT install_id, last_seq FROM bank_installs WHERE discord_id = ? ORDER BY install_id').all(discordId) as Array<{ install_id: string; last_seq: number }>;
  const data = { v: 1, guild: config.guild.name, acks: installs.map((i) => ({ install: i.install_id, seq: i.last_seq })), claimed, open };
  const json = JSON.stringify(data);
  // Base64 so that nothing a member types can ever end up as code in the file the game loads.
  const body = Buffer.from(JSON.stringify({ ...data, at: nowSec() })).toString('base64');
  return { rev: hash(json).slice(0, 16), inbox: body, claimed: claimed.length, open: open.length };
}

// ---------- Routes ----------

/** Allows `max` tries per address every ten minutes, so pairing codes can't be guessed. */
function limiter(max: number) {
  const hits = new Map<string, number>();
  setInterval(() => hits.clear(), 10 * 60_000).unref();
  return (req: Req, res: Res, next: NextFunction) => {
    const n = (hits.get(req.ip ?? '') ?? 0) + 1;
    hits.set(req.ip ?? '', n);
    if (n > max) return void res.status(429).json({ error: 'Too many tries. Wait ten minutes and try again.' });
    next();
  };
}

interface Officer { discordId: string; name: string }

async function officer(req: Req, res: Res, next: NextFunction): Promise<void> {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization ?? '')?.[1];
  const device = token
    ? (db.prepare('SELECT id, discord_id FROM bank_devices WHERE token_hash = ?').get(hash(token)) as { id: number; discord_id: string } | undefined)
    : undefined;
  if (!device) return void res.status(401).json({ error: 'This PC is not connected. Get a new code from the Officers page.' });
  // Checked every time, so someone who stops being an officer loses access straight away.
  const link = getLink(device.discord_id);
  if (!link || !(await isBankOfficer(link))) {
    return void res.status(403).json({ error: 'Only guild officers can sync the bank.' });
  }
  db.prepare('UPDATE bank_devices SET last_seen = ? WHERE id = ?').run(nowSec(), device.id);
  res.locals.officer = { discordId: device.discord_id, name: link.character_name } satisfies Officer;
  next();
}

const wrap = (fn: (req: Req, res: Res, next: NextFunction) => Promise<void>) => (req: Req, res: Res, next: NextFunction) => {
  fn(req, res, next).catch(next);
};

export function bankApi(): Router {
  const api = express.Router();
  api.use(express.json({ limit: '6mb' }));

  api.post('/pair', limiter(10), wrap(async (req, res) => {
    const discordId = usePairingCode(clean(req.body?.code, 20));
    if (!discordId) return void res.status(400).json({ error: 'That code is wrong or has expired. Get a new one from the Officers page.' });
    const link = getLink(discordId);
    if (!link || !(await isBankOfficer(link))) {
      return void res.status(403).json({ error: 'Only guild officers can sync the bank.' });
    }
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO bank_devices (token_hash, discord_id, name, created_at) VALUES (?, ?, ?, ?)')
      .run(hash(token), discordId, clean(req.body?.device, 60) || 'PC', nowSec());
    res.json({ token, officer: link.character_name, guild: config.guild.name });
  }));

  api.get('/inbox', wrap(officer), (_req, res) => {
    const { discordId, name } = res.locals.officer as Officer;
    res.json({ officer: name, ...inbox(discordId) });
  });

  api.post('/sync', wrap(officer), (req, res) => {
    const who = res.locals.officer as Officer;
    let result;
    try {
      const data = JSON.parse(Buffer.from(String(req.body?.payload ?? ''), 'base64').toString('utf8'));
      result = ingest(data, who);
    } catch (err) {
      console.warn(`[bank] Upload from ${who.name} rejected:`, (err as Error).message);
      return void res.status(400).json({ error: `The site couldn't read that data: ${(err as Error).message}` });
    }
    if (result.tabs || result.events || result.logEntries) {
      console.log(`[bank] ${who.name}: ${result.tabs} tabs, ${result.events} events, ${result.logEntries} new log lines`);
    }
    res.json({ officer: who.name, result, ...inbox(who.discordId) });
  });

  api.use((_req, res) => void res.status(404).json({ error: 'Not found' }));
  api.use((err: Error & { status?: number }, _req: Req, res: Res, _next: NextFunction) => {
    if (!err.status || err.status >= 500) console.error('[bank] API error', err);
    res.status(err.status ?? 500).json({ error: err.status && err.status < 500 ? err.message : 'Something went wrong on the site.' });
  });
  return api;
}
