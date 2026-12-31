import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import Keygrip from 'keygrip';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bank-'));
const cfg = JSON.parse(fs.readFileSync('config.example.json', 'utf8'));
cfg.guild.name = 'Test Guild';
cfg.site = { backgroundUrl: '', memberListMinRank: 0 };
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
Object.assign(process.env, {
  BASE_URL: 'http://localhost', SESSION_SECRET: 'test', DISCORD_CLIENT_ID: 'x', DISCORD_CLIENT_SECRET: 'x', DISCORD_BOT_TOKEN: 'x',
  BNET_CLIENT_ID: 'x', BNET_CLIENT_SECRET: 'x', DATABASE_PATH: path.join(dir, 'test.db'), CONFIG_PATH: path.join(dir, 'config.json'),
});

const { db, upsertLink } = await import('../src/db.js');
const { discord } = await import('../src/bank/hooks.js');
const { ingest } = await import('../src/bank/ingest.js');
const { stock } = await import('../src/bank/db.js');
const req = await import('../src/bank/requests.js');
const { createServer } = await import('../src/web/server.js');

const GUILD = 'Test Guild';
const POTION = '118::::::::::::';
const CLOAK = '9790:::::::::::::1:1234';
const now = () => Math.floor(Date.now() / 1000);
const member = { discordId: '1', name: 'Meg Ember' };
const officer = { discordId: '2', name: 'Otto Ficer' };
const officer2 = { discordId: '3', name: 'Olga Ficer' };
const messages: string[] = [];
let base = '';
let server: import('node:http').Server;

const link = (p: { discordId: string; name: string }, n: number, over = {}) =>
  upsertLink({
    discord_id: p.discordId, discord_name: p.name, bnet_id: String(n), battletag: null, character_id: n, character_name: p.name, profile_path: null,
    realm_slug: 'forever', realm_name: '', class_name: 'Mage', level: 60, status: 'member', rank: 3, rank_source: 'api', verified_by: null, ...over,
  });

const items = [
  { key: POTION, name: 'Healing Potion', quality: 1, type: 'Consumable', subtype: 'Potion', level: 5 },
  { key: CLOAK, name: 'Cloak of the Eagle', quality: 2, type: 'Armor', subtype: 'Cloth', level: 30 },
];
const tab = (i: number, at: number, slots: Array<[number, string, number]>, over = {}) =>
  ({ i, at, guild: GUILD, char: officer.name, name: `Tab ${i}`, slots: slots.map(([s, key, n]) => ({ s, key, n })), ...over });
const upload = (o: Record<string, unknown>, who = officer) => ingest({ v: 1, install: 'install-aaaa', items, ...o }, who);
const count = (sql: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get() as { n: number }).n;

