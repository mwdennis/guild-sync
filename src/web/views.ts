import { config, rankName } from '../config.js';
import { backgroundUrl } from '../background.js';
import { crestUrl, hasOfficialCrest } from '../crest.js';
import type { Character } from '../blizzard.js';
import type { LinkRow } from '../db.js';

export const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const CLASS_COLORS: Record<string, string> = {
  'Death Knight': '#C41E3A', 'Demon Hunter': '#A330C9', Druid: '#FF7C0A', Evoker: '#33937F', Hunter: '#AAD372',
  Mage: '#3FC7EB', Monk: '#00FF98', Paladin: '#F48CBA', Priest: '#FFFFFF', Rogue: '#FFF468', Shaman: '#0070DD',
  Warlock: '#8788EE', Warrior: '#C69B6D',
};

// Shown on every page. Members asked whether linking accounts is safe, so this says
// plainly what the site receives and links to Discord's and Blizzard's own pages.
// Keep it in step with the OAuth scopes in server.ts and blizzard.ts.
const SAFETY_FOOTER = `<footer class="safety">
  <h2>Is linking my accounts safe?</h2>
  <p style="margin:0">You sign in on Discord's and Blizzard's own pages, not this one. This site never sees your password, and each sign-in only asks for the minimum it needs.</p>
  <h3>What this site receives</h3>
  <ul>
    <li><b>Discord</b> (permission: <code>identify</code>): your Discord user ID, username and avatar. Not your email, your servers, your friends or your messages.</li>
    <li><b>Battle.net</b> (permissions: <code>openid</code>, <code>wow.profile</code>): your Battle.net account ID, BattleTag and WoW character list. Nothing about payments, your email or your other games.</li>
    <li>The sign-in tokens are used once and thrown away. We keep only your Discord ID and name, BattleTag, and the character you picked. <b>Unlink</b> deletes that record.</li>
  </ul>
  <h3>Remove access any time</h3>
  <ul>
    <li>Discord: <b>User Settings → Authorized Apps → Deauthorize</b>.</li>
    <li>Battle.net: <a href="https://account.battle.net/connections" rel="noopener" target="_blank">account.battle.net → Connections</a> → Authorized Applications.</li>
  </ul>
  <h3>Official articles</h3>
  <ul>
    <li><a href="https://support.blizzard.com/en/article/32228" rel="noopener" target="_blank">Blizzard Support: Log in with Blizzard</a> (how third-party sign-in works and how to revoke it)</li>
    <li><a href="https://docs.discord.com/developers/topics/oauth2" rel="noopener" target="_blank">Discord: OAuth2 and permission scopes</a> (what each permission, including <code>identify</code>, allows)</li>
    <li><a href="https://support.discord.com/hc/en-us/articles/7933951485975" rel="noopener" target="_blank">Discord Support: Visibility of Bot Data Access</a> (what our role bot can see in the server)</li>
  </ul>
</footer>`;

export interface LayoutOptions {
  /** Line under the guild name. */
  sub?: string;
  /** Wider page, for tables. */
  wide?: boolean;
  /** Extra CSS for this page. */
  css?: string;
  /** Show the "is linking safe" notes (on by default). */
  safety?: boolean;
}

