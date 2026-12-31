/**
 * "Connect Discord in game": how members link Battle.net to Discord from WoW's own options, so
 * guild chat and the guild Discord talk to each other. Public page (no sign-in needed).
 *
 * The two screenshots in public/guide/ are from the Forever client (Options → Social). The other
 * pictures are drawn with HTML so they stay sharp. Steps follow Blizzard's announcement:
 * https://news.blizzard.com/en-us/article/24296228/stay-connected-in-world-of-warcraft-with-discord
 */
import { config } from '../config.js';
import { esc, layout } from './views.js';

const CSS = `
  .guide .lead { margin:0 0 18px; color:#c4c8cf; max-width:65ch; }
  .guide h2 { font-size:1.15rem; }
  .guide ol.steps { list-style:none; margin:0; padding:0; counter-reset:step; }
  .guide .steps > li { display:grid; grid-template-columns:1fr minmax(0,400px); gap:16px 36px; align-items:center; padding:24px; }
  .guide .steps h2 { margin:0 0 8px; display:flex; gap:12px; align-items:center; }
  .guide .steps h2::before { counter-increment:step; content:counter(step); flex:none; width:30px; height:30px; border-radius:50%; background:var(--gold); color:#1a1408; font-size:1rem; line-height:30px; text-align:center; }
  .guide p { margin:0 0 10px; max-width:60ch; } .guide p:last-child { margin-bottom:0; }
  .guide figure { margin:0; } .guide figcaption { color:var(--muted); font-size:.85rem; margin-top:8px; text-align:center; }
  .guide code { background:#0f1115; border:1px solid var(--line); border-radius:5px; padding:1px 6px; }
  .guide .card a:not(.btn) { color:var(--gold); }
  .guide img.shot { display:block; max-width:100%; height:auto; border:1px solid var(--line); border-radius:6px; margin:0 auto; }
  .guide .shots { display:flex; flex-wrap:wrap; gap:14px; align-items:center; justify-content:center; }
  .guide .steps > li.full { grid-template-columns:1fr; }
  .pic { font-size:14px; line-height:1.45; user-select:none; }
  .press { outline:2px solid var(--gold); outline-offset:3px; }
  /* WoW-style panels */
  .wow { background:#1b1712; border:2px solid #6b5a35; border-radius:6px; color:#fff; overflow:hidden; }
  .wow .bar { background:#2b2318; color:#ffd100; text-align:center; padding:5px; border-bottom:1px solid #6b5a35; }
  .wow .in { padding:12px; }
  .menu { display:grid; gap:6px; width:200px; margin:0 auto; padding:12px; }
  .menu span { display:block; text-align:center; background:#7d1712; border:1px solid #b08a3c; border-radius:3px; color:#ffd100; padding:4px 10px; }
  .menu span.gap { margin-top:8px; }
  .dd { display:grid; gap:2px; }
  .dd span { padding:5px 10px; border-radius:3px; color:#ffd100; } .dd span.sel { background:rgba(255,209,0,.14); }
  .dd .lbl { color:#ffd100; margin-bottom:6px; }
  /* Browser window */
  .br { background:#f4f5f7; color:#1f2328; border-radius:8px; overflow:hidden; border:1px solid #3a3f4b; }
  .br .url { background:#dfe2e7; padding:6px 10px; font-size:12px; color:#555; display:flex; gap:6px; align-items:center; }
  .br .url::before { content:""; width:8px; height:8px; border-radius:50%; background:#8a8f99; box-shadow:12px 0 #8a8f99, 24px 0 #8a8f99; margin-right:30px; }
  .br .pg { padding:16px; text-align:center; }
  .br .pg b { display:block; font-size:16px; margin-bottom:6px; }
  .br .ok { display:inline-block; margin-top:10px; background:#5865f2; color:#fff; border-radius:4px; padding:6px 18px; font-weight:600; }
  .flow { display:grid; gap:10px; }
  .flow .br .pg { padding:10px 12px; } .flow .br .pg b { font-size:14px; margin-bottom:2px; }
  .flow .br .ok { margin-top:6px; padding:4px 14px; }
  .tick { color:#248046; font-size:22px; line-height:1; display:block; margin-bottom:4px; }
  /* Guild chat */
  .chat { background:rgba(0,0,0,.6); border:1px solid var(--line); border-radius:6px; padding:12px 14px; }
  .chat .g { color:#40ff40; } .chat .tag { display:inline-block; font-size:11px; background:#5865f2; color:#fff; border-radius:3px; padding:0 5px; margin-right:4px; vertical-align:1px; }
  .guide dl { margin:0; } .guide dt { font-weight:600; margin-top:16px; } .guide dt:first-child { margin-top:0; } .guide dd { margin:4px 0 0; color:#c4c8cf; max-width:75ch; }
  @media (max-width:800px) { .guide .steps > li { grid-template-columns:1fr; padding:20px; } }
`;

