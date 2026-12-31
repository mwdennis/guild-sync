import express, { type NextFunction, type Request as Req, type Response as Res, type Router } from 'express';
import { getLink, type LinkRow } from '../db.js';
import type { Session } from '../web/server.js';
import { devicesOf, newPairingCode, removeDevice } from './api.js';
import { allTabs, audit, db, stock, type AuditRow, type ItemRow } from './db.js';
import { discord, isBankOfficer, notify } from './hooks.js';
import { guidePage } from './guide.js';
import { iconFile } from './icons.js';
import {
  BankError, cancel, cart, claim, clean, completeManually, createRequest, decline, getRequest, release, requestsFor, requestsWith, setCart,
} from './requests.js';
import { cartPage, itemsPage, logPage, officerPage, requestsPage, type LogEntry, type Viewer } from './views.js';

interface Helpers {
  sess: (req: Req) => Session;
  checkCsrf: (req: Req) => boolean;
  refreshIfStale: (discordId: string) => Promise<void>;
}

const LOG_PAGE = 50;

/** Audit log entries this viewer may see, newest first. */
function readLog(q: { group: string; text: string; page: number }, officer: boolean): { rows: LogEntry[]; more: boolean } {
  const where: string[] = [];
  if (!officer) {
    where.push(
      'a.officer_only = 0',
      '(a.tab IS NULL OR a.tab IN (SELECT idx FROM bank_tabs WHERE visible = 1))',
      '(a.tab_to IS NULL OR a.tab_to IN (SELECT idx FROM bank_tabs WHERE visible = 1))',
    );
  }
  if (q.group === 'bank') where.push(`a.type IN ('withdraw','deposit','move')`);
  if (q.group === 'requests') where.push(`(a.request_id IS NOT NULL)`);
  if (q.group === 'delivered') where.push(`a.type IN ('mailed','traded','completed','completed_manually')`);
  const number = /^#(\d+)$/.exec(q.text)?.[1];
  if (number) where.push('a.request_id = @number');
  else if (q.text) where.push(`(a.actor LIKE @like ESCAPE '\\' OR a.recipient LIKE @like ESCAPE '\\' OR i.name LIKE @like ESCAPE '\\')`);
  const rows = db
    .prepare(
      `SELECT a.*, i.name AS item_name, i.quality AS item_quality, i.item_id AS item_id FROM bank_audit a
       LEFT JOIN bank_items i ON i.key = a.item_key ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY a.at DESC, a.id DESC LIMIT @limit OFFSET @offset`,
    )
    .all({
      limit: LOG_PAGE + 1,
      offset: (q.page - 1) * LOG_PAGE,
      ...(number ? { number: Number(number) } : q.text ? { like: `%${q.text.replace(/[\\%_]/g, '\\$&')}%` } : {}),
    }) as Array<AuditRow & { item_name: string | null; item_quality: number | null; item_id: number | null }>;
  return { rows: rows.slice(0, LOG_PAGE), more: rows.length > LOG_PAGE };
}

