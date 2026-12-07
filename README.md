# 🔷 Blue — All-in-One Discord Bot

<p align="center">
  <b>Minecraft Status · Autoresponder · Announcements · Moderation · Antinuke · Tickets · Giveaways</b><br>
  <i>Every command works with the <code>.</code> prefix <b>and</b> as a slash command.</i><br>
  <b>Made by Blue</b>
</p>

---

## ⚡ One-command install (VPS, no Docker needed)

**Option 1 — copy-paste one line (nothing else needed):**

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/siddhant77311/exam-smp/main/install.sh)
```

It installs `git` / `curl` / **Node.js 18+** if they are missing, downloads the bot into `./blue-bot`,
then asks for your token (hidden input) and boots the bot. If your shell refuses `<(...)`, use:

```bash
curl -fsSL https://raw.githubusercontent.com/siddhant77311/exam-smp/main/install.sh | bash
```

**Option 2 — clone and run:**

```bash
git clone https://github.com/siddhant77311/exam-smp.git blue-bot && cd blue-bot && bash start.sh
```

Either way you will see:

```
? Paste your bot TOKEN:
```

Paste the token (input is hidden), press Enter — the bot boots. Done. 🎉

Re-runs are cheap (`bash start.sh` inside the folder), and you can also use:

```bash
bash start.sh --token=YOUR_TOKEN   # fully non-interactive
bash start.sh --reconfigure        # replace the saved token
TOKEN=YOUR_TOKEN bash start.sh     # token from environment
bash start.sh --install-only       # install deps only, do not start
bash install.sh --update           # refresh the code, keep .env + database.json
```

> ⚠️ **Enable the intents first** (10 seconds): Developer Portal → your app → **Bot** →
> *Privileged Gateway Intents* → **SERVER MEMBERS INTENT = ON**, **MESSAGE CONTENT INTENT = ON**.

### Invite the bot

`bash start.sh` prints your invite link at boot. Or build it manually:

```
https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=8&scope=bot%20applications.commands
```

`CLIENT_ID` is auto-detected from your token, so you usually don't have to do anything.

### Run forever (optional)

```bash
npm i -g pm2
pm2 start index.js --name blue-bot
pm2 save && pm2 startup
```

---

## 📁 Project structure

| File | Purpose |
|------|---------|
| `package.json` | dependencies (`discord.js`, `dotenv`, `axios`) |
| `.env` | `TOKEN`, `CLIENT_ID`, `PREFIX`, custom emoji IDs |
| `index.js` | **the entire bot** — commands, slash registration, buttons, audit-log listeners, database |
| `start.sh` | one-command setup/launcher (asks for the token, installs deps, boots) |
| `install.sh` | universal one-liner installer (`curl \| bash`) — installs Node/git, downloads, runs `start.sh` |
| `database.json` | auto-created on first run, persists everything |

Extras included for convenience: `README.md`, `.env.example`, `.gitignore`, `test/` (local smoke tests).

---

## 🎨 UI & branding

* Every reply, log, panel, giveaway and announcement is a **seamless dark box**:
  `box(description, options)` → `EmbedBuilder` with colour **`#2B2D31`**.
* **Every embed** carries the footer **“Made by Blue”**.
* Every response starts with the module emoji + a **bold title**, with IDs/triggers in `` `code` ``.
* Custom emojis are loaded from `.env` with unicode fallbacks:

```env
EMOJI_CHAT=<:rosechat:123456789012345678>
EMOJI_GAVEL=<:rosegavel:123456789012345679>
EMOJI_ADMIN=<:roseadmin:123456789012345680>
EMOJI_TICKET=<:fev_ticket:123456789012345681>
```

---

## 📚 Command reference (prefix **and** slash)

### 💬 Minecraft (`EMOJI_CHAT`)
| Prefix | Slash | What it does |
|---|---|---|
| `.server ip set <address> [java\|bedrock]` | `/server ip set address:… edition:…` | saves the server per guild |
| `.server ip show` / `.server ip reset` | `/server ip show` / `/server ip reset` | inspect / clear |
| `.status` | `/status` | live data from `api.mcsrvstat.us` (online, IP, players, version, MOTD, icon) |

### 💬 Autoresponder
| Prefix | Slash |
|---|---|
| `.autoresponder add <trigger> <response>` | `/autoresponder add` |
| `.autoresponder rename <old> <new>` | `/autoresponder rename` |
| `.autoresponder remove <trigger>` | `/autoresponder remove` |
| `.autoresponder list` | `/autoresponder list` |

Saved triggers are answered automatically in chat, inside the dark box (4s anti-spam per channel).

### 💬 Announcements
```bash
.announce #announcements Server Update | Changelog: lag fixed, new ranks added
/announce channel:#announcements title:Server Update message:Changelog ...
```
Trailing `everyone` / `here` pings and an image URL are detected automatically.

### 🔨 Moderation (`EMOJI_GAVEL`)
`ban`, `kick`, `mute <user> <minutes>`, `unmute`, `warn`, `warnings [user|clear]`, `clear <1-100>`, `lock [channel]`, `unlock [channel]`
— with permission **and** role-hierarchy checks (`bannable`, `kickable`, `moderatable`, antinuke-whitelist protection).

