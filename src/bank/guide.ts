/**
 * "How to deliver a request", for officers. The pictures are drawn with HTML so they stay sharp and
 * need no image files. Keep their wording in step with bot/bank.ts and the addon's UI.lua.
 */
import { DOWNLOADS } from './releases.js';
import { shell, type Viewer } from './views.js';

const CSS = `
  .guide .title { font-size:1.5rem; margin:20px 0 4px; }
  .guide .lead { margin:0 0 18px; color:#c4c8cf; max-width:65ch; }
  .guide ol.steps { list-style:none; margin:0; padding:0; counter-reset:step; }
  .guide .steps > li { display:grid; grid-template-columns:1fr minmax(0,400px); gap:16px 36px; align-items:center; padding:24px; }
  .guide .steps h2 { margin:0 0 8px; display:flex; gap:12px; align-items:center; }
  .guide .steps h2::before { counter-increment:step; content:counter(step); flex:none; width:30px; height:30px; border-radius:50%; background:var(--gold); color:#1a1408; font-size:1rem; line-height:30px; text-align:center; }
  .guide p { margin:0 0 10px; max-width:60ch; } .guide p:last-child { margin-bottom:0; }
  .guide figure { margin:0; } .guide figcaption { color:var(--muted); font-size:.85rem; margin-top:8px; text-align:center; }
  .guide code { background:#0f1115; border:1px solid var(--line); border-radius:5px; padding:1px 6px; overflow-wrap:anywhere; }
  .pic { font-size:14px; line-height:1.45; user-select:none; }
  .press { outline:2px solid var(--gold); outline-offset:3px; }
  .dc { background:#313338; color:#dbdee1; border-radius:8px; padding:14px; }
  .dc .em { background:#2b2d31; border-left:4px solid #e3b04b; border-radius:4px; padding:10px 14px; margin-bottom:12px; }
  .dc .em b { display:block; color:#fff; } .dc .em small { display:block; margin-top:8px; color:#fff; font-weight:600; font-size:13px; }
  .dc .bt { display:inline-block; border-radius:4px; padding:5px 14px; margin-right:10px; color:#fff; font-weight:500; background:#4e5058; } .dc .bt.go { background:#248046; }
  .wow { background:#1b1712; border:2px solid #6b5a35; border-radius:6px; color:#fff; overflow:hidden; }
  .wow .bar { background:#2b2318; color:#ffd100; text-align:center; padding:5px; border-bottom:1px solid #6b5a35; }
  .wow .in { padding:12px; } .wow .rq { background:rgba(255,255,255,.06); padding:10px 12px; }
  .wow .ti { color:#ffd100; } .wow .ln { display:flex; justify-content:space-between; gap:12px; margin:6px 0; } .wow .bag { color:#6cb2ff; } .wow .dim { color:#a39c8e; font-size:12.5px; }
  .wow .bt { display:inline-block; background:#7d1712; border:1px solid #b08a3c; border-radius:3px; color:#ffd100; padding:4px 18px; margin-top:8px; }
  .wow .ft { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:0 12px 12px; } .wow .ft .bt { margin:0; white-space:nowrap; }
  .chat { background:rgba(0,0,0,.6); border:1px solid var(--line); border-radius:6px; padding:12px 14px; } .chat .g { color:#e3b04b; } .chat .type { margin-top:10px; border:1px solid #5a5140; border-radius:4px; padding:4px 10px; background:#0b0b0b; }
  .pop { text-align:center; padding:18px; } .pop .bt { margin:14px 6px 0; min-width:92px; }
  .guide dl { margin:0; } .guide dt { font-weight:600; margin-top:16px; } .guide dt:first-child { margin-top:0; } .guide dd { margin:4px 0 0; color:#c4c8cf; max-width:75ch; }
  .guide .setup { margin:0; padding-left:22px; } .guide .setup li { margin:6px 0; } .guide .card a:not(.btn) { color:var(--gold); }
  @media (max-width:800px) { .guide .steps > li { grid-template-columns:1fr; padding:20px; } }
`;

const pic = (label: string, caption: string, html: string) =>
  `<figure><div class="pic" role="img" aria-label="${label}">${html}</div><figcaption>${caption}</figcaption></figure>`;

/** The addon's window with one request in it. */
const addonWindow = (state: string, button: string) => `<div class="wow"><div class="bar">Guild bank requests</div><div class="in"><div class="rq">
    <div class="ti">#12 for Meg Ember</div>
    <div class="ln"><span>5x Major Mana Potion</span><span class="bag">${state}</span></div>
    <div class="dim">"Raid on Friday"</div>
    <span class="bt press">${button}</span></div></div>
  <div class="ft"><span class="dim">Requests as of 20:15.</span><span class="bt">Sync now</span></div></div>`;

const step = (title: string, text: string, picture: string) => `<li class="card"><div><h2>${title}</h2>${text}</div>${picture}</li>`;

