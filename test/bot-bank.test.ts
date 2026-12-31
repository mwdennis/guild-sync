import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bankbot-'));
const cfg = JSON.parse(fs.readFileSync('config.example.json', 'utf8'));
cfg.discord.officerRoleIds = ['officer-role'];
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
Object.assign(process.env, {
  BASE_URL: 'https://guild.example.com', SESSION_SECRET: 'x', DISCORD_CLIENT_ID: 'x', DISCORD_CLIENT_SECRET: 'x', DISCORD_BOT_TOKEN: 'x',
  BNET_CLIENT_ID: 'x', BNET_CLIENT_SECRET: 'x', DATABASE_PATH: path.join(dir, 'test.db'), CONFIG_PATH: path.join(dir, 'config.json'),
});
const { Collection, Events } = await import('discord.js');
const { client } = await import('../src/bot/client.js');
const { registerBank } = await import('../src/bot/bank.js');
const { discord } = await import('../src/bank/hooks.js');
const { db, upsertLink } = await import('../src/db.js');
const { getRequest } = await import('../src/bank/requests.js');
after(() => { void client.destroy(); fs.rmSync(dir, { recursive: true, force: true }); });

// A pretend Discord server that keeps every message as the JSON Discord would receive.
type Sent = { embeds: Array<{ title: string; fields: Array<{ name: string; value: string }> }>; components: Array<{ components: Array<{ custom_id?: string; label: string }> }> };
const inbox = new Map<string, Sent>();
const plain = (m: { embeds: Array<{ toJSON(): unknown }>; components: Array<{ toJSON(): unknown }> }) =>
  ({ embeds: m.embeds.map((e) => e.toJSON()), components: m.components.map((c) => c.toJSON()) }) as Sent;
const person = (id: string, roles: string[], bot = false, closed = false) => ({
  id, user: { bot, username: id }, roles: { cache: new Map(roles.map((r) => [r, {}])) },
  send: async (m: never) => {
    if (closed) throw new Error('Cannot send messages to this user');
    inbox.set(id, plain(m));
    return { id, channelId: `dm-${id}` };
  },
});
const people = new Collection([
  person('otto', ['officer-role']), person('olga', ['officer-role']), person('shy', ['officer-role'], false, true), person('meg', []), person('robot', ['officer-role'], true),
].map((p) => [p.id, p] as const));
Object.assign(client.guilds, { fetch: async () => ({ memberCount: 99, members: { cache: new Collection(), fetch: async (id?: string) => (id ? people.get(id) ?? Promise.reject(new Error('unknown')) : people) } }) });
Object.assign(client.channels, { fetch: async () => ({ isTextBased: () => true, messages: { edit: async (id: string, m: never) => void inbox.set(id, plain(m)) } }) });
client.emit(Events.ClientReady, { user: { tag: 'bot' } } as never);
registerBank();

const press = async (user: string, customId: string, reason?: string) => {
  const said: string[] = [];
  client.emit(Events.InteractionCreate, {
    customId, user: { id: user }, isButton: () => !reason, isModalSubmit: () => !!reason, isChatInputCommand: () => false, fields: { getTextInputValue: () => reason },
    deferUpdate: async () => undefined, followUp: async (m: { content: string }) => void said.push(m.content), showModal: async (m: { toJSON(): { custom_id: string } }) => void said.push(m.toJSON().custom_id),
  } as never);
  await new Promise((r) => setTimeout(r, 50));
  return said[0];
};

