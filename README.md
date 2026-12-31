# WoW: Forever Guild Sync

A small website and Discord bot, running as one process. Guild members:

1. sign in with **Discord** (so we know who gets the roles),
2. sign in with **Battle.net** (scope `wow.profile`), which lists their WoW: Forever characters,
3. pick a character. The bot checks guild membership and rank, then gives them the Discord roles you mapped in `config.json`.

A full re-sync runs on a schedule, so promotions, demotions and people leaving the guild are picked up automatically.

## Blizzard API status for Forever (read this first)

As of December 2026 (checked with `npm run probe`), every endpoint the app uses is live:

| What | Endpoint | Status |
|---|---|---|
| Your own characters | `/profile/user/wow` · `profile-forever-{region}` | ✅ works with a user token |
| Game data | `static-forever-{region}` | ✅ works |
| Single character profile (gives guild) | `/profile/wow/character/{name}-{surname}` | ✅ works |
| Guild and roster (gives rank) | `/data/wow/guild/{guild}` and `/roster` | ✅ works |
| Guild crest images | `/data/wow/media/guild-crest/{emblem,border}/{id}` | ✅ works |

Blizzard hasn't documented the Forever namespace officially, so it's set in `config.json` (`blizzard.profileNamespace`). If they publish a different name, change that value and restart.

The bot handles this in three tiers, picking the best one that answers:

1. **Guild roster live** → membership and rank come from Blizzard. This is authoritative and overrides officer edits.
2. **Only the character profile is live** → membership is confirmed and the member role is granted. Rank waits for an officer.
3. **Neither is live** → the link is saved as *pending*. An officer runs `/verify @user rank:` in Discord.

Nothing needs to change when Blizzard turns the endpoints on: the next sync picks them up. To check, run `npm run probe` (or `docker compose exec guild-sync node dist/probe.js`). Pass a Forever character as `-- name-surname` (e.g. `-- peyter-elder`) to also test that character's profile and see which guild it reports. The probe also checks guild crest (tabard) data: when the guild endpoint answers, it prints the guild's emblem, border and colours with links to Blizzard's official images. Add `emblem=<id>` to preview a single emblem from the catalogue.

If Blizzard has a brief outage, members keep their roles. Only a definitive "not in guild" answer removes roles.

### Discord in game guide

The home page's step 3 links to `/discord-in-game`, an illustrated guide for members on linking Battle.net to Discord in WoW's own options (Options → Social → Enable Discord Functionality), so guild chat and the guild Discord share messages. It's public, needs no sign-in, and is separate from linking on this site. The two screenshots live in `public/guide/`.

### Member list (for guild leaders)

When a member signed in to the site has a confirmed guild rank at or above `site.memberListMinRank` in `config.json`, the home page shows a **View members** button that opens the member list (`/members`), listing every linked guild member: character, class, level, guild rank and Discord name. It's sorted by rank, then name. The default `0` means the Guild Master only; `1` adds the next rank (for example Officers), and so on. Discord names are looked up live from the server, falling back to the name saved when the member linked.

### Guild bank

Confirmed guild members get a **Guild bank** link below the Battle.net step. It opens pages for browsing the bank, requesting items with a cart, following their own requests, and reading the audit log. Anyone who isn't a confirmed member can't open them.

Bank contents come from the game through the officers' addon and Windows app, which live in [mwdennis/guild-bank](https://github.com/mwdennis/guild-bank). How a request flows:

1. A member adds items to the cart and sends the request. Those items are reserved straight away, so two people can't ask for the same ones.
2. The bot messages everyone who has a role from `discord.officerRoleIds`, with **Claim** and **Decline** buttons. When one officer acts, everyone's message updates.
3. The officer takes the items out and mails or trades them in game. The addon records each step, and the request closes by itself once everything has been handed to the character who asked.

**First-time setup:** open **Guild bank → Officers**, get a code for your PC and sync once. Then tick the bank tabs members may see. Every tab starts hidden.

