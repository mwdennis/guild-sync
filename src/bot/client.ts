import { Client, Events, GatewayIntentBits, type Guild, type TextChannel } from 'discord.js';
import { config, env } from '../config.js';

export const client = new Client({
  // GuildMembers is a privileged intent: enable "Server Members Intent" in the Developer Portal.
  // It lets the bot apply roles automatically when a linked user joins the server later.
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

let readyResolve: () => void;
export const ready = new Promise<void>((r) => (readyResolve = r));

client.once(Events.ClientReady, (c) => {
  console.log(`[bot] Logged in as ${c.user.tag}`);
  readyResolve();
});

export async function startBot(): Promise<void> {
  await client.login(env.discordBotToken);
  await ready;
}

export async function getServer(): Promise<Guild> {
  await ready;
  return client.guilds.fetch(config.discord.serverId);
}

export async function logToChannel(message: string): Promise<void> {
  if (!config.discord.logChannelId) return;
  try {
    const channel = await client.channels.fetch(config.discord.logChannelId);
    if (channel?.isTextBased()) await (channel as TextChannel).send({ content: message, allowedMentions: { parse: [] } });
  } catch (err) {
    console.warn('[bot] Could not post to log channel:', (err as Error).message);
  }
}

export interface DiscordName {
  /** Display name on Discord (global name, or username if none is set). */
  name: string;
  username: string;
}

/**
 * Current Discord names for the given users, looked up in the server. Users who have left the server
 * (or a slow Discord) are simply missing from the result, and the caller falls back to stored names.
 */
export async function discordNames(userIds: string[]): Promise<Map<string, DiscordName>> {
  const out = new Map<string, DiscordName>();
  if (!userIds.length) return out;
  try {
    const server = await getServer();
    const members = await Promise.race([
      server.members.fetch({ user: userIds }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), 4000)),
    ]);
    for (const m of members.values()) out.set(m.id, { name: m.user.globalName ?? m.user.username, username: m.user.username });
  } catch (err) {
    console.warn('[bot] Could not look up Discord names:', (err as Error).message);
  }
  return out;
}
