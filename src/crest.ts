/**
 * The guild's official crest (tabard), drawn from Blizzard's own artwork.
 *
 * Blizzard serves the emblem and border as plain white images; the game tints them with the
 * guild's colours. refreshCrest() reads the crest from the guild endpoint, keeps local copies of
 * the two images (in the data folder, next to the database), and crestSvg() layers them over the
 * background colour, tinted, as one self-contained SVG. If none of that is available the site
 * falls back to public/tabard.png.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from './config.js';
import { getGuildCrest, getMediaImageUrl, type GuildCrest } from './blizzard.js';

const dir = path.join(path.dirname(path.resolve(env.databasePath)), 'crest');
const metaFile = path.join(dir, 'crest.json');
const imgFile = (name: 'emblem' | 'border') => path.join(dir, `${name}.png`);

let svg: string | null = null;
let version = '';

function build(crest: GuildCrest): void {
  const emblem = fs.readFileSync(imgFile('emblem')).toString('base64');
  const border = fs.readFileSync(imgFile('border')).toString('base64');
  // Multiply the white artwork by the colour (as the game does), keeping its shading and transparency.
  const tint = (id: string, [r, g, b]: number[]) =>
    `<filter id="${id}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${(r / 255).toFixed(4)} 0 0 0 0 0 ${(g / 255).toFixed(4)} 0 0 0 0 0 ${(b / 255).toFixed(4)} 0 0 0 0 0 1 0"/></filter>`;
  const [br, bg, bb] = crest.background.map((n) => Math.round(Number(n)));
  svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<defs>${tint('e', crest.emblem.rgb)}${tint('b', crest.border.rgb)}</defs>
<rect x="0" y="0" width="100" height="100" rx="14" fill="rgb(${br},${bg},${bb})"/>
<image href="data:image/png;base64,${emblem}" x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid meet" filter="url(#e)"/>
<image href="data:image/png;base64,${border}" x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid meet" filter="url(#b)"/>
</svg>`;
  version = crypto.createHash('sha1').update(svg).digest('hex').slice(0, 10);
}

/** Load the crest saved by an earlier run, so the site shows it straight away after a restart. */
export function loadSavedCrest(): void {
  try {
    if (fs.existsSync(metaFile)) build(JSON.parse(fs.readFileSync(metaFile, 'utf8')) as GuildCrest);
  } catch (err) {
    console.warn('[crest] Saved crest unreadable:', (err as Error).message);
  }
}

async function download(name: 'emblem' | 'border', href: string | undefined): Promise<void> {
  if (!href) throw new Error(`no ${name} media link`);
  const url = await getMediaImageUrl(href);
  if (!url) throw new Error(`no ${name} image URL`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name} image ${res.status}`);
  fs.writeFileSync(imgFile(name), Buffer.from(await res.arrayBuffer()));
}

/** Re-read the crest from Blizzard. Runs with each full sync; failures keep the last good crest. */
export async function refreshCrest(): Promise<void> {
  try {
    const crest = await getGuildCrest();
    if (!crest) return;
    const saved = fs.existsSync(metaFile) ? (JSON.parse(fs.readFileSync(metaFile, 'utf8')) as GuildCrest) : null;
    fs.mkdirSync(dir, { recursive: true });
    if (saved?.emblem.id !== crest.emblem.id || !fs.existsSync(imgFile('emblem'))) await download('emblem', crest.emblem.mediaHref);
    if (saved?.border.id !== crest.border.id || !fs.existsSync(imgFile('border'))) await download('border', crest.border.mediaHref);
    fs.writeFileSync(metaFile, JSON.stringify(crest, null, 2));
    const before = version;
    build(crest);
    if (version !== before) console.log(`[crest] Guild crest updated (emblem ${crest.emblem.id}, border ${crest.border.id})`);
  } catch (err) {
    console.warn('[crest] Could not refresh guild crest:', (err as Error).message);
  }
}

export const crestSvg = (): string | null => svg;
/** Image URL for the header and favicon: the official crest when we have it, else the fallback picture. */
export const crestUrl = (): string => (svg ? `/crest.svg?v=${version}` : '/tabard.png');