test('officers are messaged, and buttons work for officers only', async () => {
  for (const [i, id] of ['otto', 'olga', 'meg'].entries()) {
    upsertLink({ discord_id: id, discord_name: id, bnet_id: id, battletag: null, character_id: i, character_name: `${id} Elder`, profile_path: null, realm_slug: 'f', realm_name: '', class_name: null, level: 1, status: 'member', rank: 3, rank_source: 'api', verified_by: null });
  }
  db.exec(`INSERT INTO bank_items (key, item_id, name) VALUES ('1', 1, 'Potion *of* Doom');
    INSERT INTO bank_requests (id, discord_id, character_name, note, created_at) VALUES (7, 'meg', 'meg Elder', 'hi @everyone', 1), (8, 'meg', 'meg Elder', '', 1);
    INSERT INTO bank_request_items (request_id, item_key, qty) VALUES (7, '1', 3), (8, '1', 1);`);

  await discord.requestCreated(7);
  assert.deepEqual([...inbox.keys()].sort(), ['olga', 'otto']);
  assert.match(inbox.get('otto')!.embeds[0].title, /#7 from meg Elder/);
  assert.equal(inbox.get('otto')!.components[0].components.length, 3);

  assert.match(await press('meg', 'bank:claim:7'), /Only officers/);
  assert.equal(getRequest(7)!.status, 'open');
  assert.match(await press('otto', 'bank:claim:7'), /#7 is yours/);
  assert.equal(inbox.get('olga')!.embeds[0].fields[0].value, 'Claimed by otto Elder');
  assert.equal(inbox.get('olga')!.components[0].components.length, 1, 'Claim and Decline are gone');
  assert.match(await press('olga', 'bank:claim:7'), /already claimed by otto Elder/);

  await discord.requestCreated(8);
  assert.equal(await press('olga', 'bank:decline:8'), 'bank:declined:8');
  assert.match(await press('olga', 'bank:declined:8', 'Saving these for the raid'), /declined/);
  assert.equal(getRequest(8)!.reason, 'Saving these for the raid');
});

test('a new release is messaged once, when its files are ready, and never the ones already out', async () => {
  const { checkReleases, tidyNotes } = await import('../src/bank/releases.js');
  const files = [{ name: 'GuildBankSync-addon.zip' }, { name: 'GuildBankSync.exe' }]; // up to 0.1.2
  const withSetup = [{ name: 'GuildBankSync-addon.zip' }, { name: 'GuildBankSync-Setup.exe' }];
  const rel = (n: number, over = {}) => ({ tag_name: `v0.1.${n}`, body: '', draft: false, published_at: `2027-01-0${n}T00:00:00Z`, assets: files, ...over });
  let list = [rel(1)];
  const realFetch = globalThis.fetch;
  let changed: string[] | null = ['GuildBankSync/UI.lua', 'README.md'];
  const compared: string[] = [];
  globalThis.fetch = (async (url: string) => {
    if (!url.includes('/compare/')) return Response.json(list);
    compared.push(url.split('/compare/')[1]);
    return changed ? Response.json({ files: changed.map((filename) => ({ filename })) }) : new Response('', { status: 404 });
  }) as typeof fetch;
  type Dm = { embeds: Array<{ title: string; description?: string; fields: Array<{ value: string }> }>; components: Array<{ components: Array<{ url: string; label: string }> }> };
  const dm = () => inbox.get('otto') as unknown as Dm;
  const buttons = () => dm().components[0].components.map((c) => c.label);
  try {
    inbox.clear();
    assert.equal(await checkReleases(), null, 'already out at first start');
    list = [rel(2, { assets: [] }), ...list];
    assert.equal(await checkReleases(), null, 'files not attached yet');
    list[0] = rel(2, { body: "## What's Changed\r\n* Add popup by @someone in https://github.com/a/b/pull/3\r\n\r\n**Full Changelog**: https://github.com/a/b" });
    const guilds = client.guilds.fetch;
    Object.assign(client.guilds, { fetch: async () => { throw new Error('Discord is down'); } });
    await assert.rejects(checkReleases());
    Object.assign(client.guilds, { fetch: guilds });
    assert.equal(await checkReleases(), 'v0.1.2', 'tries again after an outage');
    assert.deepEqual([...inbox.keys()].sort(), ['olga', 'otto']);
    assert.equal(dm().embeds[0].title, 'Guild Bank Sync v0.1.2 is out');
    assert.equal(dm().embeds[0].description, '* Add popup');
    assert.match(dm().embeds[0].fields[0].value, /Only the addon.*\n.*compared with v0\.1\.1/);
    assert.deepEqual(buttons(), ['Download addon', 'How to update']);
    assert.equal(dm().components[0].components[0].url, 'https://github.com/mwdennis/guild-bank/releases/download/v0.1.2/GuildBankSync-addon.zip');
    inbox.clear();
    assert.equal(await checkReleases(), null, 'only once');
    list = [rel(4), rel(3), ...list];
    changed = ['app/Syncer.cs'];
    assert.equal(await checkReleases(), 'v0.1.4', 'newest only');
    assert.equal(compared.at(-1), 'v0.1.2...v0.1.4', 'compared with the last one announced');
    assert.deepEqual(buttons(), ['Download app', 'How to update']);
    assert.equal(await checkReleases(), null);

    changed = ['app/Syncer.cs', 'GuildBankSync/Core.lua'];
    list = [rel(5, { assets: withSetup }), ...list];
    assert.equal(await checkReleases(), 'v0.1.5');
    assert.match(dm().components[0].components[1].url, /v0\.1\.5\/GuildBankSync-Setup\.exe$/);
    assert.deepEqual(buttons(), ['Download addon', 'Download app', 'How to update']);

    inbox.clear();
    changed = ['README.md', '.github/workflows/ci.yml'];
    list = [rel(6), ...list];
    assert.equal(await checkReleases(), null, 'nothing officers need');
    assert.equal(inbox.size, 0);

    changed = null; // GitHub can't compare them
    list = [rel(7), ...list];
    assert.equal(await checkReleases(), 'v0.1.7');
    assert.match(dm().embeds[0].fields[0].value, /Download both/);
    assert.equal(tidyNotes('### Fixes\n- one'), '**Fixes**\n- one');
  } finally {
    globalThis.fetch = realFetch;
  }
});