- The Guild Master can always use the Officers page, but only gets Discord messages if they hold one of the `officerRoleIds` roles.
- The audit log combines what the addon saw first-hand with the game's own bank log, so it also covers people without the addon. The in-game log only gives times to the hour, and only keeps the latest entries of each tab, so open the bank regularly.
- The site checks GitHub every hour for new `guild-bank` releases, and the bot messages each one to the officers once its files are attached. It compares the code with the previous release to say whether they need the addon, the app or both, and skips releases where neither changed.
- Item icons are fetched from Blizzard once each and kept in the data folder (`/data/icons/`).

### Page background

The page background is the night-forest art from Blizzard's [WoW: Forever page](https://worldofwarcraft.blizzard.com/en-us/forever), set by `site.backgroundUrl` in `config.json`. The app downloads it once at startup into the data folder (`/data/background.img`) and serves it itself, with a dark gradient over it so text stays readable. Change the URL to use different art (it re-downloads on the next restart), or set it to `""` for a plain dark background. Blizzard owns the artwork; it's used here for a non-commercial guild site.

### Guild crest

The header and browser-tab icon show the guild's official crest as a hanging banner, built the way Blizzard's armory did it. On each full sync the app reads the crest (emblem, border and colours) from the guild endpoint, saves Blizzard's tabard pieces (background, shadow, border, emblem, highlights and hooks) in the data folder (`/data/crest/`), and stacks them with the background, border and emblem tinted in the guild's colours. If an officer changes the tabard in-game, the site picks it up at the next sync. Until the first successful sync, or if Blizzard can't be reached, it shows `public/tabard.png` instead.

## Setup

### 1. Discord application

1. Go to <https://discord.com/developers/applications> and click **New Application**.
2. **OAuth2** → add redirect `https://YOUR-SITE/auth/discord/callback`. Copy the **Client ID** and **Client Secret**.
3. **Bot** → **Reset Token**, and copy it. Turn on **Server Members Intent**.
4. Invite the bot with this URL (replace the client ID):
   `https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot%20applications.commands&permissions=402653184`
   (This grants Manage Roles and Manage Nicknames.)
5. **Server Settings → Roles**: drag the bot's role **above** every rank role it will hand out. Discord won't let a bot assign roles above its own.

### 2. Battle.net client

1. Go to <https://develop.battle.net/access/clients> and create a client.
2. Redirect URL: `https://YOUR-SITE/auth/bnet/callback`
3. Copy the **Client ID** and **Client Secret**.

### 3. Configure

```bash
cp guild-sync.env.example guild-sync.env   # secrets and URLs (git-ignored)
cp config.example.json config.json         # guild, rank → role mapping (git-ignored)
```

To get Discord IDs, turn on **User Settings → Advanced → Developer Mode**, then right-click a server, role or channel and choose **Copy ID**.

`config.json` fields:

| Key | Meaning |
|---|---|
| `guild.name`, `guild.region` | Your in-game guild name, spelled exactly as in game, and region (`us`/`eu`). |
| `guild.realmSlug` | Leave as `""` for Forever. Forever characters are identified by first name + surname (`peyter-elder`), not by realm. The guild's real API address is learned automatically from the first member whose profile Blizzard serves. Only fill this in if Blizzard later confirms guilds use a realm. |
| `blizzard.profileNamespace` | `profile-forever-us` (or `-eu`). Change it if Blizzard renames it. |
| `blizzard.onlyRealms` | Optional list of realm slugs to show in the character picker. Empty means all Forever realms. |
| `discord.serverId` | Your Discord server ID. |
| `discord.memberRoleId` | Role every verified guild member gets, whatever their rank. |
| `discord.officerRoleIds` | Roles allowed to use `/verify`, `/reject`, `/resync`. Anyone with Manage Roles can too. |
| `discord.logChannelId` | Optional channel for link, verify and rank-change messages. |
| `discord.setNickname` | Set the member's server nickname to their character name. |
| `ranks[]` | In-game rank index → Discord role. **0 = Guild Master**, 1 = the next rank down, and so on (up to 9). Unlisted ranks get only the member role. |
| `rankRoleMode` | `exact`: only your rank's role. `cumulative`: your rank's role plus every lower rank's role (an Officer also gets Raider, Member, and so on). |
| `bank.enabled` | Show the guild bank pages (default `true`). |
| `bank.maxOpenRequests` | How many unfinished bank requests one member can have (default 5). |
| `sync.intervalMinutes` | How often to re-check everyone (minimum 15). |
| `sync.removeRolesWhenNotInGuild` | Remove roles from people Blizzard says have left. |

