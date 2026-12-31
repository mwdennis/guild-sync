/** Watches GitHub for new versions of the officers' addon and Windows app, and has the bot announce them. */
import { config } from '../config.js';
import { db, nowSec } from './db.js';
import { discord } from './hooks.js';

const REPO = 'mwdennis/guild-bank';
/** The full list, because GitHub's "latest" link skips pre-releases. */
export const DOWNLOADS = `https://github.com/${REPO}/releases`;
const CHECK_MS = 60 * 60_000;
/** Attached by the release build a few minutes after publishing. Nothing is announced before then. */
const ADDON_FILE = 'GuildBankSync-addon.zip';
/** The installer. Versions up to 0.1.2 had the bare .exe instead. */
const APP_FILES = ['GuildBankSync-Setup.exe', 'GuildBankSync.exe'];
const has = (r: { assets: Array<{ name: string }> }, file: string) => r.assets.some((a) => a.name === file);

db.exec(`
  -- Versions already announced, or already out when this was first switched on ('' marks that first check).
  CREATE TABLE IF NOT EXISTS bank_releases (
    tag      TEXT PRIMARY KEY,
    seen_at  INTEGER NOT NULL
  );
`);

export interface Release {
  tag: string;
  notes: string;
  /** The version officers are assumed to have now. Null if what changed since then couldn't be worked out. */
  since: string | null;
  /** Direct download links for the parts that changed. Both, if that couldn't be worked out. */
  addonUrl: string | null;
  appUrl: string | null;
}

const HEADERS = { Accept: 'application/vnd.github+json', 'User-Agent': 'guild-sync' };

/**
 * Which parts changed between two versions, going by the source code. The built files can't be
 * compared: every build is stamped with its version, so they always differ. Null if unknown.
 */
async function changedParts(from: string, to: string): Promise<{ addon: boolean; app: boolean } | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/compare/${encodeURIComponent(from)}...${encodeURIComponent(to)}`, {
    headers: HEADERS, signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const { files } = (await res.json()) as { files?: Array<{ filename: string; previous_filename?: string }> };
  if (!files || files.length >= 300) return null; // GitHub lists 300 at most, so there may be more
  const touched = (folder: string) => files.some((f) => f.filename.startsWith(folder) || !!f.previous_filename?.startsWith(folder));
  return { addon: touched('GuildBankSync/'), app: touched('app/') };
}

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
    headers: HEADERS,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const all = (await res.json()) as Array<{ tag_name: string; body?: string | null; draft: boolean; published_at: string | null; assets: Array<{ name: string }> }>;
  const ready = all
    .filter((r) => !r.draft && has(r, ADDON_FILE) && APP_FILES.some((f) => has(r, f)))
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
  const done = () => remember(fresh.map((r) => r.tag_name));
  const previous = ready.find((r) => seen.has(r.tag_name))?.tag_name ?? null;
  const changed = previous ? await changedParts(previous, tag) : null;
  if (changed && !changed.addon && !changed.app) {
    console.log(`[bank] ${tag}: the addon and app are the same as in ${previous}, so officers weren't messaged`);
    done();
    return null;
  }
  const file = (name: string) => `${DOWNLOADS}/download/${encodeURIComponent(tag)}/${name}`;
  await discord.newRelease(
    {
      tag,
      notes: tidyNotes(body ?? ''),
      since: changed && previous,
      addonUrl: !changed || changed.addon ? file(ADDON_FILE) : null,
      appUrl: !changed || changed.app ? file(APP_FILES.find((f) => has(fresh[0], f))!) : null,
    },
    done,
  );
  return tag;
}

export function startReleaseCheck(): void {
  if (!config.bank.enabled) return;
  const run = () => void checkReleases().catch((err) => console.warn('[bank] Release check failed:', (err as Error).message));
  run();
  setInterval(run, CHECK_MS).unref();
}
