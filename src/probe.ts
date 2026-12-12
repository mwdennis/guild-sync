/**
 * Checks which Blizzard endpoints answer for WoW: Forever, using your app credentials.
 *   npm run probe                      → guild + roster lookups
 *   npm run probe -- <name-surname>   → also a single Forever character, e.g. peyter-elder
 *   npm run probe -- --roster         → also list every member with the rank number Blizzard reports
 * It also checks guild crest (tabard) data: the guild's emblem, border and colours, and image links for them.
 * Run it every so often after launch; when the roster shows ✅, ranks sync automatically.
 */
import { config, env, slugify } from './config.js';

const region = config.guild.region;
const host = `https://${region}.api.blizzard.com`;

const tokenRes = await fetch('https://oauth.battle.net/token', {
  method: 'POST',
  headers: {
    Authorization: 'Basic ' + Buffer.from(`${env.bnetClientId}:${env.bnetClientSecret}`).toString('base64'),
    'Content-Type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({ grant_type: 'client_credentials' }),
});
if (!tokenRes.ok) {
  console.error('Could not get a Battle.net app token:', tokenRes.status, await tokenRes.text());
  process.exit(1);
}
const { access_token } = (await tokenRes.json()) as { access_token: string };

async function probe(label: string, path: string, namespace: string, summarize?: (j: any) => string) {
  const url = `${host}${path}?namespace=${namespace}&locale=${config.blizzard.locale}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${access_token}` } });
  let note = '';
  if (res.ok && summarize) note = ' — ' + summarize(await res.json());
  console.log(`${res.ok ? '✅' : '❌'} ${res.status}  ${label}  [${namespace}]${note}`);
}

const profileNs = config.blizzard.profileNamespace;
const guildSlug = encodeURIComponent(slugify(config.guild.name));

// Forever addresses characters as name-surname with no realm; guilds may follow the same pattern.
const guildPaths = [
  ...(config.guild.realmSlug ? [`/data/wow/guild/${config.guild.realmSlug}/${guildSlug}`] : []),
  `/data/wow/guild/${guildSlug}`,
];
const showRoster = process.argv.includes('--roster');
const args = process.argv.slice(2).filter((x) => x !== '--roster');
const charArgs = args.filter((x) => !/^emblem=\d+$/.test(x));

let rosterLines = '';
let guildJson: any;
for (const p of guildPaths) {
  rosterLines = '';
  await probe(`Guild "${config.guild.name}"`, p, profileNs, (j) => {
    guildJson ??= j;
    return `${j.member_count ?? '?'} members`;
  });
  await probe('Guild roster', `${p}/roster`, profileNs, (j) => {
    const members: any[] = j.members ?? [];
    if (showRoster) {
      // What Blizzard currently reports. Ranks: 0 = Guild Master, counting down the in-game rank list.
      const rows = members
        .map((m) => ({
          rank: m.rank as number,
          name: [m.character?.name, m.character?.surname].filter(Boolean).join(' '),
          label: config.ranks.find((r) => r.rank === m.rank)?.name ?? '(no role mapped)',
        }))
        .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
      rosterLines = rows.map((r) => `   ${r.rank}  ${r.label.padEnd(18)} ${r.name}`).join('\n');
    }
    return `${members.length} members`;
  });
  if (rosterLines) console.log(rosterLines);
}

// npm run probe -- peyter-elder        (Forever: name-surname)
// npm run probe -- dreamscythe peyter  (retail-style: realm then name)
const [a, b] = charArgs;
if (a) {
  const path = b
    ? `/profile/wow/character/${a.toLowerCase()}/${encodeURIComponent(b.toLowerCase())}`
    : `/profile/wow/character/${encodeURIComponent(a.toLowerCase())}`;
  await probe(`Character ${b ? `${b}-${a}` : a}`, path, profileNs, (j) =>
    j.guild ? `guild: ${j.guild.name}${j.guild.key?.href ? ` (${new URL(j.guild.key.href).pathname})` : ''}` : 'no guild',
  );
}

// ---------- Guild crest (tabard) ----------
// The guild endpoint above includes the crest when it works. The emblem and border images
// come from the game-data ("static") namespace, which is separate and may work even if the guild doesn't.
console.log('\nGuild crest');
const staticNs = profileNs.replace(/^profile-/, 'static-');
await probe('Crest catalogue (emblems, borders, colours)', '/data/wow/guild-crest/index', staticNs, (j) =>
  `${j.emblems?.length ?? 0} emblems, ${j.borders?.length ?? 0} borders, ${j.palettes?.emblems?.length ?? 0} emblem colours`,
);

const rgba = (c: any) => (c?.rgba ? `rgba(${c.rgba.r}, ${c.rgba.g}, ${c.rgba.b}, ${c.rgba.a})` : '?');
async function mediaUrl(href?: string): Promise<string> {
  if (!href) return '(no media link)';
  const res = await fetch(href, { headers: { Authorization: `Bearer ${access_token}` } });
  if (!res.ok) return `(media ${res.status})`;
  const j = (await res.json()) as { assets?: { key: string; value: string }[] };
  return j.assets?.find((x) => x.key === 'image')?.value ?? j.assets?.[0]?.value ?? '(no image in media)';
}

const crest = guildJson?.crest;
if (crest) {
  console.log(`   Emblem     id ${crest.emblem?.id}  colour ${rgba(crest.emblem?.color)}`);
  console.log(`              ${await mediaUrl(crest.emblem?.media?.key?.href)}`);
  console.log(`   Border     id ${crest.border?.id}  colour ${rgba(crest.border?.color)}`);
  console.log(`              ${await mediaUrl(crest.border?.media?.key?.href)}`);
  console.log(`   Background colour ${rgba(crest.background?.color)}`);
  console.log('   Open the image links in a browser to see the official artwork.');
} else {
  console.log('   The guild endpoint gave no crest, so the guild\'s own emblem and colours are unknown.');
  const emblemArg = args.find((x) => /^emblem=\d+$/.test(x));
  if (emblemArg) {
    const id = emblemArg.split('=')[1];
    await probe(`Emblem ${id} image`, `/data/wow/media/guild-crest/emblem/${id}`, staticNs, (j) =>
      j.assets?.[0]?.value ?? 'no image',
    );
  } else {
    console.log('   To preview one emblem from the catalogue: npm run probe -- emblem=<id>');
  }
}
