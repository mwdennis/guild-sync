/** Watches GitHub for new versions of the officers' addon and Windows app, and has the bot announce them. */
import { config } from '../config.js';
import { db, nowSec } from './db.js';
import { discord } from './hooks.js';

const REPO = 'mwdennis/guild-bank';
/** The full list, because GitHub's "latest" link skips pre-releases. */
export const DOWNLOADS = `https://github.com/${REPO}/releases`;
const CHECK_MS = 60 * 60_000;
/** Attached by the release build a few minutes after publishing. Nothing is announced before then. */
const FILES = ['GuildBankSync-addon.zip', 'GuildBankSync.exe'];

db.exec(`
  -- Versions already announced, or already out when this was first switched on ('' marks that first check).
  CREATE TABLE IF NOT EXISTS bank_releases (
    tag      TEXT PRIMARY KEY,
    seen_at  INTEGER NOT NULL
  );
`);

export interface Release { tag: string; url: string; notes: string }

/** Release notes without GitHub's automatic extras: "by @someone in <link>", headings and the changelog link. */
export function tidyNotes(body: string): string {
  const lines = body
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => !/^\s*(#+\s*what's changed\s*$|\*\*full changelog\*\*)/i.test(l))
    .map((l) => l.replace(/ by @\S+ in https:\/\/github\.com\/\S+\s*$/, '').replace(/^#+\s+(.*)$/, '**$1**'));
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > 1500 ? `${text.slice(0, 1500).trimEnd()}…` : text;
}

/** One check. Returns the version it announced, if any. */
export async function checkReleases(): Promise<string | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'guild-sync' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const all = (await res.json()) as Array<{ tag_name: string; body?: string | null; draft: boolean; published_at: string | null; assets: Array<{ name: string }> }>;
  const ready = all
    .filter((r) => !r.draft && FILES.every((f) => r.assets.some((a) => a.name === f)))
    .sort((a, b) => Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? ''));

  const seen = new Set((db.prepare('SELECT tag FROM bank_releases').all() as Array<{ tag: string }>).map((r) => r.tag));
  const remember = (tags: string[]) => {
    for (const t of tags) db.prepare('INSERT OR IGNORE INTO bank_releases (tag, seen_at) VALUES (?, ?)').run(t, nowSec());
  };
  if (!seen.has('')) {
    remember(['', ...ready.map((r) => r.tag_name)]);
    return null;
  }
  const fresh = ready.filter((r) => !seen.has(r.tag_name));
  if (!fresh.length) return null;
  // Several at once (after downtime): officers only need the newest.
  const { tag_name: tag, body } = fresh[0];
  await discord.newRelease({ tag, url: `${DOWNLOADS}/tag/${encodeURIComponent(tag)}`, notes: tidyNotes(body ?? '') }, () => remember(fresh.map((r) => r.tag_name)));
  return tag;
}

export function startReleaseCheck(): void {
  if (!config.bank.enabled) return;
  const run = () => void checkReleases().catch((err) => console.warn('[bank] Release check failed:', (err as Error).message));
  run();
  setInterval(run, CHECK_MS).unref();
}