The bot only ever adds or removes the roles listed in `ranks` and `memberRoleId`. Every other role is left alone.

### 4. Run

Docker (recommended):

```bash
docker compose up -d --build
docker compose logs -f
```

Without Docker (Node 20+):

```bash
npm install
npm run build
npm start
```

Slash commands register on your server automatically at startup. Restart after editing `ranks` so `/verify` shows the new choices.

**HTTPS:** Battle.net requires HTTPS redirect URLs (except `localhost`), so the app sits behind a reverse proxy. `docker-compose.yml` publishes no ports. Instead it joins an external Docker network called `proxy`, where the Caddy container reaches it as `guild-sync:3000`. Create the network once with `docker network create proxy`, attach Caddy to it, and set `BASE_URL` to the public `https://` address.

### Updating

```bash
git pull
docker compose up -d --build
```

## Discord commands

| Command | Who | What |
|---|---|---|
| `/link` | Everyone | Shows the website link and your current status. |
| `/status [user]` | Everyone (officers for others) | Shows the linked character and rank. |
| `/unlink [user]` | Everyone (officers for others) | Removes the link and the guild roles. |
| `/verify user rank` | Officers | Confirms membership and sets the rank. This is how ranks are set until Blizzard's roster is live. |
| `/reject user` | Officers | Marks someone as not in the guild and removes their roles. |
| `/resync [user]` | Officers | Re-checks Blizzard now. With no user, re-checks everyone and reports whether the roster endpoint is live. |

## How it fits together

```
src/
  index.ts           starts the bot, web server and scheduler
  config.ts          .env + config.json loading
  db.ts              SQLite: one row per Discord user ↔ character
  blizzard.ts        Battle.net OAuth, character list, roster/profile lookups
  sync.ts            membership merge rules, link/verify/unlink, scheduled resync
  bot/client.ts      discord.js client + log channel
  bot/roles.ts       works out and applies the Discord roles
  bot/commands.ts    slash commands, auto-apply on server join
  bot/bank.ts        officer messages for guild bank requests
  bank/              guild bank: storage, requests, PC app API (api.ts, ingest.ts) and pages
  web/server.ts      Express routes + OAuth flows
  web/views.ts       HTML pages
  probe.ts           checks which Forever endpoints are live
```

## Privacy and security

- Battle.net tokens are used once, during sign-in, and then discarded. Scheduled checks use the app's own credentials.
- Stored per user: Discord ID and name, Battle.net account ID and BattleTag, and the chosen character's name, realm, class, level, membership and rank.
- The guild bank also stores bank contents, requests, and the audit log, which names the characters involved. Members can read the log, apart from activity in hidden tabs.
- Each officer's PC gets its own access key through a one-time code. The site stores only a hash of it, checks on every use that its owner is still an officer, and lets them disconnect the PC.
- Members can see only their own Battle.net characters, so nobody can claim someone else's character. If the same Battle.net owner links a character from a second Discord account, the link moves to the new account and the old account loses its roles.
- OAuth `state` checks and CSRF tokens protect the sign-in and form flows. Session cookies are signed and `httpOnly`.
