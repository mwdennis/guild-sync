/**
 * Page background art. The image at config.site.backgroundUrl is downloaded once into the data
 * folder and served from this site, so visitors don't load it from Blizzard's servers and the page
 * keeps working if that URL ever disappears. Re-downloaded only when the URL in config.json changes.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, env } from './config.js';

const dir = path.dirname(path.resolve(env.databasePath));
const imgFile = path.join(dir, 'background.img');
const metaFile = path.join(dir, 'background.json');

let current: { type: string; version: string } | null = null;

function load(): void {
  try {
    if (!fs.existsSync(imgFile) || !fs.existsSync(metaFile)) return;
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as { url: string; type: string; version: string };
    if (meta.url === config.site.backgroundUrl) current = { type: meta.type, version: meta.version };
  } catch {
    current = null;
  }
}

/** Run at startup. Uses the saved copy straight away, and downloads a new one if the URL changed. */
export async function prepareBackground(): Promise<void> {
  const url = config.site.backgroundUrl;
  if (!url) return;
  load();
  if (current) return;
  try {
    const res = await fetch(url);
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.startsWith('image/')) throw new Error(`${res.status} ${type}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(imgFile, buf);
    const version = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10);
    fs.writeFileSync(metaFile, JSON.stringify({ url, type, version }));
    current = { type, version };
    console.log(`[web] Background image saved (${Math.round(buf.length / 1024)} KB)`);
  } catch (err) {
    console.warn('[web] Could not download background image:', (err as Error).message);
  }
}

/** URL to use in CSS, or null for the plain dark background. */
export const backgroundUrl = (): string | null => (current ? `/background?v=${current.version}` : null);

export function sendBackground(res: import('express').Response): void {
  if (!current) {
    res.status(404).end();
    return;
  }
  res.type(current.type).set('Cache-Control', 'public, max-age=604800, immutable').sendFile(imgFile);
}
