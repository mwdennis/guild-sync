/** Item icons: fetched from Blizzard once each, saved in the data folder, and served from this site. */
import fs from 'node:fs';
import path from 'node:path';
import { getMediaImageUrl } from '../blizzard.js';
import { config, env } from '../config.js';
import { db } from './db.js';

const dir = path.join(path.dirname(path.resolve(env.databasePath)), 'icons');
const inFlight = new Map<number, Promise<string | null>>();
const failedAt = new Map<number, number>();
const RETRY_MS = 6 * 3600_000;

async function download(id: number, file: string): Promise<string | null> {
  const region = config.guild.region;
  const image = await getMediaImageUrl(`https://${region}.api.blizzard.com/data/wow/media/item/${id}?namespace=static-forever-${region}`);
  const res = image ? await fetch(image) : null;
  if (!res?.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${file}.tmp`, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(`${file}.tmp`, file);
  return file;
}

/** Path of the saved icon, or null if there isn't one. Only for items seen in the bank. */
export async function iconFile(id: number): Promise<string | null> {
  const file = path.join(dir, `${id}.jpg`);
  if (fs.existsSync(file)) return file;
  if (Date.now() - (failedAt.get(id) ?? 0) < RETRY_MS) return null;
  if (!db.prepare('SELECT 1 FROM bank_items WHERE item_id = ?').get(id)) return null;
  let job = inFlight.get(id);
  if (!job) {
    job = download(id, file)
      .catch(() => null)
      .then((f) => {
        inFlight.delete(id);
        if (!f) failedAt.set(id, Date.now());
        return f;
      });
    inFlight.set(id, job);
  }
  return job;
}
