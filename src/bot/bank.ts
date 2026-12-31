/** Guild bank messages: DMs every officer about new requests, with Claim and Decline buttons. */
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, DiscordAPIError, EmbedBuilder, Events, MessageFlags, ModalBuilder,
  TextInputBuilder, TextInputStyle, escapeMarkdown, type ButtonInteraction, type Collection, type GuildMember, type ModalSubmitInteraction,
} from 'discord.js';
import { config, env } from '../config.js';
import { getLink } from '../db.js';
import { db, type Request } from '../bank/db.js';
import { discord, isBankOfficer } from '../bank/hooks.js';
import type { Release } from '../bank/releases.js';
import { BankError, claim, decline, getRequest } from '../bank/requests.js';
import { client, getServer, logToChannel } from './client.js';

const hasOfficerRole = (m: GuildMember) => config.discord.officerRoleIds.some((id) => m.roles.cache.has(id));

const checked = new Map<string, { at: number; officer: boolean }>();
const CHECK_TTL_MS = 60_000;

/** Holds an officer role right now. Any doubt (Discord down, not in the server) counts as no. */
async function isOfficer(discordId: string): Promise<boolean> {
  const hit = checked.get(discordId);
  if (hit && Date.now() - hit.at < CHECK_TTL_MS) return hit.officer;
  const look = getServer().then((s) => s.members.fetch(discordId)).then(hasOfficerRole);
  look.catch(() => undefined);
  try {
    const officer = await Promise.race([look, new Promise<never>((_, no) => setTimeout(() => no(new Error('timed out')), 4000).unref())]);
    checked.set(discordId, { at: Date.now(), officer });
    return officer;
  } catch (err) {
    if (!(err instanceof DiscordAPIError && err.code === 10007)) console.warn('[bank] Officer check failed:', (err as Error).message);
    return false;
  }
}

/** Everyone with an officer role. Loads the member list once; after that Discord keeps it current. */
async function officers(): Promise<Collection<string, GuildMember>> {
  const server = await getServer();
  const all = server.members.cache.size >= server.memberCount ? server.members.cache : await server.members.fetch();
  return all.filter((m) => !m.user.bot && hasOfficerRole(m));
}

const COLORS = { open: 0xe3b04b, claimed: 0x148eff, completed: 0x4cc38a, declined: 0xe5534b, cancelled: 0x6b7280 };

function message(r: Request) {
  const lines = r.items.map((i) => `**${i.qty}x** ${escapeMarkdown(i.name)}`);
  const list = lines.slice(0, 25).join('\n') + (lines.length > 25 ? `\n…and ${lines.length - 25} more` : '');
  const state = {
    open: 'Waiting for an officer',
    claimed: `Claimed by ${r.claimed_name}`,
    completed: `Delivered by ${r.claimed_name}`,
    declined: 'Declined',
    cancelled: 'Cancelled by the member',
  }[r.status];
  const embed = new EmbedBuilder()
    .setColor(COLORS[r.status])
    .setTitle(`Guild bank request #${r.id} from ${r.character_name}`)
    .setDescription(list)
    .addFields({ name: 'Status', value: escapeMarkdown(state) });
  if (r.note) embed.addFields({ name: 'Note', value: escapeMarkdown(r.note) });
  if (r.status === 'declined' && r.reason) embed.addFields({ name: 'Reason', value: escapeMarkdown(r.reason) });

  const row = new ActionRowBuilder<ButtonBuilder>();
  if (r.status === 'open') {
    row.addComponents(
      new ButtonBuilder().setCustomId(`bank:claim:${r.id}`).setLabel('Claim').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`bank:decline:${r.id}`).setLabel('Decline').setStyle(ButtonStyle.Secondary),
    );
  }
  row.addComponents(new ButtonBuilder().setURL(`${env.baseUrl}/bank/officer`).setLabel('Open on the site').setStyle(ButtonStyle.Link));
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] as never[] } };
}

async function requestCreated(id: number): Promise<void> {
  const r = getRequest(id);
  if (!r) return;
  const missed: string[] = [];
  let sent = 0;
  for (const m of (await officers()).values()) {
    try {
      const dm = await m.send(message(r));
      db.prepare('INSERT OR REPLACE INTO bank_dms (request_id, channel_id, message_id) VALUES (?, ?, ?)').run(id, dm.channelId, dm.id);
      sent++;
    } catch (err) {
      missed.push(m.id); // usually: they don't allow messages from server members
      console.warn(`[bank] Could not message officer ${m.user.username}:`, (err as Error).message);
    }
  }
  console.log(`[bank] Request #${id}: messaged ${sent} officers`);
  await logToChannel(
    `📦 **${escapeMarkdown(r.character_name)}** sent guild bank request #${id}: ${env.baseUrl}/bank/officer` +
      (missed.length ? `\nCouldn't message ${missed.map((x) => `<@${x}>`).join(', ')}. They may have direct messages from server members turned off.` : '') +
      (!sent && !missed.length ? '\n⚠️ Nobody has an officer role from `officerRoleIds`, so no one was messaged.' : ''),
  );
  // Someone may have claimed it while the messages were still going out.
  if (getRequest(id)?.status !== 'open') await requestChanged(id);
}