const pic = (label: string, caption: string, html: string) =>
  `<figure><div class="pic" role="img" aria-label="${label}">${html}</div><figcaption>${caption}</figcaption></figure>`;

const step = (title: string, text: string, picture: string, cls = '') =>
  `<li class="card${cls ? ` ${cls}` : ''}"><div><h2>${title}</h2>${text}</div>${picture}</li>`;

export function discordGuidePage(): string {
  const guild = esc(config.guild.name);
  return layout(
    'Connect Discord in game',
    `<div class="guide">
    <p><a class="btn btn-ghost" href="/">Back to my character</a></p>
    <p class="lead">Link your Battle.net account to Discord from inside the game. Then guild chat and the guild Discord share messages, so you can talk to ${guild} from Discord when you're not playing, and see Discord messages in guild chat when you are. It takes about two minutes and you only do it once. The screenshots are from the game; the other pictures are drawings, so the real thing may look slightly different.</p>
    <ol class="steps">
      ${step('Sign in to Discord in your browser',
        `<p>Open <a href="https://discord.com/app" target="_blank" rel="noopener">discord.com</a> in your web browser and sign in. The game opens the linking pages in your browser, and it's quickest if you're already signed in there.</p>
         <p>Being signed in to the Discord app isn't enough, because the pages open in your browser.</p>`,
        pic('Browser window showing Discord signed in', 'Signed in to Discord in the browser',
          `<div class="br"><div class="url">discord.com/app</div><div class="pg"><b>Discord</b>You're signed in.</div></div>`))}
      ${step('Open the game options',
        `<p>In the game, press <code>Esc</code> to open the Game Menu, then choose <b>Options</b>.</p>`,
        pic('Game Menu with the Options button highlighted', 'Press Esc in game',
          `<div class="wow"><div class="bar">Game Menu</div><div class="menu"><span class="press">Options</span><span>Support</span><span>Macros</span><span>AddOns</span><span class="gap">Log Out</span><span>Exit Game</span><span class="gap">Return to Game</span></div></div>`))}
      ${step('Turn on Discord under Social',
        `<p>Under <b>Gameplay</b>, choose <b>Social</b>. Scroll to the bottom and find <b>Enable Discord Functionality</b>.</p>
         <p>Press the <b>Sign In</b> button next to it. Once you're linked, the same button says <b>Disconnect</b>, like in the picture.</p>`,
        `<figure><div class="shots">
           <img class="shot" src="/guide/wow-options-social.png" width="238" height="304" alt="Options menu with Social selected under Gameplay">
           <img class="shot" src="/guide/wow-discord-row.png" width="632" height="110" alt="The Enable Discord Functionality setting, outlined in red">
         </div><figcaption>Options → Social. This account is already linked, so the button says Disconnect.</figcaption></figure>`,
        'full')}
      ${step('Confirm in your browser',
        `<p>Your browser opens a Battle.net page called <b>Connect to Discord</b>. Press <b>Continue</b>, then approve the link on the <b>Confirm connection</b> page.</p>
         <p>When you see <b>You're connected</b>, close the page and go back to the game.</p>`,
        pic('Three browser pages: Connect to Discord, Confirm connection, and You are connected', 'The pages open in your browser',
          `<div class="flow">
             <div class="br"><div class="url">battle.net</div><div class="pg"><b>Connect to Discord</b><span class="ok press">Continue</span></div></div>
             <div class="br"><div class="url">discord.com</div><div class="pg"><b>Confirm connection</b>Battle.net wants to connect to your Discord account.<br><span class="ok press">Confirm</span></div></div>
             <div class="br"><div class="url">battle.net</div><div class="pg"><span class="tick">✓</span><b>You're connected</b>You can close this page.</div></div>
           </div>`))}
      ${step('Choose the name people see',
        `<p>Just under it, <b>Display Name</b> sets the name shown on your messages when they reach Discord.</p>
         <p><b>Last Online Character Name</b> shows the character you last played in the guild, so guildmates know who's talking. <b>Discord Global Name</b> shows your Discord name instead. <b>Default</b> is currently the same as Last Online Character Name.</p>`,
        pic('Display Name list with Last Online Character Name selected', 'Options → Social → Display Name',
          `<div class="wow"><div class="in"><div class="dd"><div class="lbl">Display Name</div><span>Default</span><span class="sel press">Last Online Character Name</span><span>Discord Global Name</span></div></div></div>`))}
      ${step('Say hello',
        `<p>That's it. Type in guild chat as usual, and your message shows up in the guild Discord too. Messages written in Discord appear in guild chat with a Discord mark next to the name.</p>`,
        pic('Guild chat with one message from Discord and one from the game', 'Guild chat in game',
          `<div class="chat"><div class="g">[Guild] <span class="tag">Discord</span>[Meg]: anyone up for Strat tonight?</div><div class="g">[Guild] [Peyter]: I'm in, give me 10</div></div>`))}
    </ol>

    <h2>If something doesn't look right</h2>
    <div class="card"><dl>
      <dt>Nothing opened when I pressed Sign In</dt>
      <dd>Check behind the game window: the page opens in your default browser. If you play in full screen, press <code>Alt+Tab</code> to find it.</dd>
      <dt>The browser asks me to sign in to Discord</dt>
      <dd>Sign in there, then carry on. If it gets stuck, sign in to Discord in the browser first and press <b>Sign In</b> in the game again.</dd>
      <dt>My messages don't show up in Discord</dt>
      <dd>Check that the button in Options → Social says <b>Disconnect</b>, which means you're linked. Messages from players who haven't linked don't reach Discord: Discord shows a short notice instead.</dd>
      <dt>I want to unlink</dt>
      <dd>Press <b>Disconnect</b> in Options → Social. You can link again whenever you like, with up to five different Discord accounts in any 30 days.</dd>
      <dt>Is this the same as linking on this site?</dt>
      <dd>No, they're separate. Linking on this site gives you your guild roles on Discord. Linking in the game connects guild chat with Discord. It's best to do both.</dd>
    </dl></div>

    <h2>For the guild leader</h2>
    <div class="card"><p>Guild chat only reaches Discord once a guild leader or officer has picked the channel: open the guild window, go to <b>Guild Control</b> → <b>Discord Settings</b>, choose the server and channel, and link it. They need the View Channel, Manage Channel and Send Messages permissions on that channel in Discord.</p>
      <p>Blizzard's full instructions: <a href="https://news.blizzard.com/en-us/article/24296228/stay-connected-in-world-of-warcraft-with-discord" target="_blank" rel="noopener">Stay Connected in World of Warcraft with Discord</a>.</p></div>
  </div>`,
    { sub: 'How to connect Discord to your guild chat in game.', wide: true, css: CSS, safety: false },
  );
}