export function guidePage(v: Viewer): string {
  return shell(v, 'officer', 'How to deliver a request', `<div class="guide">
    <p><a class="btn btn-ghost btn-sm" href="/bank/officer">Back to requests</a></p>
    <h2 class="title">How to deliver a request</h2>
    <p class="lead">From a member's request to items in their mailbox. The pictures are drawings, so the real thing will look slightly different.</p>
    <h2>First time? Set up your PC</h2>
    <div class="card"><ol class="setup">
      <li>Download the addon and the app from the <a href="${DOWNLOADS}" target="_blank" rel="noopener">download page</a>. The newest version is at the top.</li>
      <li>Unzip the addon into <code>World of Warcraft\\_forever_\\Interface\\AddOns</code>, then restart the game.</li>
      <li>Run <code>GuildBankSync-Setup.exe</code> to install the app. Windows may warn you because the app isn't signed: choose <b>More info</b>, then <b>Run anyway</b>. Leave <b>Start with Windows</b> ticked, so it's always running when you play.</li>
      <li>Press <b>Get a code for this PC</b> under <a href="/bank/officer#pc">Your PCs</a> on the Officers page, type the code into the app, and press <b>Connect</b>.</li>
    </ol></div>

    <h2>Delivering a request</h2>
    <ol class="steps">
      ${step('Claim the request',
        `<p>The bot messages you on Discord when a member asks for something. Press <b>Claim</b>, and the other officers see that it's yours.</p>
         <p>You can also claim it on the <a href="/bank/officer">Officers page</a>.</p>`,
        pic('Discord message about request 12, with the Claim button highlighted', 'The message from the bot',
          `<div class="dc"><div class="em"><b>Guild bank request #12 from Meg Ember</b><b style="display:inline">5x</b> Major Mana Potion<small>Status</small>Waiting for an officer</div>
           <span class="bt go press">Claim</span><span class="bt">Decline</span></div>`))}
      ${step('Load it into the game',
        `<p>Make sure the Guild Bank Sync app is running on your PC. Wait about 15 seconds after claiming, then type <code>/reload</code> in game.</p>
         <p>A chat message tells you how many requests are yours.</p>`,
        pic('Game chat showing one request claimed by you', 'The game only picks up new requests when it reloads',
          `<div class="chat"><span class="g">Guild Bank Sync:</span> 1 claimed by you, 0 waiting for an officer. Type /gbs to open.<div class="type">/reload</div></div>`))}
      ${step('Take the items out',
        `<p>Open the guild bank. The addon window opens by itself. Wait for "Bank saved" in chat, then press <b>Take from bank</b>.</p>
         <p>It takes exactly the amount asked for, and splits stacks if it has to. Keep a free bag slot or two.</p>`,
        pic('Addon window with the Take from bank button highlighted', 'At the guild bank', addonWindow('', 'Take from bank')))}
      ${step('Mail or trade them',
        `<p><b>By mail:</b> open a mailbox and press <b>Fill mail</b>. It fills in the name and attaches the items. Check it, then press Send.</p>
         <p><b>By trade:</b> open a trade with the member and press <b>Fill trade</b>. Accept as usual.</p>`,
        pic('Addon window with the Fill mail button highlighted', 'At a mailbox', addonWindow('In your bags', 'Fill mail')))}
      ${step('Reload to update the site',
        `<p>The addon offers to reload once the items are sent. Press <b>Okay</b>, and the request changes to <b>Delivered</b> on the site a few seconds later.</p>
         <p>More to deliver? Press <b>Later</b> and reload once at the end.</p>`,
        pic('Popup asking to reload, with the Okay button highlighted', 'After sending the mail or finishing the trade',
          `<div class="wow pop">Request #12 delivered to Meg Ember.<br><br>Reload your interface now to update the website?<br><span class="bt press">Okay</span><span class="bt">Later</span></div>`))}
    </ol>

    <h2>If something doesn't look right</h2>
    <div class="card"><dl>
      <dt>The request isn't in the addon window</dt>
      <dd>Open the app from its icon next to the clock and check that it says "Up to date" or "Connected". Then type <code>/reload</code>. The window only lists requests you claimed yourself.</dd>
      <dt>The site still says Claimed after I sent everything</dt>
      <dd>Type <code>/reload</code>, wait 15 seconds and refresh the page. The game doesn't save anything for the site until then.</dd>
      <dt>I gave the items to the member's alt</dt>
      <dd>The addon can't tell it was for the request. Press <b>Mark delivered</b> on the Officers page and say who you gave them to.</dd>
      <dt>I can't deliver it after all</dt>
      <dd>Put anything you took out back in the bank. Then press <b>Release</b> to let another officer take over, or <b>Decline</b> with a reason the member will see.</dd>
      <dt>I'd rather move the items by hand</dt>
      <dd>That works too. The addon notices what you withdraw, mail and trade, with or without its buttons.</dd>
    </dl></div>

    <h2 id="update">Updating or removing it</h2>
    <div class="card"><ol class="setup">
      <li>The bot messages you when there's a new version, and says whether you need the addon, the app or both. Older versions are on the <a href="${DOWNLOADS}" target="_blank" rel="noopener">download page</a>.</li>
      <li><b>Addon:</b> delete the old <code>GuildBankSync</code> folder in <code>AddOns</code>, unzip the new one in its place, then restart the game. A <code>/reload</code> isn't always enough, because the game only finds new files when it starts.</li>
      <li><b>App:</b> run the new <code>GuildBankSync-Setup.exe</code>. It replaces the old version and stays connected. If you had a version without an installer, delete the old <code>GuildBankSync.exe</code> afterwards.</li>
      <li><b>Removing it:</b> uninstall Guild Bank Sync in Windows under <b>Settings → Apps</b>, then delete the <code>GuildBankSync</code> folder in <code>AddOns</code>.</li>
    </ol></div>
  </div>`, CSS);
}
