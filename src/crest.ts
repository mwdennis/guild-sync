/**
 * The guild's official crest (tabard banner), drawn from Blizzard's own artwork.
 *
 * The guild endpoint gives the emblem, border and colours. Blizzard serves the pieces as plain
 * grey images, which the old armory tinted and stacked in a fixed layout (216×240):
 *   shadow → background (tinted) → border (tinted) → emblem (tinted) → overlay (highlights) → hooks
 * refreshCrest() keeps local copies of the pieces (in the data folder, next to the database), and
 * crestSvg() stacks them, tinted, as one self-contained SVG. If none of that is available the site
 * falls back to public/tabard.png.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from './config.js';
import { getGuildCrest, getMediaImageUrl, type GuildCrest } from './blizzard.js';

const dir = path.join(path.dirname(path.resolve(env.databasePath)), 'crest');
const metaFile = path.join(dir, 'crest.json');
const file = (name: string) => path.join(dir, `${name}.png`);

/** Pieces shared by every guild: they live next to the emblem images on Blizzard's render server. */
const STATIC_PIECES = ['bg_00', 'shadow_00', 'overlay_00', 'hooks'] as const;

let svg: string | null = null;
let version = '';

type Rgb = [number, number, number];

function build(crest: GuildCrest): void {
  const img = (name: string) => `data:image/png;base64,${fs.readFileSync(file(name)).toString('base64')}`;
  // Multiply the grey artwork by the colour (as the armory did), keeping its shading and transparency.
  const tint = (id: string, rgb: Rgb) => {
    const [r, g, b] = rgb.map((n) => (Math.min(255, Math.max(0, Number(n))) / 255).toFixed(4));
    return `<filter id="${id}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${r} 0 0 0 0 0 ${g} 0 0 0 0 0 ${b} 0 0 0 0 0 1 0"/></filter>`;
  };
  const layer = (name: string, x: number, y: number, w: number, h: number, filter?: string) =>
    `<image href="${img(name)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none"${filter ? ` filter="url(#${filter})"` : ''}/>`;
  // Same positions as Blizzard's armory tabard; the viewBox crops to the banner itself.
  svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="16 24 184 220" width="184" height="220">
<defs>${tint('bg', crest.background)}${tint('br', crest.border.rgb)}${tint('em', crest.emblem.rgb)}</defs>
${layer('shadow_00', 18, 27, 179, 216)}
${layer('bg_00', 18, 27, 179, 210, 'bg')}
${layer('border', 31, 40, 147, 159, 'br')}
${layer('emblem', 33, 57, 125, 125, 'em')}
${layer('overlay_00', 18, 27, 179, 215)}
${layer('hooks', 18, 27, 179, 32)}
</svg>`;
  version = crypto.createHash('sha1').update(svg).digest('hex').slice(0, 10);
}

const haveAll = () => ['emblem', 'border', ...STATIC_PIECES].every((n) => fs.existsSync(file(n)));

/** Load the crest saved by an earlier run, so the site shows it straight away after a restart. */
export function loadSavedCrest(): void {
  try {
    if (fs.existsSync(metaFile) && haveAll()) build(JSON.parse(fs.readFileSync(metaFile, 'utf8')) as GuildCrest);
  } catch (err) {
    console.warn('[crest] Saved crest unreadable:', (err as Error).message);
  }
}

async function save(name: string, url: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name} image ${res.status}`);
  fs.writeFileSync(file(name), Buffer.from(await res.arrayBuffer()));
}

/** Re-read the crest from Blizzard. Runs with each full sync; failures keep the last good crest. */
export async function refreshCrest(): Promise<void> {
  try {
    const crest = await getGuildCrest();
    if (!crest) return;
    const saved = fs.existsSync(metaFile) ? (JSON.parse(fs.readFileSync(metaFile, 'utf8')) as GuildCrest) : null;
    fs.mkdirSync(dir, { recursive: true });

    let emblemUrl: string | null = null;
    for (const part of ['emblem', 'border'] as const) {
      if (saved?.[part].id === crest[part].id && fs.existsSync(file(part)) && !(part === 'emblem' && STATIC_PIECES.some((n) => !fs.existsSync(file(n))))) continue;
      const url = crest[part].mediaHref ? await getMediaImageUrl(crest[part].mediaHref!) : null;
      if (!url) throw new Error(`no ${part} image URL`);
      if (part === 'emblem') emblemUrl = url;
      await save(part, url);
    }
    // The shared pieces sit beside the emblem image, e.g. .../guild/tabards/bg_00.png
    const missing = STATIC_PIECES.filter((n) => !fs.existsSync(file(n)));
    if (missing.length) {
      emblemUrl ??= crest.emblem.mediaHref ? await getMediaImageUrl(crest.emblem.mediaHref) : null;
      if (!emblemUrl) throw new Error('no emblem image URL to find the shared pieces');
      const base = emblemUrl.replace(/[^/]+$/, '');
      for (const n of missing) await save(n, `${base}${n}.png`);
    }

    fs.writeFileSync(metaFile, JSON.stringify(crest, null, 2));
    const before = version;
    build(crest);
    if (version !== before) console.log(`[crest] Guild crest updated (emblem ${crest.emblem.id}, border ${crest.border.id})`);
  } catch (err) {
    console.warn('[crest] Could not refresh guild crest:', (err as Error).message);
  }
}

export const crestSvg = (): string | null => svg;
/** True when the official crest is available (the fallback picture is a square screenshot). */
export const hasOfficialCrest = (): boolean => svg !== null;
/** Image URL for the header and favicon: the official crest when we have it, else the fallback picture. */
export const crestUrl = (): string => (svg ? `/crest.svg?v=${version}` : '/tabard.png');