before(async () => {
  discord.isOfficer = async (id) => id === officer.discordId || id === officer2.discordId;
  discord.requestCreated = async (id) => void messages.push(`new ${id}`);
  discord.requestChanged = async (id) => void messages.push(`changed ${id}`);
  server = createServer().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

beforeEach(() => {
  for (const t of ['links', 'bank_tabs', 'bank_slots', 'bank_items', 'bank_requests', 'bank_request_items', 'bank_cart', 'bank_audit', 'bank_installs', 'bank_devices', 'bank_pairing']) {
    db.exec(`DELETE FROM ${t}`);
  }
  messages.length = 0;
  link(member, 1); link(officer, 2, { rank: 1 }); link(officer2, 3, { rank: 1 });
});

function stocked() {
  upload({ tabs: [tab(1, now() - 100, [[1, POTION, 20], [2, POTION, 5], [3, CLOAK, 1]]), tab(2, now() - 100, [[1, POTION, 50]])] });
  db.exec('UPDATE bank_tabs SET visible = 1 WHERE idx = 1');
}
function request(qty = 10): number {
  req.setCart(member.discordId, POTION, qty);
  return req.createRequest(db.prepare('SELECT * FROM links WHERE discord_id = 1').get() as never, 'please');
}

test('tabs start hidden, and members only see visible ones', () => {
  upload({ tabs: [tab(1, now(), [[1, POTION, 20]])] });
  assert.equal(stock(false).length, 0);
  assert.equal(stock(true)[0].stock, 20);
  assert.equal(stock(true)[0].available, 0);
  db.exec('UPDATE bank_tabs SET visible = 1');
  assert.equal(stock(false)[0].available, 20);
});

test('an older scan never replaces a newer one, and other guilds are ignored', () => {
  upload({ tabs: [tab(1, now() - 10, [[1, POTION, 20]])] });
  upload({ tabs: [tab(1, now() - 500, [[1, POTION, 99]])] });
  const r = upload({ tabs: [tab(1, now(), [[1, POTION, 1]], { guild: 'Other Guild' })] });
  assert.equal(stock(true)[0].stock, 20);
  assert.equal(r.skipped.length, 1);
});

test('requests reserve stock, and cannot ask for more than is left', () => {
  stocked();
  assert.throws(() => req.setCart(member.discordId, POTION, 26), /Only 25/);
  const id = request(20);
  assert.equal(stock(false).find((s) => s.key === POTION)!.available, 5);
  assert.throws(() => req.setCart(member.discordId, POTION, 6), /Only 5/);
  req.cancel(id, member);
  assert.equal(stock(false).find((s) => s.key === POTION)!.available, 25);
});

test('only one officer can claim a request', () => {
  stocked();
  const id = request();
  req.claim(id, officer);
  assert.throws(() => req.claim(id, officer2), /already claimed by Otto Ficer/);
  assert.throws(() => req.decline(id, officer2, 'no'), /claimed by Otto/);
});

test('full flow: withdraw, mail part, trade the rest, completed', () => {
  stocked();
  const id = request(10);
  req.claim(id, officer);
  const ev = (seq: number, o: object) => ({ seq, at: now(), guild: GUILD, char: officer.name, key: POTION, ...o });
  const first = [
    ev(1, { type: 'withdraw', tab: 1, count: 20, alloc: [{ req: id, n: 10 }] }),
    ev(2, { type: 'mail', to: 'meg-ember', count: 6, alloc: [{ req: id, n: 6 }] }),
  ];
  upload({ events: first });
  let r = req.getRequest(id)!;
  assert.deepEqual([r.status, r.items[0].pulled, r.items[0].delivered], ['claimed', 10, 6]);
  assert.throws(() => req.cancel(id, member), /already taken/);
  // The same events again, plus a new one: nothing counts twice.
  upload({ events: [...first, ev(3, { type: 'trade', to: 'Meg Ember', count: 4, alloc: [{ req: id, n: 4 }] })] });
  r = req.getRequest(id)!;
  assert.equal(r.status, 'completed');
  assert.equal(r.items[0].delivered, 10);
  assert.equal(count(`bank_audit WHERE type IN ('withdraw','mailed','traded','completed')`), 4);
});

test('claimed without a /reload: the site links the withdrawal and mail to the request itself', () => {
  stocked();
  const id = request(10);
  const second = request(5);
  req.claim(id, officer);
  req.claim(second, officer2); // another officer's request is never touched
  const ev = (seq: number, o: object) => ({ seq, at: now(), guild: GUILD, char: officer.name, key: POTION, alloc: {}, ...o });
  upload({ events: [ev(1, { type: 'withdraw', tab: 1, count: 20 }), ev(2, { type: 'mail', to: 'Some One', count: 10 })] });
  assert.deepEqual([req.getRequest(id)!.status, req.getRequest(id)!.items[0].pulled, req.getRequest(id)!.items[0].delivered], ['claimed', 10, 0]);
  upload({ events: [ev(3, { type: 'mail', to: 'Meg Ember', count: 10 })] });
  assert.equal(req.getRequest(id)!.status, 'completed');
  assert.equal(req.getRequest(second)!.items[0].pulled, 0);
});

test('items handed over before a request was made do not count towards it', () => {
  stocked();
  const id = request(10);
  req.claim(id, officer);
  upload({ events: [{ seq: 1, at: now() - 600, guild: GUILD, char: officer.name, type: 'mail', key: POTION, count: 10, to: 'Meg Ember' }] });
  assert.equal(req.getRequest(id)!.status, 'claimed');
});

test('handing items to someone else does not complete the request', () => {
  stocked();
  const id = request(10);
  req.claim(id, officer);
  upload({ events: [{ seq: 1, at: now(), guild: GUILD, char: officer.name, type: 'trade', key: POTION, count: 10, to: 'Some Thief', alloc: [{ req: id, n: 10 }] }] });
  assert.equal(req.getRequest(id)!.status, 'claimed');
  assert.equal(count(`bank_audit WHERE type = 'traded' AND recipient = 'Some Thief' AND request_id IS NULL`), 1);
});

test('bank log: repeated scans by different officers add each line once', () => {
  stocked();
  const e = (type: string, name: string, n: number, age: number) => ({ type, name, key: POTION, count: n, age });
  const t = now();
  const at = (sec: number, entries: object[], install: string) => ({ install, logs: [{ i: 1, at: sec, guild: GUILD, entries }] });
  assert.equal(upload(at(t - 7200, [e('deposit', 'Meg Ember', 5, 3), e('withdraw', 'Meg Ember', 5, 1), e('withdraw', 'Meg Ember', 5, 1)], 'install-aaaa')).logEntries, 3);
  assert.equal(upload(at(t - 7200, [e('deposit', 'Meg Ember', 5, 3), e('withdraw', 'Meg Ember', 5, 1), e('withdraw', 'Meg Ember', 5, 1)], 'install-bbbb')).logEntries, 0);
  // Two hours later: the same three lines, older now, plus one new one.
  assert.equal(upload(at(t, [e('deposit', 'Meg Ember', 5, 5), e('withdraw', 'Meg Ember', 5, 3), e('withdraw', 'Meg Ember', 5, 3), e('withdraw', 'Meg Ember', 5, 0)], 'install-bbbb')).logEntries, 1);
});

test('bank log lines and addon events for the same withdrawal merge, in either order', () => {
  stocked();
  const event = (seq: number, n: number) => ({ seq, at: now() - 60, guild: GUILD, char: officer.name, type: 'withdraw', tab: 1, key: POTION, count: n });
  const log = (...counts: number[]) => [{ i: 1, at: now(), guild: GUILD, entries: counts.map((n) => ({ type: 'withdraw', name: 'Otto', key: POTION, count: n, age: 0 })) }];
  upload({ events: [event(1, 10)], logs: log(5, 5) }); // addon first; the game split it in two
  upload({ logs: log(5, 5) });
  assert.equal(count(`bank_audit WHERE type = 'withdraw'`), 1);
  db.exec('DELETE FROM bank_audit');
  upload({ logs: log(5, 5) }); // another officer's log arrives first
  upload({ events: [event(2, 10)] });
  assert.equal(count(`bank_audit WHERE type = 'withdraw' AND source = 'both' AND count = 10`), 1);
  assert.equal(count(`bank_audit WHERE type = 'withdraw'`), 1);
});

test('odd or hostile uploads are ignored without breaking anything', () => {
  assert.throws(() => ingest(null, officer));
  assert.throws(() => ingest({ v: 2 }, officer));
  const r = upload({ tabs: {}, logs: 'x', events: [{ seq: 1 }, null, { seq: 'x' }], items: [{ key: "1'; DROP TABLE links" }] });
  assert.equal(r.tabs, 0);
  assert.equal(count('bank_items'), 0);
});

// ---------- Web pages and API ----------

const keys = new Keygrip(['test']);
function cookies(discordId?: string): string {
  const value = Buffer.from(JSON.stringify({ csrf: 'tok', discordId, discordName: 'x' })).toString('base64');
  return `gs=${value}; gs.sig=${keys.sign(`gs=${value}`)}`;
}
const get = (url: string, id?: string) => fetch(base + url, { headers: { cookie: cookies(id) }, redirect: 'manual' });
const post = (url: string, id: string, body: Record<string, string>) =>
  fetch(base + url, { method: 'POST', headers: { cookie: cookies(id) }, redirect: 'manual', body: new URLSearchParams({ csrf: 'tok', ...body }) });

test('only confirmed members get in, and only officers see the officer page', async () => {
  stocked();
  link({ discordId: '9', name: 'Out Sider' }, 9, { status: 'not_member', rank: null });
  link({ discordId: '8', name: 'Pen Ding' }, 8, { status: 'pending', rank: null });
  for (const id of [undefined, '9', '8', '777']) {
    for (const url of ['/bank', '/bank/log', '/bank/cart', '/bank/requests', '/bank/officer', '/bank/icon/118']) {
      assert.equal((await get(url, id)).status, 302, `${url} as ${id}`);
    }
    if (id) assert.ok(!(await (await get('/', id)).text()).includes('Open guild bank'));
  }
  assert.ok((await (await get('/', '1')).text()).includes('Open guild bank'));
  assert.equal((await get('/bank', '1')).status, 200);
  assert.equal((await get('/bank/officer', '1')).status, 302);
  assert.equal((await get('/bank/officer/guide', '1')).status, 302);
  assert.ok((await (await get('/bank/officer/guide', '2')).text()).includes('Take from bank'));
  const officerHtml = await (await get('/bank/officer', '2')).text();
  assert.ok(officerHtml.includes('href="https://github.com/mwdennis/guild-bank/releases"'));
  await post('/bank/officer/tabs', '1', { tab: '2' });
  assert.equal(count('bank_tabs WHERE visible = 1 AND idx = 2'), 0);
});

test('hidden tabs stay out of members\' pages', async () => {
  upload({
    tabs: [tab(1, now(), [[1, POTION, 1]]), tab(2, now(), [[1, CLOAK, 1]])],
    logs: [{ i: 2, at: now(), guild: GUILD, entries: [{ type: 'deposit', name: 'Otto Ficer', key: CLOAK, count: 1, age: 0 }] }],
  });
  db.exec('UPDATE bank_tabs SET visible = 1 WHERE idx = 1');
  for (const url of ['/bank', '/bank/log']) {
    assert.ok(!(await (await get(url, '1')).text()).includes('Cloak of the Eagle'), url);
    assert.ok((await (await get(url, '2')).text()).includes('Cloak of the Eagle'), url);
  }
  await post('/bank/cart/add', '1', { key: CLOAK, qty: '1' });
  assert.equal(count('bank_cart'), 0);
});

test('cart and checkout through the site message the officers, and notes are escaped', async () => {
  stocked();
  assert.equal((await post('/bank/cart/add', '1', { key: POTION, qty: '3' })).status, 302);
  await post('/bank/checkout', '1', { note: '<script>alert(1)</script>' });
  assert.deepEqual(messages, [`new ${(db.prepare('SELECT MAX(id) AS id FROM bank_requests').get() as { id: number }).id}`]);
  const html = await (await get('/bank/officer', '2')).text();
  assert.ok(html.includes('&lt;script&gt;alert(1)'));
  assert.ok(!html.includes('<script>alert(1)'));
  assert.equal((await post('/bank/checkout', '1', { csrf: 'wrong' })).headers.get('location'), '/');
});

test('PC app: connect with a one-time code, sync, and lose access with the officer role', async () => {
  const html = await (await post('/bank/officer/pair', '2', {})).text();
  const code = /class="code">([A-Z0-9-]+)</.exec(html)![1];
  const pair = () => fetch(`${base}/api/bank/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, device: 'PC' }) });
  const { token, officer: name } = (await (await pair()).json()) as { token: string; officer: string };
  assert.equal(name, 'Otto Ficer');
  assert.equal((await pair()).status, 400, 'codes work once');

  const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const payload = Buffer.from(JSON.stringify({ v: 1, install: 'install-pcpc', items, tabs: [tab(1, now(), [[1, POTION, 7]])], events: [] })).toString('base64');
  const res = await fetch(`${base}/api/bank/sync`, { method: 'POST', headers: auth, body: JSON.stringify({ payload }) });
  assert.equal(res.status, 200);
  assert.equal(stock(true)[0].stock, 7);
  db.exec('UPDATE bank_tabs SET visible = 1');
  req.claim(request(2), officer);
  const inbox = (await (await fetch(`${base}/api/bank/inbox`, { headers: auth })).json()) as { inbox: string };
  const data = JSON.parse(Buffer.from(inbox.inbox, 'base64').toString());
  assert.equal(data.claimed[0].to, 'Meg Ember');
  assert.equal(data.acks[0].install, 'install-pcpc');

  assert.equal((await fetch(`${base}/api/bank/inbox`)).status, 401);
  assert.equal((await fetch(`${base}/api/bank/sync`, { method: 'POST', headers: auth, body: '{"payload":"!!"}' })).status, 400);
  const was = discord.isOfficer;
  discord.isOfficer = async () => false;
  assert.equal((await fetch(`${base}/api/bank/inbox`, { headers: auth })).status, 403);
  discord.isOfficer = was;
});