export function layout(title: string, body: string, opts: LayoutOptions = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(config.guild.name)}</title>
<link rel="preload" href="/fonts/marcellus-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="icon" href="${crestUrl()}">
<style>
  :root { --bg:#0f1115; --panel:#181b22; --line:#2a2f3a; --text:#e8e6e1; --muted:#9aa0ab; --gold:#e3b04b; --ok:#4cc38a; --warn:#e3a33b; --bad:#e5534b; }
  /* Title font: Marcellus, the closest free match to Blizzard's Friz Quadrata ("BlizQuadrata"). */
  @font-face { font-family: "Marcellus"; font-style: normal; font-weight: 400; font-display: swap;
    src: url("/fonts/marcellus-latin-400-normal.woff2") format("woff2"), url("/fonts/marcellus-latin-400-normal.woff") format("woff"); }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
  body.art { min-height:100vh; background-color:var(--bg);
    background-image: linear-gradient(180deg, rgba(15,17,21,.55) 0%, rgba(15,17,21,.80) 45%, rgba(15,17,21,.94) 100%), var(--art);
    background-size: cover; background-position: center 30%; background-attachment: fixed; }
  body.art h1 { text-shadow: 0 2px 8px rgba(0,0,0,.6); }
  body.art .sub { color:#c4c8cf; text-shadow: 0 1px 4px rgba(0,0,0,.7); }
  body.art .card { background: rgba(24,27,34,.88); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
  main { max-width: 680px; margin: 0 auto; padding: 40px 16px 64px; }
  header.top { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin-bottom:28px; }
  header.top .sub { margin:0; }
  .crest { flex:none; width:80px; height:auto; margin-top:-6px; }
  .tabard { flex:none; margin-top:4px; width:72px; height:auto; border-radius:10px; border:1px solid var(--line); }
  h1 { font: 400 2rem/1.2 "Marcellus", "Palatino Linotype", Palatino, Georgia, serif; margin: 0 0 6px; color: var(--gold); letter-spacing: .01em; }
  .sub { color: var(--muted); margin: 0 0 28px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .step { display:flex; gap:12px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
  .step b { display:block; }
  .step > div { flex: 1 1 260px; min-width: 0; }
  .step > .btn, .step > .done, .step > span.muted { flex: none; }
  .muted { color: var(--muted); font-size: .92rem; }
  .table-wrap { overflow-x:auto; margin-top:12px; }
  table.members { width:100%; border-collapse:collapse; font-size:.92rem; }
  table.members th { text-align:left; font-weight:600; color:var(--muted); font-size:.8rem; text-transform:uppercase; letter-spacing:.04em; padding:6px 10px; border-bottom:1px solid var(--line); white-space:nowrap; }
  table.members td { padding:8px 10px; border-bottom:1px solid var(--line); white-space:nowrap; }
  table.members tr:last-child td { border-bottom:none; }
  table.members .num { text-align:right; }
  .btn { display:inline-block; border:0; border-radius:8px; padding:10px 16px; font:600 15px system-ui, sans-serif; cursor:pointer; text-decoration:none; color:#fff; }
  .btn-discord { background:#5865F2; } .btn-bnet { background:#148EFF; } .btn-gold { background:var(--gold); color:#1a1408; }
  .btn-ghost { background:transparent; color:var(--muted); border:1px solid var(--line); }
  .done { color: var(--ok); font-weight: 600; }
  .chars { display:grid; gap:10px; }
  .char { display:flex; align-items:center; gap:12px; padding:12px 14px; border:1px solid var(--line); border-radius:10px; cursor:pointer; }
  .char:hover { border-color: var(--gold); }
  .char input { accent-color: var(--gold); width:18px; height:18px; }
  .char .name { font-weight:700; }
  .tag { font-size:.75rem; padding:2px 8px; border-radius:99px; border:1px solid var(--line); color:var(--muted); margin-left:auto; white-space:nowrap; }
  .tag.home { color: var(--gold); border-color: var(--gold); }
  .status { font-weight:700; } .s-member { color:var(--ok); } .s-pending { color:var(--warn); } .s-not_member { color:var(--bad); }
  .row { display:flex; gap:10px; flex-wrap:wrap; margin-top:16px; }
  .alert { border-left: 3px solid var(--warn); padding: 10px 14px; background: #221d12; border-radius: 6px; margin-bottom: 16px; }
  form { margin: 0; }
  footer.safety { margin-top: 40px; padding-top: 20px; border-top: 1px solid var(--line); color: var(--muted); font-size: .88rem; }
  footer.safety h2 { font-size: 1rem; color: var(--text); margin: 0 0 8px; }
  footer.safety h3 { font-size: .9rem; color: var(--text); margin: 16px 0 4px; }
  footer.safety ul { margin: 4px 0 0; padding-left: 20px; }
  footer.safety li { margin: 2px 0; }
  footer.safety a { color: var(--gold); }
  main.wide { max-width: 1040px; }
${opts.css ?? ''}</style>
</head>
${(() => {
  const art = backgroundUrl();
  const main = opts.wide ? '<main class="wide">' : '<main>';
  return art ? `<body class="art" style="--art:url('${art}')">${main}` : `<body>${main}`;
})()}
<header class="top">
  <div>
    <h1>${esc(config.guild.name)}</h1>
    <p class="sub">${esc(opts.sub ?? 'Link your WoW: Forever character to get your guild roles on Discord.')}</p>
  </div>
  ${
    hasOfficialCrest()
      ? `<img class="crest" src="${crestUrl()}" width="80" height="96" alt="${esc(config.guild.name)} guild crest">`
      : `<img class="tabard" src="${crestUrl()}" width="72" height="69" alt="${esc(config.guild.name)} guild tabard">`
  }
</header>
${body}
${opts.safety === false ? '' : SAFETY_FOOTER}
</main></body></html>`;
}

export function statusLine(link: LinkRow): string {
  const label =
    link.status === 'member'
      ? link.rank === null
        ? 'Guild member · rank awaiting officer confirmation'
        : rankName(link.rank)
      : link.status === 'pending'
        ? 'Pending verification'
        : `Not in ${config.guild.name}`;
  return `<span class="status s-${link.status}">${esc(label)}</span>`;
}

export interface MemberListRow {
  link: LinkRow;
  discord: { name: string; username: string };
}

const memberListAudience = () =>
  `${rankName(config.site.memberListMinRank)}${config.site.memberListMinRank > 0 ? ' and above' : ''}`;

/** The /members page: linked guild members, only for config.site.memberListMinRank or higher. */
export function membersPage(rows: MemberListRow[]): string {
  return layout('Linked guild members', `${memberListCard(rows)}
    <div class="row" style="margin-top:0"><a class="btn btn-ghost" href="/">Back to my character</a></div>`, {
    sub: 'Guild members who have linked their Discord and Battle.net accounts.',
    safety: false,
  });
}

function memberListCard(rows: MemberListRow[]): string {
  const body = rows.length
    ? `<div class="table-wrap"><table class="members">
        <thead><tr><th>Character</th><th>Class</th><th class="num">Level</th><th>Guild rank</th><th>Discord</th></tr></thead>
        <tbody>${rows
          .map(
            ({ link, discord }) => `<tr>
              <td><span style="color:${CLASS_COLORS[link.class_name ?? ''] ?? 'inherit'};font-weight:600">${esc(link.character_name)}</span></td>
              <td>${esc(link.class_name ?? '')}</td>
              <td class="num">${esc(link.level ?? '')}</td>
              <td>${link.rank === null ? '<span class="muted">Unconfirmed</span>' : esc(rankName(link.rank))}</td>
              <td>${esc(discord.name)}${discord.username && discord.username !== discord.name ? ` <span class="muted">@${esc(discord.username)}</span>` : ''}</td>
            </tr>`,
          )
          .join('')}</tbody></table></div>`
    : `<p class="muted" style="margin:8px 0 0">No guild members have linked their accounts yet.</p>`;
  return `<div class="card"><b>Linked guild members</b> <span class="muted">(${rows.length})</span>
    <p class="muted" style="margin:4px 0 0">Visible to ${esc(memberListAudience())}.</p>
    ${body}</div>`;
}

export function homePage(opts: {
  discordName?: string;
  link?: LinkRow;
  csrf: string;
  error?: string;
  /** Show the link to the member list (viewer is at config.site.memberListMinRank or higher). */
  canSeeMembers?: boolean;
}): string {
  const { discordName, link, csrf, error, canSeeMembers } = opts;
  const discordStep = discordName
    ? `<div class="step"><div><b>1. Discord</b><span class="muted">Signed in as ${esc(discordName)}</span></div><span class="done">✓</span></div>`
    : `<div class="step"><div><b>1. Sign in with Discord</b><span class="muted">So we know which Discord account gets the roles.</span></div><a class="btn btn-discord" href="/auth/discord">Sign in with Discord</a></div>`;

  const bnetStep = `<div class="step"><div><b>2. Connect Battle.net</b><span class="muted">We read your Forever character list. We never see your password.</span></div>${
    discordName ? `<a class="btn btn-bnet" href="/auth/bnet">${link ? 'Change character' : 'Connect Battle.net'}</a>` : `<span class="muted">Sign in with Discord first</span>`
  }</div>`;

  const discordGameStep = `<div class="step"><div><b>3. Connect Discord in game</b><span class="muted">Link Discord in WoW's options so guild chat and the guild Discord share messages.</span></div><a class="btn btn-discord" href="/discord-in-game">Show me how</a></div>`;

  // Guild members only; everyone else doesn't see that it exists.
  const bankStep =
    config.bank.enabled && link?.status === 'member'
      ? `<div class="card"><div class="step"><div><b>Guild bank</b><span class="muted">See what's in the bank, request items and read the audit log.</span></div><a class="btn btn-gold" href="/bank">Open guild bank</a></div></div>`
      : '';

  const current = link
    ? `<div class="card"><b>Linked character</b>
        <p style="margin:6px 0 0"><span class="name" style="color:${CLASS_COLORS[link.class_name ?? ''] ?? 'inherit'};font-weight:700">${esc(link.character_name)}</span>
        <span class="muted">${link.realm_name ? `· ${esc(link.realm_name)} ` : ''}· level ${esc(link.level)} ${esc(link.class_name)}</span></p>
        <p style="margin:6px 0 0">${statusLine(link)}</p>
        ${link.status === 'pending' ? `<p class="muted">Blizzard isn't sharing Forever guild data yet. An officer will confirm your rank in Discord.</p>` : ''}
        <div class="row">
          <form method="post" action="/unlink"><input type="hidden" name="csrf" value="${esc(csrf)}"><button class="btn btn-ghost">Unlink</button></form>
          <a class="btn btn-ghost" href="/logout">Sign out</a>
        </div></div>`
    : '';

  return layout(
    'Link your character',
    `${error ? `<div class="alert">${esc(error)}</div>` : ''}
     ${current}
     <div class="card">${discordStep}</div>
     <div class="card">${bnetStep}</div>
     <div class="card">${discordGameStep}</div>
     ${bankStep}
     ${
       canSeeMembers
         ? `<div class="card"><div class="step"><div><b>Linked guild members</b><span class="muted">Everyone who has linked their accounts: character, class, level, rank and Discord name. Visible to ${esc(memberListAudience())}.</span></div><a class="btn btn-gold" href="/members">View members</a></div></div>`
         : ''
     }`,
  );
}

const home = (c: Character) => !!config.guild.realmSlug && c.realmSlug === config.guild.realmSlug;

export function charactersPage(chars: Character[], csrf: string): string {
  if (!chars.length) {
    return layout(
      'No characters',
      `<div class="card"><b>No WoW: Forever characters found</b>
       <p class="muted">This Battle.net account has no characters on Forever realms yet, or Blizzard hasn't published them. New characters can take a little while to appear — log out of the game fully, wait a few minutes, then try again.</p>
       <div class="row"><a class="btn btn-bnet" href="/auth/bnet">Try again</a><a class="btn btn-ghost" href="/">Back</a></div></div>`,
    );
  }
  const items = chars
    .map(
      (c, i) => `<label class="char">
        <input type="radio" name="character" value="${esc(`${c.realmSlug}:${c.id}`)}" ${i === 0 ? 'checked' : ''}>
        <span><span class="name" style="color:${CLASS_COLORS[c.className] ?? 'inherit'}">${esc(c.displayName)}</span>
        <span class="muted">${c.realmName ? ` · ${esc(c.realmName)}` : ''} · ${esc(c.level)} ${esc(c.raceName)} ${esc(c.className)}</span></span>
        ${home(c) ? `<span class="tag home">Guild realm</span>` : c.faction ? `<span class="tag">${esc(c.faction)}</span>` : ''}
      </label>`,
    )
    .join('');
  return layout(
    'Choose a character',
    `<form method="post" action="/characters" class="card">
       <b>Choose the character to link</b>
       <p class="muted">Pick your main in ${esc(config.guild.name)}. Your Discord roles follow this character's guild rank.</p>
       <div class="chars">${items}</div>
       <input type="hidden" name="csrf" value="${esc(csrf)}">
       <div class="row"><button class="btn btn-gold">Link character</button><a class="btn btn-ghost" href="/">Cancel</a></div>
     </form>`,
  );
}

export function resultPage(link: LinkRow, detail: string, roleWarning?: string): string {
  return layout(
    'Linked',
    `<div class="card"><b>${esc(link.character_name)} is linked</b>
      <p style="margin:6px 0">${statusLine(link)}</p>
      <p class="muted">${esc(detail)}</p>
      ${roleWarning ? `<div class="alert">${esc(roleWarning)}</div>` : ''}
      <div class="row"><a class="btn btn-gold" href="/">Done</a></div></div>`,
  );
}