/** Rewrites the officers' messages, so nobody works on a request that's already taken. */
async function requestChanged(id: number): Promise<void> {
  const r = getRequest(id);
  if (!r) return;
  const sent = db.prepare('SELECT channel_id, message_id FROM bank_dms WHERE request_id = ?').all(id) as Array<{ channel_id: string; message_id: string }>;
  for (const d of sent) {
    try {
      const channel = await client.channels.fetch(d.channel_id);
      if (channel?.isTextBased()) await channel.messages.edit(d.message_id, message(r));
    } catch (err) {
      console.warn(`[bank] Could not update a message for request #${id}:`, (err as Error).message);
    }
  }
}

function whatToGet(r: Release): string {
  if (!r.since) return 'Download both the addon and the Windows app.';
  const what =
    r.addonUrl && r.appUrl ? '**Both the addon and the Windows app** have changed.'
    : r.addonUrl ? "**Only the addon.** The Windows app hasn't changed, so keep the one you have."
    : "**Only the Windows app.** The addon hasn't changed, so keep the one you have.";
  return `${what}\nThat's compared with ${r.since}. If yours is older, download both from the Officers page.`;
}

async function newRelease(release: Release, sending: () => void): Promise<void> {
  const to = await officers();
  if (!to.size) throw new Error('nobody has an officer role to message');
  const embed = new EmbedBuilder()
    .setColor(COLORS.open)
    .setTitle(`Guild Bank Sync ${release.tag} is out`)
    .addFields({ name: 'What you need', value: whatToGet(release) });
  if (release.notes) embed.setDescription(release.notes);
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (release.addonUrl) row.addComponents(new ButtonBuilder().setURL(release.addonUrl).setLabel('Download addon').setStyle(ButtonStyle.Link));
  if (release.appUrl) row.addComponents(new ButtonBuilder().setURL(release.appUrl).setLabel('Download app').setStyle(ButtonStyle.Link));
  row.addComponents(
    new ButtonBuilder().setURL(`${env.baseUrl}/bank/officer/guide#update`).setLabel('How to update').setStyle(ButtonStyle.Link),
  );
  sending();
  let sent = 0;
  for (const m of to.values()) {
    try {
      await m.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });
      sent++;
    } catch (err) {
      console.warn(`[bank] Could not message officer ${m.user.username}:`, (err as Error).message);
    }
  }
  console.log(`[bank] ${release.tag}: messaged ${sent} of ${to.size} officers`);
}

async function onButton(i: ButtonInteraction | ModalSubmitInteraction): Promise<void> {
  const [, what, rawId] = i.customId.split(':');
  const id = Number(rawId);
  if (what === 'decline' && i.isButton()) {
    const reason = new TextInputBuilder().setCustomId('reason').setLabel('Reason the member will see').setStyle(TextInputStyle.Short).setMaxLength(300).setRequired(true);
    // Must be answered within three seconds, so the officer check waits until it's submitted.
    return void (await i.showModal(
      new ModalBuilder().setCustomId(`bank:declined:${id}`).setTitle(`Decline request #${id}`)
        .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reason)),
    ));
  }
  await i.deferUpdate();
  const tell = (content: string) => i.followUp({ content, flags: MessageFlags.Ephemeral });
  const link = getLink(i.user.id);
  if (link?.status !== 'member') return void (await tell(`Link your character at ${env.baseUrl} first, so the audit log shows who handled this.`));
  if (!(await isBankOfficer(link))) return void (await tell('Only officers can do that.'));
  const who = { discordId: i.user.id, name: link.character_name };
  try {
    // Both of these refresh every officer's message, including this one.
    if (what === 'claim') {
      claim(id, who);
      await tell(`Request #${id} is yours. If you're in game, type /reload and it will show up in the addon.`);
    } else if (what === 'declined' && i.isModalSubmit()) {
      decline(id, who, i.fields.getTextInputValue('reason'));
      await tell(`Request #${id} declined.`);
    }
  } catch (err) {
    if (!(err instanceof BankError)) throw err;
    await tell(err.message);
    await requestChanged(id);
  }
}

export function registerBank(): void {
  if (!config.bank.enabled) return;
  Object.assign(discord, { isOfficer, requestCreated, requestChanged, newRelease });
  client.on(Events.InteractionCreate, async (i) => {
    if (!(i.isButton() || i.isModalSubmit()) || !i.customId.startsWith('bank:')) return;
    try {
      await onButton(i);
    } catch (err) {
      console.error('[bank] button failed', err);
      const reply = { content: 'Something went wrong. Please use the website instead.', flags: MessageFlags.Ephemeral } as const;
      await (i.deferred || i.replied ? i.followUp(reply) : i.reply(reply)).catch(() => undefined);
    }
  });
  // Role changes apply straight away instead of after the cache expires.
  client.on(Events.GuildMemberUpdate, (_old, m) => void checked.delete(m.id));
  client.on(Events.GuildMemberRemove, (m) => void checked.delete(m.id));
}
