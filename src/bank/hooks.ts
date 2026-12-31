import type { LinkRow } from '../db.js';
import type { Release } from './releases.js';

/**
 * What the guild bank needs from Discord. bot/bank.ts fills these in at startup, which keeps the
 * bank code free of discord.js and lets the tests run without a bot.
 */
export const discord = {
  /** Does this Discord user hold an officer role? Must answer false when Discord can't be reached. */
  isOfficer: async (_discordId: string): Promise<boolean> => false,
  /** A new request was submitted: message the officers. */
  requestCreated: async (_requestId: number): Promise<void> => undefined,
  /** A request was claimed, released, declined, cancelled or completed: refresh those messages. */
  requestChanged: async (_requestId: number): Promise<void> => undefined,
  /**
   * A new addon and app version is out: message the officers. Calls `sending` once Discord is
   * reachable, just before the first message, so an outage means "try again" and never "send twice".
   */
  newRelease: async (_release: Release, _sending: () => void): Promise<void> => undefined,
};

/** May this linked member use the officer features? The Guild Master always can, even without the Discord role. */
export async function isBankOfficer(link: LinkRow | undefined): Promise<boolean> {
  return link?.status === 'member' && (link.rank === 0 || (await discord.isOfficer(link.discord_id)));
}

/** Runs a Discord hook in the background, so a slow or failing Discord never breaks the website. */
export function notify(what: Promise<void>): void {
  what.catch((err) => console.warn('[bank] Discord message failed:', (err as Error).message));
}