export function bankPages({ sess, checkCsrf, refreshIfStale }: Helpers): Router {
  const r = express.Router();
  const page = (fn: (req: Req, res: Res, v: Viewer, link: LinkRow) => void | Promise<void>) => (req: Req, res: Res, next: NextFunction) => {
    Promise.resolve(fn(req, res, res.locals.viewer as Viewer, res.locals.link as LinkRow)).catch(next);
  };

  // Every bank page needs a confirmed guild member.
  r.use((req, res, next) => {
    void (async () => {
      const s = sess(req);
      if (!s.discordId) return res.redirect('/');
      await refreshIfStale(s.discordId);
      const link = getLink(s.discordId);
      if (link?.status !== 'member') {
        s.error = 'The guild bank opens once your linked character is confirmed as a guild member.';
        return res.redirect('/');
      }
      if (req.path.startsWith('/icon/')) return next();
      const officer = await isBankOfficer(link);
      if (req.path.startsWith('/officer') && !officer) {
        s.error = 'That page is for guild officers.';
        return res.redirect('/');
      }
      if (req.method === 'POST' && !checkCsrf(req)) {
        s.error = 'Your session expired. Please try again.';
        return res.redirect('/');
      }
      const viewer: Viewer = {
        csrf: s.csrf!, officer, discordId: link.discord_id, character: link.character_name, className: link.class_name,
        cartCount: cart(link.discord_id).length,
        openCount: officer ? requestsWith('open').length : 0,
        flash: req.method === 'GET' ? s.flash : undefined,
      };
      if (req.method === 'GET') delete s.flash;
      res.locals.viewer = viewer;
      res.locals.link = link;
      res.set('Cache-Control', 'no-store');
      next();
    })().catch(next);
  });

  /** Runs a form action, then returns to `back` with a message saying what happened. */
  const action = (back: string, fn: (req: Req, v: Viewer, link: LinkRow) => string | void) =>
    page((req, res, v, link) => {
      const s = sess(req);
      try {
        const text = fn(req, v, link);
        if (text) s.flash = { ok: true, text };
      } catch (err) {
        if (!(err instanceof BankError)) throw err;
        s.flash = { ok: false, text: err.message };
      }
      res.redirect(back);
    });
  const id = (req: Req) => Number(req.params.id);
  const who = (v: Viewer) => ({ discordId: v.discordId, name: v.character });

  // ---- Items and cart ----
  r.get('/', page((_req, res, v) => void res.send(itemsPage(v, stock(v.officer), allTabs()))));
  r.get('/cart', page((_req, res, v) => void res.send(cartPage(v, cart(v.discordId)))));
  r.post('/cart/add', action('/bank', (req, v) => {
    setCart(v.discordId, String(req.body.key ?? ''), req.body.qty, true);
    const item = db.prepare('SELECT name FROM bank_items WHERE key = ?').get(String(req.body.key ?? '')) as Pick<ItemRow, 'name'> | undefined;
    return `Added ${req.body.qty}x ${item?.name ?? 'item'} to your cart.`;
  }));
  r.post('/cart/set', action('/bank/cart', (req, v) => setCart(v.discordId, String(req.body.key ?? ''), req.body.remove ? 0 : req.body.qty)));
  r.post('/checkout', page((req, res, _v, link) => {
    const s = sess(req);
    try {
      const n = createRequest(link, req.body.note);
      notify(discord.requestCreated(n));
      s.flash = { ok: true, text: `Request #${n} sent. The officers have been messaged on Discord.` };
      res.redirect('/bank/requests');
    } catch (err) {
      if (!(err instanceof BankError)) throw err;
      s.flash = { ok: false, text: err.message };
      res.redirect('/bank/cart');
    }
  }));

  // ---- My requests ----
  r.get('/requests', page((_req, res, v) => void res.send(requestsPage(v, requestsFor(v.discordId)))));
  r.post('/requests/:id/cancel', action('/bank/requests', (req, v) => {
    cancel(id(req), who(v));
    return `Request #${id(req)} cancelled.`;
  }));

  // ---- Audit log ----
  r.get('/log', page((req, res, v) => {
    const q = {
      group: ['bank', 'requests', 'delivered'].includes(String(req.query.show)) ? String(req.query.show) : '',
      text: clean(req.query.q, 60),
      page: Math.min(10_000, Math.max(1, Math.floor(Number(req.query.page)) || 1)),
    };
    res.send(logPage(v, readLog(q, v.officer), q, allTabs()));
  }));

  // ---- Officers ----
  const officerView = (v: Viewer, code?: string) =>
    officerPage(v, {
      open: requestsWith('open'), claimed: requestsWith('claimed'), tabs: allTabs(), devices: devicesOf(v.discordId), code,
    });
  r.get('/officer/guide', page((_req, res, v) => void res.send(guidePage(v))));
  r.get('/officer', page((_req, res, v) => void res.send(officerView(v))));
  const act = (fn: (n: number, v: Viewer, reason: unknown) => void, done: string) =>
    action('/bank/officer', (req, v) => {
      if (!getRequest(id(req))) throw new BankError('That request no longer exists.');
      fn(id(req), v, req.body.reason);
      return `Request #${id(req)} ${done}.`;
    });
  r.post('/officer/requests/:id/claim', act((n, v) => claim(n, who(v)), 'is yours. Type /reload in game to see it in the addon'));
  r.post('/officer/requests/:id/release', act((n, v) => release(n, who(v)), 'is open again for any officer'));
  r.post('/officer/requests/:id/decline', act((n, v, why) => decline(n, who(v), why), 'declined'));
  r.post('/officer/requests/:id/complete', act((n, v, why) => completeManually(n, who(v), why), 'marked as delivered'));
  r.post('/officer/tabs', action('/bank/officer', (req, v) => {
    const on = new Set([req.body.tab ?? []].flat().map(Number));
    for (const t of allTabs()) {
      if (!!t.visible === on.has(t.idx)) continue;
      db.prepare('UPDATE bank_tabs SET visible = ? WHERE idx = ?').run(on.has(t.idx) ? 1 : 0, t.idx);
      audit({
        type: 'tab_visibility', actor: v.character, discord_id: v.discordId, tab: t.idx, source: 'site', officer_only: 1,
        detail: `${on.has(t.idx) ? 'Shown to' : 'Hidden from'} members`,
      });
    }
    return 'Tab visibility saved.';
  }));
  // Shown straight on the page, never stored in the cookie.
  r.post('/officer/pair', page((_req, res, v) => void res.send(officerView(v, newPairingCode(v.discordId)))));
  r.post('/officer/devices/:id/remove', action('/bank/officer', (req, v) => {
    removeDevice(id(req), v.discordId);
    return 'That PC can no longer sync.';
  }));

  r.get('/icon/:id', (req, res, next) => {
    iconFile(Number(req.params.id) || 0)
      .then((file) => (file ? res.set('Cache-Control', 'private, max-age=604800').sendFile(file) : res.status(404).end()))
      .catch(next);
  });

  r.use((err: Error, req: Req, res: Res, _next: NextFunction) => {
    console.error('[bank] page failed', err);
    if (res.headersSent) return;
    sess(req).error = 'Something went wrong on the guild bank page. Please try again.';
    res.redirect('/');
  });
  return r;
}