### 🛡️ Antinuke (`EMOJI_ADMIN`)
```bash
.antinuke enable
.antinuke disable
.antinuke logs #security        (or .wl / .antinuke whitelist @user)
.antinuke whitelist @user
.antinuke status
.punish true
```
Watches `channelDelete`, `roleDelete`, `guildBanAdd` through `fetchAuditLogs`.
**2+ destructive actions inside 10 s** by a non-whitelisted user (excluding the bot and the owner) → immediate ban + alert in the log channel.

### 🎫 Tickets (`EMOJI_TICKET`)
```bash
.ticket setup #create-ticket @Staff
/ticket setup channel:#create-ticket staff_role:@Staff
```
* Panel with **Create Ticket** → private `ticket-<username>-<n>` channel (user + staff role only)
* **Claim Ticket** / **Close Ticket** buttons
* Closing saves a `.txt` transcript, DMs it to the user, logs it and deletes the channel after 3 s
* `.ticket add @user`, `.ticket remove @user`, `.ticket close`

### 🎉 Giveaways (`EMOJI_CHAT`)
```bash
.gstart 60 2 Discord Nitro      # 60 minutes, 2 winners
/gstart minutes:60 winners:2 prize:Discord Nitro
.gend <message_id>              # end early
.greroll <message_id>           # reroll winners
.glist                          # list giveaways (slash: /giveawaylist)
```
Persistent in `database.json`, timers auto-resume after a restart, live `<t:unix:R>` timestamp, double-entry toggling.

### ⚙️ Utility
`help [command]`, `ping`, `selftest` (guild/permission diagnostics), `botinfo`, `invite`, `serverinfo`, `userinfo`, `roleinfo`, `channelinfo`, `avatar`,
`membercount`, `uptime`, `dashboard`, `dbstats`, `modlog #channel`, `welcome set #channel <msg>`, `rules #channel A;B;C`,
`setprefix <new|reset>`, `say #channel Title | Body`, `poll Question | A | B`, `afk [reason]`, `snipe`, `remind <min> <text>`, `reminders [cancel]`.

---

## 🧪 Local tests (optional)

```bash
npm install
node test/run.js     # 141 assertions: every command via prefix + slash, embeds, buttons, antinuke, persistence
node test/boot.js    # boot smoke test
```

---

## 🧯 Troubleshooting

| Problem | Fix |
|---|---|
| `Used disallowed intents` | Enable **Server Members** + **Message Content** in the Developer Portal |
| `Invalid token` / `401` | `bash start.sh --reconfigure` |
| Slash commands not visible | Commands are registered globally — wait up to ~1 h, or set `DEV_GUILD_ID=your_server_id` in `.env` for instant registration |
| `npm install` fails | Check VPS internet / `npm config set registry https://registry.npmjs.org` |
| Ticket / antinuke ban fails | Give the bot role **Administrator** or place it above the target roles, and grant **View Audit Log** |
| Bot goes offline on free hosts | `PORT=3000` exposes a `/` health endpoint (JSON) you can ping |

---

## 🔐 Security notes

* `.env`, `database.json` and `logs/` are git-ignored — never commit your token.
* `start.sh` sets `.env` permissions to `600`.
* Antinuke never punishes the bot itself, other bots, the server owner or whitelisted users.

---

<p align="center"><b>Made by Blue</b></p>


---

## 🌍 Where the bot works (server + DM)

* **Slash commands** are registered with `contexts: [0, 1, 2]` and `integration_types: [0, 1]`,
  so they appear both **in servers** and **in your DMs** (user-install).
* Works in DMs without any config: `ping`, `help`, `botinfo`, `invite`, `uptime`, `status`, `remind`, `reminders`, `userinfo`, `avatar`, `selftest`, `dbstats`.
* Server-only commands (moderation, tickets, giveaways, autoresponder, announce, antinuke) answer with a short
  “**Available here / Server only**” guide in DMs instead of an error.
* `MESSAGE CONTENT` / `GUILD MEMBERS` are **privileged** intents: if the Developer Portal has them off, the bot now
  **retries the login without them** (slash commands, tickets, antinuke, giveaways keep working) instead of dying.
  Set `ENABLE_MESSAGE_CONTENT=0` / `ENABLE_MEMBERS_INTENT=0` in `.env` to skip them from the start.
* Want it in DMs? Install with **`applications.commands`** scope (the invite printed at boot already includes it),
  or use **Install Link → User Install** in the Developer Portal.

---

## 🩺 Bot says “Servers Only” in a server?

Fixed. The bot now self-heals a missing guild object (cached guild / fetched member) instead of failing closed,
and only replies *“Servers Only”* for real DMs. If anything ever looks off, run:

```bash
.selftest      # or /selftest  -> guild context, caches, permissions, DB, module health
```

Then update an existing installation:

```bash
cd blue-bot && bash install.sh --update   # or: git pull && bash start.sh
```
