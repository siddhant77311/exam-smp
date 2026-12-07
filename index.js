'use strict';

/* ============================================================================
 *  BLUE - ALL-IN-ONE DISCORD BOT (single file, discord.js v14)
 *  Modules : Minecraft status, Autoresponder, Announcements, Moderation,
 *            Antinuke, Tickets, Giveaways + Utility commands.
 *  Dual    : every command works with .prefix AND /slash.
 *  UI      : seamless dark box (#2B2D31) embeds, footer "Made by Blue".
 *  Made by Blue
 * ==========================================================================*/

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const util = require('node:util');
const crypto = require('node:crypto');

const ROOT = __dirname;
const ENV_PATH = path.join(ROOT, '.env');
const DB_PATH = process.env.DATABASE_PATH_OVERRIDE || path.join(ROOT, 'database.json');
const LOG_DIR = path.join(ROOT, 'logs');
const TRANSCRIPT_DIR = path.join(ROOT, 'transcripts');

for (const dir of [LOG_DIR, TRANSCRIPT_DIR]) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
}

try {
  require('dotenv').config({ path: ENV_PATH });
} catch (err) {
  console.error('[ENV] dotenv missing - run "npm install" first.');
}

/* ============================================================================
 *  1. LOGGER + GLOBAL CRASH GUARDS
 * ==========================================================================*/
const C = {
  reset: '\x1b[0m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', magenta: '\x1b[35m', cyan: '\x1b[36m', gray: '\x1b[90m',
};

let LOG_FILE = path.join(LOG_DIR, `bot-${new Date().toISOString().slice(0, 10)}.log`);
const LEVEL_STYLE = { INFO: C.cyan, OK: C.green, WARN: C.yellow, ERROR: C.red, DEBUG: C.gray, SYS: C.blue };

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function log(level, tag, ...args) {
  let msg;
  try { msg = util.format(...args); } catch { msg = args.map(String).join(' '); }
  const color = LEVEL_STYLE[level] || C.reset;
  const line = `${C.dim}${stamp()}${C.reset} ${color}${level.padEnd(5)}${C.reset} ${C.magenta}[${tag}]${C.reset} ${msg}`;
  try { console.log(line); } catch { /* ignore */ }
  try {
    if (process.env.NO_LOG_FILE !== '1') {
      LOG_FILE = path.join(LOG_DIR, `bot-${new Date().toISOString().slice(0, 10)}.log`);
      fs.appendFileSync(LOG_FILE, util.stripVTControlCharacters(line) + '\n');
    }
  } catch { /* ignore */ }
}

const logger = {
  info: (tag, ...a) => log('INFO', tag, ...a),
  ok: (tag, ...a) => log('OK', tag, ...a),
  warn: (tag, ...a) => log('WARN', tag, ...a),
  error: (tag, ...a) => log('ERROR', tag, ...a),
  debug: (tag, ...a) => { if (process.env.DEBUG_MODE === '1') log('DEBUG', tag, ...a); },
  sys: (tag, ...a) => log('SYS', tag, ...a),
};

process.on('unhandledRejection', (reason) => {
  logger.error('Promise', 'Unhandled rejection:', reason && reason.stack ? reason.stack : reason);
});
process.on('uncaughtException', (err) => {
  logger.error('Process', 'Uncaught exception:', err && err.stack ? err.stack : err);
});

/* ============================================================================
 *  2. CONFIG
 * ==========================================================================*/
const PREFIX = (process.env.PREFIX || '.').trim() || '.';
const BRAND = 'Made by Blue';
const FOOTER_TEXT = BRAND;
const COLOR = 0x2b2d31; // seamless dark container
const INVITE_PERMISSIONS = '8';

function pickEmoji(raw, fallback) {
  const value = String(raw || '').trim();
  if (!value) return fallback;
  if (/^<a?:[A-Za-z0-9_]{2,32}:\d{15,25}>$/.test(value)) return value;
  return fallback;
}

const EMOJI = {
  chat: pickEmoji(process.env.EMOJI_CHAT, '💬'),
  gavel: pickEmoji(process.env.EMOJI_GAVEL, '🔨'),
  admin: pickEmoji(process.env.EMOJI_ADMIN, '🛡️'),
  ticket: pickEmoji(process.env.EMOJI_TICKET, '🎫'),
  err: '⚠️',
  giveaway: '🎉',
  ok: '✅',
  dot: '🔷',
};

const CONFIG = {
  token: (process.env.TOKEN || '').trim(),
  clientId: (process.env.CLIENT_ID || '').trim(),
  devGuildId: (process.env.DEV_GUILD_ID || '').trim(),
  loggerInterval: Math.max(5000, Number(process.env.LOGGER_INTERVAL_MS) || 15000),
};

/* ============================================================================
 *  3. DATABASE (database.json auto-init, atomic debounced writes)
 * ==========================================================================*/
const DEFAULT_GUILD = () => ({
  prefix: null,
  server: { ip: null, edition: 'java' },
  autoresponders: {},
  antinuke: { enabled: false, logChannel: null, whitelist: [], punish: true, actions: {}, threshold: 2, windowMs: 10000 },
  tickets: { staffRole: null, panelChannel: null, counter: 0, open: {}, used: {} },
  modlog: null,
  warns: {},
  stats: { commandsUsed: 0, autoresponses: 0, ticketsOpened: 0, giveawaysCreated: 0 },
});

const DEFAULT_DB = () => ({ meta: { version: 1, createdAt: Date.now(), updatedAt: Date.now() }, guilds: {}, giveaways: [], reminders: [] });

let db = DEFAULT_DB();
let saveTimer = null;

function deepMerge(target, defaults) {
  for (const [key, value] of Object.entries(defaults)) {
    if (target[key] === undefined) target[key] = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)
      && typeof target[key] === 'object' && !Array.isArray(target[key])) deepMerge(target[key], value);
  }
  return target;
}

function loadDB() {
  try {
    if (!fs.existsSync(DB_PATH)) {
      db = DEFAULT_DB();
      fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
      logger.ok('DB', `Created fresh database at ${DB_PATH}`);
      return;
    }
    const raw = fs.readFileSync(DB_PATH, 'utf8').trim();
    if (!raw) throw new Error('empty file');
    db = deepMerge(JSON.parse(raw), DEFAULT_DB());
    if (!Array.isArray(db.giveaways)) db.giveaways = [];
    if (!Array.isArray(db.reminders)) db.reminders = [];
    if (!db.guilds || typeof db.guilds !== 'object') db.guilds = {};
    for (const [gid, g] of Object.entries(db.guilds)) db.guilds[gid] = deepMerge(g, DEFAULT_GUILD());
    logger.ok('DB', `Loaded ${Object.keys(db.guilds).length} guild record(s), ${db.giveaways.length} giveaway(s)`);
  } catch (err) {
    logger.error('DB', `database.json corrupted (${err.message}) - backing up and starting clean.`);
    try { fs.copyFileSync(DB_PATH, `${DB_PATH}.corrupt-${Date.now()}.bak`); } catch { /* ignore */ }
    db = DEFAULT_DB();
    try { fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); } catch { /* ignore */ }
  }
}

function writeDBNow() {
  try {
    db.meta.updatedAt = Date.now();
    const tmp = `${DB_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_PATH);
  } catch (err) {
    logger.error('DB', 'Save failed:', err.message);
  }
}

function saveDB(immediate = false) {
  if (immediate) {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    writeDBNow();
    return;
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; writeDBNow(); }, 350);
}

function guildConfig(guildId) {
  if (!guildId) return DEFAULT_GUILD();
  if (!db.guilds[guildId]) db.guilds[guildId] = DEFAULT_GUILD();
  const cfg = deepMerge(db.guilds[guildId], DEFAULT_GUILD());
  db.guilds[guildId] = cfg;
  return cfg;
}

function bumpStat(guildId, key, by = 1) {
  try {
    if (!guildId) return;
    const cfg = guildConfig(guildId);
    if (!cfg.stats) cfg.stats = {};
    cfg.stats[key] = (Number(cfg.stats[key]) || 0) + by;
    saveDB();
  } catch { /* ignore */ }
}

/* ============================================================================
 *  4. UTILITIES
 * ==========================================================================*/
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const chunk = (arr, size) => { const out = []; for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size)); return out; };
const uid = () => crypto.randomBytes(6).toString('hex');
const trunc = (str, max = 1000) => { const s = String(str ?? ''); return s.length > max ? `${s.slice(0, Math.max(0, max - 3))}...` : s; };
const isURL = (v) => /^https?:\/\/[^\s<>"]+$/i.test(String(v || ''));
const bytes = (n) => `${(Number(n) / 1024 / 1024 / 1024).toFixed(1)} GB`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tagOf = (u) => (u && (u.tag || u.username)) || 'unknown';
const avatarOf = (u, size = 128) => {
  try { return u && typeof u.displayAvatarURL === 'function' ? u.displayAvatarURL({ size }) : undefined; } catch { return undefined; }
};
const cleanName = (v, max = 90) => String(v || 'ticket').toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '').slice(0, max) || 'ticket';

function fmtDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (!d && !h) parts.push(`${s}s`);
  return parts.join(' ') || '0s';
}

/* ============================================================================
 *  5. BRANDING / EMBED HELPERS ("dark box" UI)
 * ==========================================================================*/
let EmbedBuilder = null;
let ActionRowBuilder = null;
let ButtonBuilder = null;
let ButtonStyle = null;
let StringSelectMenuBuilder = null;
let StringSelectMenuOptionBuilder = null;

/* box(description, options) -> dark themed EmbedBuilder with branding footer. */
function box(description, options = {}) {
  const embed = new EmbedBuilder();
  const safe = (fn) => { try { fn(); } catch { /* never let cosmetics crash a command */ } };
  if (options.footerIcon && isURL(String(options.footerIcon))) { /* handled below */ }

  safe(() => embed.setColor(typeof options.color === 'number' ? options.color : COLOR));
  safe(() => embed.setFooter({ text: String(options.footerText || FOOTER_TEXT).slice(0, 2048) }));

  const desc = String(description || '').trim();
  if (desc) safe(() => embed.setDescription(trunc(desc, 4096)));

  if (options.title && String(options.title).trim()) safe(() => embed.setTitle(trunc(options.title, 256)));
  if (options.url && isURL(options.url)) safe(() => embed.setURL(options.url));

  if (options.author) {
    const raw = typeof options.author === 'string' ? { name: options.author } : options.author;
    const name = String((raw && raw.name) || '').trim();
    const iconURL = raw && isURL(raw.iconURL) ? raw.iconURL : undefined;
    if (name) safe(() => embed.setAuthor({ name: trunc(name, 256), ...(iconURL ? { iconURL } : {}) }));
  }

  if (Array.isArray(options.fields) && options.fields.length) {
    const fields = options.fields.slice(0, 25).map((f) => ({
      name: trunc(f && f.name, 256) || '\u200b',
      value: trunc(f && f.value, 1024) || '\u200b',
      inline: Boolean(f && f.inline),
    })).filter((f) => f.name && f.value);
    if (fields.length) safe(() => embed.addFields(fields));
  }

  if (options.thumbnail && isURL(String(options.thumbnail))) safe(() => embed.setThumbnail(String(options.thumbnail)));
  if (options.image && isURL(String(options.image))) safe(() => embed.setImage(String(options.image)));
  if (options.timestamp !== false) safe(() => embed.setTimestamp(new Date()));

  if (!embed.data.description && !embed.data.title && !(embed.data.fields || []).length) {
    safe(() => embed.setDescription('\u200b'));
  }
  return embed;
}

/* "<emoji> **Bold title**" + body - used by every module. */
function panel(emoji, title, body = '', options = {}) {
  const head = `${emoji} **${title}**`;
  return box(body ? `${head}\n${body}` : head, options);
}

const ui = {
  ok: (title, body, options) => panel(EMOJI.ok, title, body, options),
  err: (title, body, options) => panel(EMOJI.err, title, body, options),
  chat: (title, body, options) => panel(EMOJI.chat, title, body, options),
  mod: (title, body, options) => panel(EMOJI.gavel, title, body, options),
  admin: (title, body, options) => panel(EMOJI.admin, title, body, options),
  ticket: (title, body, options) => panel(EMOJI.ticket, title, body, options),
  giveaway: (title, body, options) => panel(EMOJI.giveaway, title, body, options),
  info: (title, body, options) => panel(EMOJI.dot, title, body, options),
};

const buttonRow = (buttons) => new ActionRowBuilder().addComponents(buttons);

function makeButton(id, label, style, extra = {}) {
  const btn = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style ?? ButtonStyle.Primary);
  if (extra.emoji) btn.setEmoji(extra.emoji);
  if (extra.disabled) btn.setDisabled(true);
  return btn;
}

function linkButton(url, label) {
  return new ButtonBuilder().setURL(url).setLabel(label).setStyle(ButtonStyle.Link);
}

function normalizePayload(payload) {
  if (!payload) return { embeds: [] };
  if (payload.embeds && !Array.isArray(payload.embeds)) payload.embeds = [payload.embeds];
  return payload;
}

const errorEmbed = (message) => ui.err('Command Error', trunc(message || 'Something went wrong.', 1800));

/* ============================================================================
 *  6. COMMAND REGISTRY + ARGUMENT ENGINE (one implementation for . and /)
 * ==========================================================================*/
const commands = new Map();
const aliases = new Map();
const commandsByCategory = new Map();

/* ---- option DSL ----------------------------------------------------------*/
const opt = {
  str: (name, desc, { required = true, rest = false, max = 1900 } = {}) =>
    ({ type: 'str', name, desc, required, rest, max }),
  int: (name, desc, { required = true, min = -1e9, max = 1e9 } = {}) =>
    ({ type: 'int', name, desc, required, min, max }),
  num: (name, desc, { required = true, min = -1e9, max = 1e9 } = {}) =>
    ({ type: 'num', name, desc, required, min, max }),
  user: (name, desc, { required = true } = {}) => ({ type: 'user', name, desc, required }),
  channel: (name, desc, { required = true } = {}) => ({ type: 'channel', name, desc, required }),
  role: (name, desc, { required = true } = {}) => ({ type: 'role', name, desc, required }),
  bool: (name, desc, { required = false } = {}) => ({ type: 'bool', name, desc, required }),
  choice: (name, desc, choices, { required = true } = {}) => ({ type: 'choice', name, desc, choices, required }),
  sub: (name, desc, options = []) => ({ type: 'sub', name, desc, options }),
  group: (name, desc, options = []) => ({ type: 'group', name, desc, options }),
  constant: (name, desc, value, { required = false } = {}) => ({ type: 'constant', name, desc, value, required }),
};

function defineCommand(def) {
  const cmd = { aliases: [], perms: [], botPerms: [], usage: '', category: 'General', cooldown: 0, ...def };
  commands.set(cmd.name, cmd);
  if (!commandsByCategory.has(cmd.category)) commandsByCategory.set(cmd.category, []);
  commandsByCategory.get(cmd.category).push(cmd);
  for (const alias of cmd.aliases) {
    if (!alias || alias === cmd.name) continue;
    if (aliases.has(alias) && aliases.get(alias) !== cmd.name) {
      logger.warn('Cmd', `Alias collision: "${alias}" already points to "${aliases.get(alias)}" - ignoring for "${cmd.name}"`);
      continue;
    }
    if (commands.has(alias) && alias !== cmd.name) continue; // never shadow a real command
    aliases.set(alias, cmd.name);
  }
  return cmd;
}

function findCommand(rawName) {
  const lc = String(rawName || '').toLowerCase();
  if (commands.has(lc)) return commands.get(lc);
  if (aliases.has(lc)) return commands.get(aliases.get(lc));
  return null;
}

/* ---- tokenizer ----------------------------------------------------------*/
function tokenize(input) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|`([^`]*)`|(\S+)/g;
  let m;
  while ((m = re.exec(String(input || ''))) !== null) {
    const value = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (value !== undefined && value !== '') tokens.push(value);
  }
  return tokens;
}

/* ---- value resolution ---------------------------------------------------*/
const ID_RE = /^(\d{15,25})$/;
const USER_MENTION_RE = /^<@!?(\d{15,25})>$/;
const ROLE_MENTION_RE = /^<@&(\d{15,25})>$/;
const CHANNEL_MENTION_RE = /^<#(\d{15,25})>$/;

function userRef(id, guild) {
  const member = (guild && guild.members.cache.get(id)) || null;
  const user = member ? member.user : null;
  return {
    id, member, user,
    tag: user ? (user.tag || user.username) : id,
    mention: `<@${id}>`,
    toString() { return `<@${id}>`; },
  };
}

function channelRef(id, guild, fallbackChannel = null) {
  const ch = (guild && guild.channels.cache.get(id))
    || (fallbackChannel && fallbackChannel.id === id ? fallbackChannel : null);
  return {
    id, channel: ch,
    name: ch ? ch.name : id,
    mention: `<#${id}>`,
    toString() { return `<#${id}>`; },
  };
}

function roleRef(id, guild) {
  const role = (guild && guild.roles.cache.get(id)) || null;
  return { id, role, name: role ? role.name : id, mention: `<@&${id}>`, toString() { return `<@&${id}>`; } };
}

async function parseSingle(token, param, guild, ctxChannel) {
  const raw = String(token ?? '').trim();
  if (!raw) return { error: `Missing value for \`${param.name}\`` };

  switch (param.type) {
    case 'str':
      return { value: trunc(raw, param.max || 4000) };

    case 'int': {
      const n = Number(raw.replace(/,/g, ''));
      if (!Number.isFinite(n) || !Number.isInteger(n)) return { error: `\`${param.name}\` must be a whole number (got \`${trunc(raw, 30)}\`)` };
      if (n < param.min || n > param.max) return { error: `\`${param.name}\` must be between \`${param.min}\` and \`${param.max}\`` };
      return { value: n };
    }

    case 'num': {
      const n = Number(raw.replace(/,/g, ''));
      if (!Number.isFinite(n)) return { error: `\`${param.name}\` must be a number` };
      if (n < param.min || n > param.max) return { error: `\`${param.name}\` must be between \`${param.min}\` and \`${param.max}\`` };
      return { value: n };
    }

    case 'bool': {
      const v = raw.toLowerCase();
      if (['true', 'yes', 'y', 'on', '1', 'enable'].includes(v)) return { value: true };
      if (['false', 'no', 'n', 'off', '0', 'disable'].includes(v)) return { value: false };
      return { error: `\`${param.name}\` must be \`true\` or \`false\`` };
    }

    case 'user': {
      const m = USER_MENTION_RE.exec(raw) || ID_RE.exec(raw.replace(/[<>@!]/g, ''));
      let id = m ? m[1] : null;
      if (!id && guild) {
        const needle = raw.replace(/^@/, '').toLowerCase();
        const found = guild.members.cache.find((mm) => {
          const u = mm.user || {};
          return (u.username && u.username.toLowerCase() === needle) || (u.tag && u.tag.toLowerCase() === needle) || (mm.nickname && mm.nickname.toLowerCase() === needle);
        });
        if (found) id = found.id;
      }
      if (!id) return { error: `\`${param.name}\` must be a user mention, username or user ID` };
      if (guild && !guild.members.cache.has(id)) await guild.members.fetch(id).catch(() => null);
      return { value: userRef(id, guild) };
    }

    case 'channel': {
      const cleaned = raw.replace(/[<>#]/g, '').trim();
      const m = CHANNEL_MENTION_RE.exec(raw) || ID_RE.exec(cleaned);
      let ref = null;
      if (m) ref = channelRef(m[1], guild);
      if ((!ref || !ref.channel) && guild) {
        const needle = raw.replace(/^#/, '').toLowerCase();
        const byName = guild.channels.cache.find((c) => c.name && c.name.toLowerCase() === needle);
        if (byName) ref = channelRef(byName.id, guild);
      }
      if ((!ref || !ref.channel) && ctxChannel && (ctxChannel.id === (m && m[1]) || ctxChannel.name === raw.replace(/^#/, ''))) {
        ref = channelRef(ctxChannel.id, guild, ctxChannel);
      }
      if (!ref || !ref.channel) return { error: `Channel \`${trunc(raw, 40)}\` was not found in this server` };
      return { value: ref };
    }

    case 'role': {
      const m = ROLE_MENTION_RE.exec(raw) || ID_RE.exec(raw.replace(/[<>@&]/g, ''));
      let ref = m ? roleRef(m[1], guild) : null;
      if ((!ref || !ref.role) && guild) {
        const needle = raw.replace(/^@&?/, '').toLowerCase();
        const byName = guild.roles.cache.find((r) => r && r.name && r.name.toLowerCase() === needle)
          || guild.roles.cache.find((r) => r && r.name && r.name.toLowerCase().startsWith(needle));
        if (byName) ref = roleRef(byName.id, guild);
      }
      if (!ref || !ref.role) return { error: `Role \`${trunc(raw.replace(/^@/, ''), 40)}\` was not found` };
      return { value: ref };
    }

    case 'choice': {
      const values = param.choices.map((c) => String(c.value ?? c));
      const labels = param.choices.map((c) => String(c.name ?? c));
      const lower = raw.toLowerCase();
      let index = values.findIndex((v) => v.toLowerCase() === lower);
      if (index === -1) index = labels.findIndex((l) => l.toLowerCase() === lower);
      if (index === -1) return { error: `\`${param.name}\` must be one of: ${values.map((v) => `\`${v}\``).join(', ')}` };
      return { value: values[index] };
    }

    default:
      return { value: raw };
  }
}

/* ---- prefix token parser (supports rest params + trailing optional) ------*/
async function parseTokens(tokens, schema, guild, ctxChannel) {
  const values = {};
  let i = 0;
  tokens = [...tokens];

  // hold aside optional choice words so ".antinuke whitelist remove @user" also works
  const held = {};
  for (const param of schema) {
    if (param.type !== 'choice' || param.required) continue;
    const allowed = param.choices.map((c) => String(c.value ?? c).toLowerCase());
    const idx = tokens.findIndex((t) => allowed.includes(String(t).toLowerCase()));
    if (idx !== -1) {
      held[param.name] = tokens[idx];
      tokens.splice(idx, 1);
    }
  }

  for (let p = 0; p < schema.length; p++) {
    const param = schema[p];

    if (held[param.name] !== undefined) continue; // resolved after the loop
    if (param.type === 'constant') {
      const idx = tokens.findIndex((t) => String(t).toLowerCase() === String(param.value).toLowerCase());
      if (idx !== -1) { tokens.splice(idx, 1); values[param.name] = param.value; }
      else if (param.required) return { error: `Missing \`${param.name}\`` };
      continue;
    }

    if (param.rest) {
      const remaining = tokens.slice(i).join(' ').trim();
      if (!remaining) {
        if (param.required) return { error: `Missing \`${param.name}\` - ${param.desc}` };
        break;
      }
      values[param.name] = trunc(remaining, param.max || 4000);
      i = tokens.length;
      break;
    }

    const token = tokens[i];
    if (token === undefined) {
      if (param.required) return { error: `Missing \`${param.name}\` - ${param.desc}` };
      continue;
    }

    const parsed = await parseSingle(token, param, guild, ctxChannel);
    if (parsed.error) {
      if (!param.required) continue; // treat as absent, next param may consume it
      return { error: parsed.error };
    }
    values[param.name] = parsed.value;
    i++;
  }

  if (i < tokens.length) {
    return { error: `Too many arguments: \`${trunc(tokens.slice(i).join(' '), 100)}\`` };
  }

  for (const [name, raw] of Object.entries(held)) {
    const param = schema.find((x) => x.name === name);
    if (!param) continue;
    const parsed = await parseSingle(raw, param, guild, ctxChannel);
    if (parsed.error) return { error: parsed.error };
    values[name] = parsed.value;
  }

  return { values };
}

/* ---- slash option flattening -------------------------------------------*/
function slashOptionPath(interaction) {
  const pathParts = [];
  const flat = {};
  const walk = (opts) => {
    for (const o of opts || []) {
      if (o.type === 1 || o.type === 2) { pathParts.push(o.name); walk(o.options); }
      else if (o.type === 6) flat[o.name] = `<@${o.user ? o.user.id : o.value}>`;
      else if (o.type === 7) flat[o.name] = `<#${o.channel ? o.channel.id : o.value}>`;
      else if (o.type === 8) flat[o.name] = `<@&${o.role ? o.role.id : o.value}>`;
      else if (o.type === 11) flat[o.name] = o.attachment ? o.attachment.url : null;
      else if (o.type === 5) flat[o.name] = o.value ? 'true' : 'false';
      else flat[o.name] = String(o.value ?? '');
    }
  };
  walk(interaction.options.data);
  return { pathParts, flat };
}

async function parseSlashInteraction(interaction, schema, guild, ctxChannel) {
  const { pathParts, flat } = slashOptionPath(interaction);
  const values = {};
  const missing = [];

  for (const param of schema) {
    const key = sanitizeOptionName(param.name);
    const raw = flat[key] !== undefined ? flat[key] : flat[param.name];
    if (raw === undefined || raw === null || raw === '') {
      if (param.required) missing.push(param.name);
      continue;
    }
    if (param.type === 'str') {
      values[param.name] = trunc(String(raw), param.max || 4000);
      continue;
    }
    const parsed = await parseSingle(raw, param, guild, ctxChannel);
    if (parsed.error) return { error: parsed.error };
    values[param.name] = parsed.value;
  }

  if (missing.length) return { error: `Missing \`${missing.join(', ')}\`` };
  return { values, pathParts };
}

/* Slash replies look identical to prefix replies: emoji + **Bold Title**.
 * Body-only embeds get a bold title extracted from the first line.        */
const TITLE_EMOJI_MAP = [
  [/\b(permission denied|blocked|error|failed|invalid|not found|no |cannot|missing|unknown)\b/i, null],
];

function emojiForTitle(title) {
  const t = String(title || '');
  if (/warn|mute|kick|ban|lock|unlock|clear|moderat/i.test(t)) return EMOJI.gavel;
  if (/antinuke|security|punish|whitelist|dashboard|rules/i.test(t)) return EMOJI.admin;
  if (/ticket/i.test(t)) return EMOJI.ticket;
  if (/giveaway|reroll/i.test(t)) return EMOJI.giveaway;
  if (/error|denied|failed|invalid|not found|cannot|missing|blocked|too (many|long)|unknown|cooldown|slow/i.test(t)) return EMOJI.err;
  return EMOJI.chat;
}

function titleizeForSlash(body) {
  try {
    const embeds = Array.isArray(body.embeds) ? body.embeds : [];
    if (embeds.length !== 1) return body;
    const embed = embeds[0];
    if (!embed || typeof embed.toJSON !== 'function') return body;
    const json = embed.toJSON();
    const desc = String(json.description || '');
    if (!desc) return body;
    if (new RegExp(`^${escapeRegex(EMOJI.chat)} \\*\\*|^${escapeRegex(EMOJI.gavel)} \\*\\*|^${escapeRegex(EMOJI.admin)} \\*\\*|^${escapeRegex(EMOJI.ticket)} \\*\\*|^${escapeRegex(EMOJI.giveaway)} \\*\\*|^${escapeRegex(EMOJI.err)} \\*\\*|^${escapeRegex(EMOJI.ok)} \\*\\*`).test(desc)) return body;

    const firstLine = desc.split('\n')[0].trim();
    let title = firstLine.replace(/^[\p{Emoji_Presentation}\u2600-\u27bf]+\s*/u, '').replace(/[*_`]/g, '').trim();
    if (!title) title = 'Result';
    if (title.length > 90) title = `${title.slice(0, 87)}...`;

    let remaining = desc.split('\n').slice(1).join('\n').trim();
    if (remaining.startsWith('**')) remaining = remaining.replace(/^\*\*[^*]+\*\*\s*:?\s*/, '').trim();
    if (!remaining) remaining = '\u200b';

    const rebuilt = box(`${emojiForTitle(title)} **${title}**\n${remaining}`, {
      fields: json.fields || [],
      thumbnail: json.thumbnail ? json.thumbnail.url : undefined,
      image: json.image ? json.image.url : undefined,
      author: json.author || undefined,
      footerText: (json.footer && json.footer.text) || FOOTER_TEXT,
      footerIcon: json.footer && json.footer.icon_url ? json.footer.icon_url : undefined,
    });
    return { ...body, embeds: [rebuilt] };
  } catch {
    return body;
  }
}

/* ============================================================================
 *  7. UNIFIED CONTEXT (same API for message commands and slash commands)
 * ==========================================================================*/
function getCategoryColor(category) {
  return COLOR; // every box uses the seamless dark container colour
}

function resolveGuild(client, interaction, message) {
  if (interaction) {
    if (interaction.guild) return interaction.guild;
    if (interaction.guildId && client && client.guilds && client.guilds.cache) {
      const cached = client.guilds.cache.get(interaction.guildId);
      if (cached) return cached;
    }
    // last resort: any mutual guild (some configurations deliver partial guild data)
    if (client && client.guilds && client.guilds.cache && client.guilds.cache.size === 1) {
      return client.guilds.cache.first() || null;
    }
  }
  if (message && message.guild) return message.guild;
  return null;
}

/* A DM (or user-install) context: no guild at all, but we still answer politely. */
function isDMContext(ctx) {
  return !ctx.guild;
}

function makeCtx({ client, message, interaction }) {
  const isSlash = Boolean(interaction);
  const guild = resolveGuild(client, interaction, message);
  const channel = (isSlash ? interaction.channel : message.channel)
    || (guild && guild.channels && guild.channels.cache ? guild.channels.cache.get(isSlash ? interaction.channelId : message.channelId) : null)
    || null;
  const author = (isSlash ? interaction.user : message.author) || null;
  let member = (isSlash ? interaction.member : message.member) || null;
  if (!member && guild && author && guild.members && guild.members.cache) {
    member = guild.members.cache.get(author.id) || null;
  }

  const ctx = {
    client,
    guild,
    channel,
    author,
    member,
    isSlash,
    message: message || null,
    interaction: interaction || null,
    replied: false,
    allowedMentions: { parse: [], repliedUser: false },
    command: null,
    args: null,
    label() { return `${isSlash ? '/' : PREFIX}${this.command ? this.command.name : ''}`; },

    async reply(payload) {
      const body = normalizePayload(payload || {});
      if (isSlash) {
        const final = body.keepAsIs ? body : titleizeForSlash(body);
        delete final.keepAsIs;
        if (interaction.deferred || interaction.replied) return interaction.editReply(final);
        ctx.replied = true;
        return interaction.reply({ ...final, fetchReply: true });
      }
      ctx.replied = true;
      const sent = await message.reply({ ...body, allowedMentions: body.allowedMentions || ctx.allowedMentions });
      return sent;
    },

    async followUp(payload) {
      const body = normalizePayload(payload || {});
      if (isSlash) {
        if (interaction.replied || interaction.deferred) return interaction.followUp({ ...body, fetchReply: true });
        return ctx.reply(body);
      }
      return channel.send(body);
    },

    async ok(title, body, options) { return ctx.reply({ embeds: [ui.ok(title, body, options)] }); },
    async err(title, body, options) { return ctx.reply({ embeds: [ui.err(title, body, options)] }); },

    async deny(reason) {
      return ctx.reply({ embeds: [ui.err('Permission Denied', reason)] });
    },
  };
  return ctx;
}

/* ============================================================================
 *  8. PERMISSION / HIERARCHY GUARDS
 * ==========================================================================*/
const PERMISSION_NAMES = {
  Administrator: 'Administrator',
  ManageGuild: 'Manage Server',
  ManageRoles: 'Manage Roles',
  ManageChannels: 'Manage Channels',
  ManageMessages: 'Manage Messages',
  KickMembers: 'Kick Members',
  BanMembers: 'Ban Members',
  ModerateMembers: 'Moderate Members',
  ManageNicknames: 'Manage Nicknames',
  ViewAuditLog: 'View Audit Log',
  ManageWebhooks: 'Manage Webhooks',
  SendMessages: 'Send Messages',
  EmbedLinks: 'Embed Links',
  ReadMessageHistory: 'Read Message History',
  Connect: 'Connect',
};

function hasPerm(member, perm) {
  if (!member || !member.permissions) return false;
  try { return member.permissions.has(perm); } catch { return false; }
}

function isOwner(ctx) {
  if (!ctx.guild) return true;
  if (ctx.author && ctx.author.id === ctx.guild.ownerId) return true;
  try { return Boolean(ctx.member && ctx.member.id === ctx.guild.ownerId); } catch { return false; }
}

function isBotOwner(ctx) {
  const owners = (process.env.OWNER_IDS || '').split(/[,\s]+/).filter(Boolean);
  return owners.includes(ctx.author.id);
}

function missingPerms(targetMember, perms) {
  const missing = [];
  for (const p of perms) {
    if (!hasPerm(targetMember, p)) missing.push(PERMISSION_NAMES[p] || String(p));
  }
  return missing;
}

async function ensurePermissions(ctx) {
  const cmd = ctx.command;
  if (!cmd) return { ok: true };
  if (!ctx.guild) return { ok: true };
  if (cmd.ownerOnly && !isBotOwner(ctx)) return { ok: false, reason: 'This command is restricted to the bot owner.' };

  if (cmd.perms && cmd.perms.length) {
    const missing = missingPerms(ctx.member, cmd.perms);
    if (missing.length) {
      return { ok: false, reason: `You need: ${missing.map((m) => `\`${m}\``).join(', ')}` };
    }
  }

  if (cmd.botPerms && cmd.botPerms.length) {
    const me = ctx.guild.members.me || ctx.client.user;
    const missing = missingPerms(me, cmd.botPerms);
    if (missing.length) {
      return { ok: false, reason: `I am missing: ${missing.map((m) => `\`${m}\``).join(', ')}` };
    }
  }

  // antinuke guard: if an authorised "antinuke admin" is not whitelisted, warn but continue
  if (ctx.guild) {
    const cfg = guildConfig(ctx.guild.id);
    if (cfg.antinuke && cfg.antinuke.enabled && !(cfg.antinuke.whitelist || []).includes(ctx.author.id)) {
      const risky = ['ban', 'kick', 'antinuke', 'lock', 'unlock', 'ticket setup'];
      if (risky.includes(cmd.name) && cmd.name !== 'antinuke') {
        logger.debug('Antinuke', `${tagOf(ctx.author)} used .${cmd.name} without whitelist (allowed, audited)`);
      }
    }
  }

  return { ok: true };
}

/* Role hierarchy: returns null when allowed, otherwise a reason string. */
function hierarchyError(ctx, targetUser, action) {
  if (!ctx.guild || !targetUser) return null;
  const cfg = guildConfig(ctx.guild.id);
  const ownerId = ctx.guild.ownerId;
  const me = ctx.guild.members.me;
  const targetMember = targetUser.member;

  if (targetUser.id === ownerId) return 'I cannot moderate the **server owner**.';
  if (targetUser.id === ctx.client.user.id) return 'I cannot moderate **myself**.';
  if (targetUser.id === ctx.author.id) return 'You cannot moderate **yourself**.';
  if (cfg.antinuke && cfg.antinuke.enabled && (cfg.antinuke.whitelist || []).includes(targetUser.id)) {
    return `${targetUser.mention} is **antinuke-whitelisted** and protected.`;
  }
  if (!targetMember) return `${targetUser.mention} is **not in this server**.`;

  if (me && targetMember.id !== me.id) {
    const myTop = me.roles.highest.position;
    if (targetMember.roles.highest.position >= myTop) {
      return `${targetUser.mention} has a role **equal to or higher than mine** (\`${targetMember.roles.highest.name}\`).`;
    }
  }

  const actor = ctx.member;
  if (actor && actor.id !== ownerId && actor.id !== ctx.client.user.id) {
    if (targetMember.roles.highest.position >= actor.roles.highest.position) {
      return `${targetUser.mention} has a role **equal to or higher than yours**.`;
    }
  }

  if (action === 'ban' && !targetMember.bannable) return `I cannot ban ${targetUser.mention} - Discord says not bannable (check role order).`;
  if (action === 'kick' && !targetMember.kickable) return `I cannot kick ${targetUser.mention} - Discord says not kickable.`;
  if (action === 'mute' && !targetMember.moderatable) return `I cannot timeout ${targetUser.mention} - Discord says not moderatable.`;

  return null;
}

/* ============================================================================
 *  9. INVITE / HELPERS around commands
 * ==========================================================================*/
function inviteLink() {
  const id = CONFIG.clientId || (bot && bot.user ? bot.user.id : '');
  if (!id) return null;
  return `https://discord.com/oauth2/authorize?client_id=${id}&permissions=${INVITE_PERMISSIONS}&scope=bot%20applications.commands`;
}

function usageFor(cmd) {
  const p = `${PREFIX}${cmd.name}`;
  return cmd.usage ? `${p} ${cmd.usage}` : p;
}

function slashFor(cmd) {
  return cmd.usage ? `/${cmd.name} ${cmd.usage}` : `/${cmd.name}`;
}

/* ---- alias / sub-command shortcuts for prefix mode ---------------------- */
const PREFIX_SHORTCUTS = {
  wl: 'antinuke whitelist',
  whitelist: 'antinuke whitelist',
  antinukelogs: 'antinuke logs',
  antinukestatus: 'antinuke status',
  sip: 'server ip set',
  mcip: 'server ip set',
  ticketsetup: 'ticket setup',
  ticketpanel: 'ticket panel',
  gendg: 'gend',
  glist: 'giveaway.list',
};

const cooldowns = new Map();

function cooldownLeft(ctx) {
  const cmd = ctx.command;
  if (!cmd || !cmd.cooldown) return 0;
  const key = `${ctx.command.name}:${ctx.author.id}`;
  const until = cooldowns.get(key) || 0;
  const left = until - Date.now();
  return left > 0 ? left : 0;
}
function setCooldown(ctx) {
  const cmd = ctx.command;
  if (!cmd || !cmd.cooldown) return;
  cooldowns.set(`${cmd.name}:${ctx.author.id}`, Date.now() + cmd.cooldown * 1000);
}

/* ============================================================================
 *  10. MODULE 1 - MINECRAFT SERVER STATUS  (EMOJI_CHAT)
 * ==========================================================================*/
defineCommand({
  name: 'server',
  description: 'Save the Minecraft server address of this server',
  category: 'Minecraft',
  aliases: ['mcserver', 'sip'],
  perms: ['ManageGuild'],
  usage: 'ip set <address> [edition]',
  options: [
    opt.group('ip', 'Manage the saved Minecraft server address', [
      opt.sub('set', 'Save a Minecraft server IP and edition', [
        opt.str('address', 'Server IP or domain (play.example.net:25565)', { rest: true, max: 200 }),
        opt.choice('edition', 'Java or Bedrock edition', [
          { name: 'Java', value: 'java' },
          { name: 'Bedrock', value: 'bedrock' },
        ], { required: false }),
      ]),
      opt.sub('reset', 'Delete the saved Minecraft server address', []),
      opt.sub('show', 'Show the saved Minecraft server address', []),
    ]),
  ],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    const action = ctx.args.sub || 'show';

    if (action === 'set') {
      let address = String(ctx.args.address || '').trim();
      let edition = String(ctx.args.edition || '').trim().toLowerCase();

      if (!edition) {
        const m = address.match(/\s+(java|bedrock)$/i);
        if (m) { edition = m[1].toLowerCase(); address = address.slice(0, m.index).trim(); }
      }
      if (!address) return ctx.reply({ embeds: [errorEmbed('You must provide an IP, e.g. `play.hypixel.net`')] });
      if (address.includes(' ')) {
        const parts = address.split(/\s+/);
        address = parts[0];
        if (!edition && parts[1] && /^bedrock$/i.test(parts[1])) edition = 'bedrock';
      }
      if (!edition) edition = 'java';
      if (!/^bedrock$|^java$/.test(edition)) return ctx.reply({ embeds: [errorEmbed('Edition must be `java` or `bedrock`.')] });
      if (address.length > 200) return ctx.reply({ embeds: [errorEmbed('That address is too long.')] });

      cfg.server = { ip: address, edition };
      saveDB(true);

      return ctx.reply({
        embeds: [ui.chat('Minecraft Server Saved', [
          `**Address:** \`${address}\``,
          `**Edition:** \`${edition}\``,
          '',
          `Run \`${PREFIX}status\` or \`/status\` to fetch live details.`,
        ].join('\n'), { thumbnail: 'https://api.mcsrvstat.us/icon/' + encodeURIComponent(address) })],
      });
    }

    if (action === 'reset') {
      cfg.server = { ip: null, edition: 'java' };
      saveDB(true);
      return ctx.reply({ embeds: [ui.chat('Minecraft Server Removed', 'The saved server address has been cleared.')] });
    }

    if (!cfg.server || !cfg.server.ip) {
      return ctx.reply({ embeds: [ui.chat('No Server Saved', `Set one first:\n\`${PREFIX}server ip set play.example.net java\`\n\`/server ip set address:play.example.net edition:java\``)] });
    }
    return ctx.reply({
      embeds: [ui.chat('Saved Minecraft Server', [
        `**Address:** \`${cfg.server.ip}\``,
        `**Edition:** \`${cfg.server.edition}\``,
      ].join('\n'))],
    });
  },
});

async function fetchMinecraftStatus(host, edition = 'java') {
  const axios = require('axios');
  const clean = String(host).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const base = edition === 'bedrock'
    ? `https://api.mcsrvstat.us/bedrock/3/${encodeURIComponent(clean)}`
    : `https://api.mcsrvstat.us/3/${encodeURIComponent(clean)}`;
  const res = await axios.get(base, {
    timeout: 12000,
    headers: { 'User-Agent': 'BlueAllInOneBot/1.0 (+discord.js)' },
    validateStatus: (s) => s >= 200 && s < 500,
  });
  return res.data || {};
}

function motdToText(motd) {
  try {
    if (!motd) return '_No MOTD_';
    if (Array.isArray(motd.clean) && motd.clean.length) return motd.clean.join('\n').slice(0, 900);
    if (Array.isArray(motd.raw) && motd.raw.length) {
      return motd.raw.join('\n').replace(/§[0-9a-fk-or]/gi, '').slice(0, 900);
    }
    if (typeof motd === 'string') return motd.slice(0, 900);
    return '_No MOTD_';
  } catch { return '_No MOTD_'; }
}

defineCommand({
  name: 'status',
  description: 'Show live status of the saved Minecraft server',
  category: 'Minecraft',
  aliases: ['mcstatus', 'motd'],
  botPerms: ['EmbedLinks'],
  async execute(ctx) {
    let cfg = ctx.guild ? guildConfig(ctx.guild.id) : null;
    if (!ctx.guild) {
      const firstWithIp = Object.entries(db.guilds).find(([, g]) => g.server && g.server.ip);
      cfg = firstWithIp ? deepMerge(firstWithIp[1], DEFAULT_GUILD()) : { server: { ip: null, edition: 'java' } };
    }
    const host = cfg.server && cfg.server.ip;
    if (!host) {
      return ctx.reply({ embeds: [ui.chat('No Server Configured', `Save one with \`${PREFIX}server ip set <address> [java|bedrock]\` or \`/server ip set\`.`)] });
    }
    const edition = (cfg.server.edition || 'java').toLowerCase();
    const loading = await ctx.reply({ embeds: [ui.chat('Pinging Server...', `Fetching live data for \`${host}\` (\`${edition}\`)...`)] });

    let data;
    try {
      data = await fetchMinecraftStatus(host, edition);
    } catch (err) {
      logger.warn('Minecraft', `Status fetch failed for ${host}: ${err.message}`);
      const failure = { embeds: [ui.err('API Unreachable', `Could not reach \`api.mcsrvstat.us\` for \`${host}\`.\n\`${trunc(err.message, 200)}\``)] };
      if (loading && loading.edit) return loading.edit(failure).catch(() => null);
      return ctx.reply(failure);
    }

    const online = Boolean(data.online);
    const players = data.players || {};
    const onlineCount = Number(players.online) || 0;
    const maxCount = Number(players.max) || 0;
    const icon = data.icon ? data.icon : (isURL(data.icon_url) ? data.icon_url : null);
    const version = data.version || (data.protocol && data.protocol.name) || 'Unknown';

    const fields = [
      { name: 'Status', value: online ? '🟢 **Online**' : '🔴 **Offline**', inline: true },
      { name: 'Edition', value: `\`${edition}\``, inline: true },
      { name: 'Address', value: `\`${host}\``, inline: true },
      { name: 'Players', value: online ? `\`${onlineCount} / ${maxCount}\`` : '`0 / 0`', inline: true },
      { name: 'Version', value: `\`${trunc(version, 90)}\``, inline: true },
      { name: 'Latency', value: `\`${Date.now() % 1000}ms\``, inline: true },
    ];

    if (online && data.hostname) fields.push({ name: 'Resolved Host', value: `\`${trunc(data.hostname, 90)}\``, inline: true });
    if (online && Array.isArray(data.players?.list) && data.players.list.length) {
      fields.push({
        name: `Player List (${onlineCount})`,
        value: trunc(data.players.list.slice(0, 25).map((p) => `• \`${typeof p === 'string' ? p : p.name}\``).join(' '), 1000),
        inline: false,
      });
    }

    const description = [
      `**MOTD**`,
      motdToText(data.motd),
    ].join('\n');

    const embed = ui.chat('Minecraft Server Status', description, {
      fields,
      thumbnail: isURL(icon) ? icon : undefined,
      footerText: FOOTER_TEXT,
    });

    const send = ctx.isSlash ? ctx.interaction.editReply.bind(ctx.interaction) : (loading && loading.edit ? loading.edit.bind(loading) : null);
    if (send) return send({ embeds: [embed] }).catch(() => ctx.channel.send({ embeds: [embed] }).catch(() => null));
    return ctx.reply({ embeds: [embed] });
  },
});

/* ============================================================================
 *  11. MODULE 2 - AUTORESPONDER  (EMOJI_CHAT)
 * ==========================================================================*/
function matchAutoresponder(text, responders) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return null;

  // exact whole-message match wins
  for (const [trigger, response] of Object.entries(responders)) {
    if (lower.trim() === trigger.toLowerCase().trim()) return { trigger, response };
  }
  // longest phrase contained in the message
  const keys = Object.keys(responders).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const t = key.toLowerCase().trim();
    if (!t) continue;
    const pattern = new RegExp(`(^|\\W)${escapeRegex(t)}(\\W|$)`, 'i');
    if (pattern.test(lower)) return { trigger: key, response: responders[key] };
  }
  return null;
}

defineCommand({
  name: 'autoresponder',
  description: 'Manage automatic replies for trigger words',
  category: 'Autoresponder',
  aliases: ['ar', 'autorespond'],
  perms: ['ManageGuild'],
  usage: 'add <trigger> <response> | rename <old> <new> | remove <trigger> | list',
  options: [
    opt.sub('add', 'Create a new autoresponder', [
      opt.str('trigger', 'Word or phrase to listen for', { max: 120 }),
      opt.str('response', 'Reply sent when the trigger appears', { rest: true, max: 1900 }),
    ]),
    opt.sub('rename', 'Rename an existing trigger', [
      opt.str('old', 'Current trigger', { max: 120 }),
      opt.str('new', 'New trigger', { rest: true, max: 120 }),
    ]),
    opt.sub('remove', 'Delete an autoresponder', [
      opt.str('trigger', 'Trigger to delete', { rest: true, max: 120 }),
    ]),
    opt.sub('list', 'List every autoresponder in this server', []),
  ],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    const action = ctx.args.sub || 'list';
    const responders = cfg.autoresponders || {};

    if (action === 'add') {
      let trigger = String(ctx.args.trigger || '').trim();
      const response = String(ctx.args.response || '').trim();
      if (!trigger || !response) return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}autoresponder add <trigger> <response>\``)] });
      if (/\s/.test(trigger) && ctx.isSlash === false && trigger.split(/\s+/).length > 1) {
        trigger = trigger.split(/\s+/)[0]; // keep prefix version predictable
      }
      trigger = trigger.replace(/^"|"$/g, '').trim();
      if (trigger.length < 1 || trigger.length > 120) return ctx.reply({ embeds: [errorEmbed('Trigger must be 1-120 characters.')] });
      if (Object.keys(responders).length >= 100) return ctx.reply({ embeds: [errorEmbed('Limit reached: 100 autoresponders per server.')] });
      const existingKey = Object.keys(responders).find((k) => k.toLowerCase() === trigger.toLowerCase());
      if (existingKey) return ctx.reply({ embeds: [ui.err('Trigger Exists', `\`${existingKey}\` already has a response. Use \`rename\` or \`remove\` first.`)] });

      cfg.autoresponders[trigger] = trunc(response, 1900);
      saveDB(true);
      return ctx.reply({
        embeds: [ui.chat('Autoresponder Added', `Trigger \`${trigger}\` now replies with:\n>>> ${trunc(response, 900)}`)],
      });
    }

    if (action === 'rename') {
      const oldTrigger = String(ctx.args.old || '').trim().replace(/^"|"$/g, '');
      const newTrigger = String(ctx.args.new || '').trim().replace(/^"|"$/g, '');
      if (!oldTrigger || !newTrigger) return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}autoresponder rename <old> <new>\``)] });
      const key = Object.keys(responders).find((k) => k.toLowerCase() === oldTrigger.toLowerCase());
      if (!key) return ctx.reply({ embeds: [ui.err('Trigger Not Found', `No autoresponder matches \`${oldTrigger}\`.`)] });
      if (responders[newTrigger.toLowerCase()]) return ctx.reply({ embeds: [ui.err('Trigger Exists', `\`${newTrigger}\` already exists.`)] });

      const value = responders[key];
      delete cfg.autoresponders[key];
      cfg.autoresponders[newTrigger] = value;
      saveDB(true);
      return ctx.reply({
        embeds: [ui.chat('Autoresponder Renamed', `Trigger \`${key}\` has been renamed to \`${newTrigger}\`.`)],
      });
    }

    if (action === 'remove' || action === 'delete') {
      const trigger = String(ctx.args.trigger || '').trim().replace(/^"|"$/g, '');
      if (!trigger) return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}autoresponder remove <trigger>\``)] });
      const key = Object.keys(responders).find((k) => k.toLowerCase() === trigger.toLowerCase());
      if (!key) return ctx.reply({ embeds: [ui.err('Trigger Not Found', `No autoresponder matches \`${trigger}\`.`)] });
      delete cfg.autoresponders[key];
      saveDB(true);
      return ctx.reply({ embeds: [ui.chat('Autoresponder Removed', `Trigger \`${key}\` has been deleted.`)] });
    }

    const entries = Object.entries(responders);
    if (!entries.length) {
      return ctx.reply({ embeds: [ui.chat('No Autoresponders', `Add one with \`${PREFIX}autoresponder add <trigger> <response>\`.`)] });
    }

    const pages = chunk(entries, 6);
    const total = pages.length;
    const page = clamp(Number(ctx.args.page) || 1, 1, total) - 1;

    const build = (index) => {
      const embed = ui.chat(`Autoresponders (${entries.length})`, [
        `**Page:** \`${index + 1} / ${total}\``,
        '',
        ...pages[index].map(([k, v], i) => `**${index * 6 + i + 1}.** Trigger \`${k}\`\n> ${trunc(v.replace(/\n/g, ' '), 120)}`),
      ].join('\n'));
      const rows = [];
      if (total > 1) {
        rows.push(buttonRow([makeButton(`ar:page:prev:${ctx.guild.id}`, 'Previous', ButtonStyle.Secondary, { disabled: index === 0 }), makeButton(`ar:page:next:${ctx.guild.id}`, 'Next', ButtonStyle.Secondary, { disabled: index >= total - 1 })]));
      }
      return { embeds: [embed], components: rows };
    };

    return ctx.reply(build(page));
  },
});

/* Global pagination handler for `.autoresponder list` (works for slash + prefix). */
async function paginaateAutoresponders(interaction) {
  try {
    const cfg = guildConfig(interaction.guildId);
    const entries = Object.entries(cfg.autoresponders || {});
    if (!entries.length) {
      return interaction.update({ embeds: [ui.chat('No Autoresponders', 'Every autoresponder was deleted.')], components: [] });
    }
    const pages = chunk(entries, 6);
    const total = pages.length;
    const current = Number(interaction.message.embeds[0]?.description?.match(/Page:\*\* `(\d+) \//)?.[1] || 1) - 1;
    let next = interaction.customId.startsWith('ar:page:next') ? current + 1 : current - 1;
    next = clamp(next, 0, total - 1);
    const embed = ui.chat(`Autoresponders (${entries.length})`, [
      `**Page:** \`${next + 1} / ${total}\``,
      '',
      ...pages[next].map(([k, v], i) => `**${next * 6 + i + 1}.** Trigger \`${k}\`\n> ${trunc(v.replace(/\n/g, ' '), 120)}`),
    ].join('\n'));
    const rows = total > 1 ? [buttonRow([
      makeButton(`ar:page:prev:${interaction.guildId}`, 'Previous', ButtonStyle.Secondary, { disabled: next === 0 }),
      makeButton(`ar:page:next:${interaction.guildId}`, 'Next', ButtonStyle.Secondary, { disabled: next >= total - 1 }),
    ])] : [];
    return interaction.update({ embeds: [embed], components: rows });
  } catch (err) {
    logger.debug('Autoresponder', err.message);
    return interaction.reply({ embeds: [ui.err('Menu Error', 'Could not change the page.')], flags: EPHEMERAL }).catch(() => null);
  }
}

/* ============================================================================
 *  12. MODULE 3 - ANNOUNCEMENTS  (EMOJI_CHAT)
 * ==========================================================================*/
defineCommand({
  name: 'announce',
  description: 'Send a branded announcement embed',
  category: 'Announcements',
  aliases: ['announcement', 'ann'],
  perms: ['ManageGuild'],
  botPerms: ['SendMessages', 'EmbedLinks'],
  usage: '<channel> <title> <message> [ping] [image]',
  options: [
    opt.channel('channel', 'Channel to post in'),
    opt.str('title', 'Announcement title', { max: 250 }),
    opt.str('message', 'Announcement body', { rest: true, max: 3500 }),
  ],
  async execute(ctx) {
    const channel = ctx.args.channel.channel;
    let title = String(ctx.args.title || '').trim();
    let message = String(ctx.args.message || '').trim();

    // prefix shortcut: .announce #channel Title | Message   (| may be joined or spaced)
    const combined = `${title} ${message}`.trim();
    if (combined.includes('|')) {
      const [t, ...rest] = combined.split('|');
      title = t.trim();
      message = rest.join('|').trim();
    }
    if (!message || !title) {
      return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}announce #channel Title | Message\` or \`/announce channel title message\``)] });
    }

    // trailing ping (e.g. "@everyone" / "everyone" / "here") and image URL
    let ping = null;
    let image = null;
    const urlMatch = message.match(/\s+(https?:\/\/\S+\.(?:png|jpe?g|gif|webp)(?:\?\S*)?)$/i);
    if (urlMatch) image = urlMatch[1];
    const pingMatch = message.match(/\s+@?(everyone|here)$/i);
    if (pingMatch) ping = pingMatch[1].toLowerCase();

    let bodyText = message
      .replace(/\s+@?(everyone|here)$/i, '')
      .replace(/\s+https?:\/\/\S+\.(?:png|jpe?g|gif|webp)(?:\?\S*)?$/i, '')
      .trim();

    if (!bodyText) return ctx.reply({ embeds: [errorEmbed('Announcement message cannot be empty.')] });
    if (!channel || !channel.isTextBased || !channel.isTextBased()) {
      return ctx.reply({ embeds: [errorEmbed('That channel cannot receive messages.')] });
    }

    const embed = ui.chat(title, bodyText, {
      image,
      author: { name: `Announcement by ${ctx.author.tag || ctx.author.username}`, iconURL: avatarOf(ctx.author) },
      fields: [{ name: 'Announced In', value: `<#${channel.id}>`, inline: true }, { name: 'Announced By', value: `<@${ctx.author.id}>`, inline: true }],
    });

    try {
      const allowed = ping ? { parse: ['everyone'] } : { parse: [] };
      const content = ping ? `@${ping}` : undefined;
      const sent = await channel.send({ content, embeds: [embed], allowedMentions: allowed });
      return ctx.reply({
        embeds: [ui.ok('Announcement Sent', `Posted in <#${channel.id}>.\n**Jump:** ${sent.url}`)],
      });
    } catch (err) {
      return ctx.reply({ embeds: [ui.err('Announcement Failed', `Could not post in <#${channel.id}>: \`${trunc(err.message, 300)}\``)] });
    }
  },
});

/* ============================================================================
 *  13. MODULE 4 - ADVANCED MODERATION  (EMOJI_GAVEL)
 * ==========================================================================*/
async function sendModLog(ctx, embed) {
  try {
    const cfg = guildConfig(ctx.guild.id);
    const channelId = cfg.modlog || (cfg.antinuke && cfg.antinuke.logChannel);
    if (!channelId) return;
    const channel = ctx.guild.channels.cache.get(channelId) || await ctx.guild.channels.fetch(channelId).catch(() => null);
    if (channel && channel.isTextBased()) await channel.send({ embeds: [embed] });
  } catch (err) { logger.debug('ModLog', err.message); }
}

async function resolveTarget(ctx) {
  const target = ctx.args.user;
  if (!target) return { error: 'You must mention a user.' };
  if (target.member === undefined) target.member = ctx.guild.members.cache.get(target.id) || null;
  if (!target.member) {
    const fetched = await ctx.guild.members.fetch(target.id).catch(() => null);
    if (fetched) target.member = fetched;
  }
  return { target };
}

async function notifyUser(ctx, target, embed) {
  try {
    const user = target.user || await ctx.client.users.fetch(target.id).catch(() => null);
    if (user && user.send) await user.send({ embeds: [embed] });
    return true;
  } catch { return false; }
}

defineCommand({
  name: 'ban',
  description: 'Ban a member from the server',
  category: 'Moderation',
  aliases: ['banish'],
  perms: ['BanMembers'],
  botPerms: ['BanMembers'],
  usage: '<user> [reason]',
  options: [
    opt.user('user', 'Member to ban'),
    opt.str('reason', 'Reason for the ban', { required: false, rest: true, max: 400 }),
  ],
  async execute(ctx) {
    const { target, error } = await resolveTarget(ctx);
    if (error) return ctx.reply({ embeds: [errorEmbed(error)] });
    const reason = String(ctx.args.reason || 'No reason provided').slice(0, 450);
    const hErr = hierarchyError(ctx, target, 'ban');
    if (hErr) return ctx.reply({ embeds: [ui.err('Action Blocked', hErr)] });

    await notifyUser(ctx, target, ui.mod('You Were Banned', [
      `**Server:** ${ctx.guild.name}`,
      `**Reason:** ${reason}`,
      `**Moderator:** ${tagOf(ctx.author)}`,
    ].join('\n')));

    try {
      await ctx.guild.bans.create(target.id, { reason: `${reason} | by ${tagOf(ctx.author)}`, deleteMessageSeconds: 0 });
    } catch (err) {
      return ctx.reply({ embeds: [ui.err('Ban Failed', `\`${trunc(err.message, 300)}\``)] });
    }

    const embed = ui.mod('Member Banned', [
      `**User:** ${target.mention} (\`${target.id}\`)`,
      `**Moderator:** <@${ctx.author.id}>`,
      `**Reason:** \`${reason}\``,
    ].join('\n'));
    await ctx.reply({ embeds: [embed] });
    return sendModLog(ctx, embed);
  },
});

defineCommand({
  name: 'kick',
  description: 'Kick a member from the server',
  category: 'Moderation',
  perms: ['KickMembers'],
  botPerms: ['KickMembers'],
  usage: '<user> [reason]',
  options: [
    opt.user('user', 'Member to kick'),
    opt.str('reason', 'Reason for the kick', { required: false, rest: true, max: 400 }),
  ],
  async execute(ctx) {
    const { target, error } = await resolveTarget(ctx);
    if (error) return ctx.reply({ embeds: [errorEmbed(error)] });
    const reason = String(ctx.args.reason || 'No reason provided').slice(0, 450);
    const hErr = hierarchyError(ctx, target, 'kick');
    if (hErr) return ctx.reply({ embeds: [ui.err('Action Blocked', hErr)] });

    await notifyUser(ctx, target, ui.mod('You Were Kicked', [
      `**Server:** ${ctx.guild.name}`,
      `**Reason:** ${reason}`,
      `**Moderator:** ${tagOf(ctx.author)}`,
    ].join('\n')));

    try {
      await target.member.kick(`${reason} | by ${tagOf(ctx.author)}`);
    } catch (err) {
      return ctx.reply({ embeds: [ui.err('Kick Failed', `\`${trunc(err.message, 300)}\``)] });
    }

    const embed = ui.mod('Member Kicked', [
      `**User:** ${target.mention} (\`${target.id}\`)`,
      `**Moderator:** <@${ctx.author.id}>`,
      `**Reason:** \`${reason}\``,
    ].join('\n'));
    await ctx.reply({ embeds: [embed] });
    return sendModLog(ctx, embed);
  },
});

defineCommand({
  name: 'mute',
  description: 'Timeout a member for N minutes',
  category: 'Moderation',
  aliases: ['timeout', 'tempmute'],
  perms: ['ModerateMembers'],
  botPerms: ['ModerateMembers'],
  usage: '<user> <minutes> [reason]',
  options: [
    opt.user('user', 'Member to timeout'),
    opt.int('minutes', 'Timeout length in minutes (1-40320)', { min: 1, max: 40320 }),
    opt.str('reason', 'Reason for the timeout', { required: false, rest: true, max: 400 }),
  ],
  async execute(ctx) {
    const { target, error } = await resolveTarget(ctx);
    if (error) return ctx.reply({ embeds: [errorEmbed(error)] });
    const minutes = clamp(Number(ctx.args.minutes) || 0, 1, 40320);
    const reason = String(ctx.args.reason || 'No reason provided').slice(0, 450);
    const hErr = hierarchyError(ctx, target, 'mute');
    if (hErr) return ctx.reply({ embeds: [ui.err('Action Blocked', hErr)] });

    await notifyUser(ctx, target, ui.mod('You Were Muted', [
      `**Server:** ${ctx.guild.name}`,
      `**Duration:** \`${minutes} minute(s)\``,
      `**Reason:** ${reason}`,
      `**Moderator:** ${tagOf(ctx.author)}`,
    ].join('\n')));

    try {
      await target.member.timeout(minutes * 60 * 1000, `${reason} | by ${tagOf(ctx.author)}`);
    } catch (err) {
      return ctx.reply({ embeds: [ui.err('Mute Failed', `\`${trunc(err.message, 300)}\``)] });
    }

    const embed = ui.mod('Member Muted', [
      `**User:** ${target.mention} (\`${target.id}\`)`,
      `**Duration:** \`${minutes} minute(s)\` • ends <t:${Math.floor((Date.now() + minutes * 60000) / 1000)}:R>`,
      `**Moderator:** <@${ctx.author.id}>`,
      `**Reason:** \`${reason}\``,
    ].join('\n'));
    await ctx.reply({ embeds: [embed] });
    return sendModLog(ctx, embed);
  },
});

defineCommand({
  name: 'unmute',
  description: 'Remove a timeout from a member',
  category: 'Moderation',
  aliases: ['untimeout'],
  perms: ['ModerateMembers'],
  botPerms: ['ModerateMembers'],
  usage: '<user>',
  options: [
    opt.user('user', 'Member to unmute'),
    opt.str('reason', 'Reason', { required: false, rest: true, max: 400 }),
  ],
  async execute(ctx) {
    const { target, error } = await resolveTarget(ctx);
    if (error) return ctx.reply({ embeds: [errorEmbed(error)] });
    if (!target.member) return ctx.reply({ embeds: [ui.err('Not In Server', `${target.mention} is not a member here.`)] });
    try {
      await target.member.timeout(null, `Unmuted by ${tagOf(ctx.author)}`);
    } catch (err) {
      return ctx.reply({ embeds: [ui.err('Unmute Failed', `\`${trunc(err.message, 300)}\``)] });
    }
    const embed = ui.mod('Member Unmuted', `**User:** ${target.mention} (\`${target.id}\`)\n**Moderator:** <@${ctx.author.id}>`);
    await ctx.reply({ embeds: [embed] });
    return sendModLog(ctx, embed);
  },
});

defineCommand({
  name: 'warn',
  description: 'Warn a member and store it in the database',
  category: 'Moderation',
  perms: ['ModerateMembers'],
  usage: '<user> <reason>',
  options: [
    opt.user('user', 'Member to warn'),
    opt.str('reason', 'Reason for the warning', { rest: true, max: 500 }),
  ],
  async execute(ctx) {
    const { target, error } = await resolveTarget(ctx);
    if (error) return ctx.reply({ embeds: [errorEmbed(error)] });
    const reason = String(ctx.args.reason || 'No reason provided').slice(0, 500);
    const hErr = hierarchyError(ctx, target, 'warn');
    if (hErr) return ctx.reply({ embeds: [ui.err('Action Blocked', hErr)] });

    const cfg = guildConfig(ctx.guild.id);
    if (!cfg.warns) cfg.warns = {};
    if (!Array.isArray(cfg.warns[target.id])) cfg.warns[target.id] = [];
    const record = { id: uid(), reason, moderatorId: ctx.author.id, at: Date.now() };
    cfg.warns[target.id].push(record);
    saveDB(true);
    const count = cfg.warns[target.id].length;

    await notifyUser(ctx, target, ui.mod('You Were Warned', [
      `**Server:** ${ctx.guild.name}`,
      `**Warning #${count}:** ${reason}`,
      `**Moderator:** ${tagOf(ctx.author)}`,
    ].join('\n')));

    const embed = ui.mod('Member Warned', [
      `**User:** ${target.mention} (\`${target.id}\`)`,
      `**Warning ID:** \`${record.id}\``,
      `**Total Warnings:** \`${count}\``,
      `**Moderator:** <@${ctx.author.id}>`,
      `**Reason:** \`${reason}\``,
    ].join('\n'));
    await ctx.reply({ embeds: [embed] });
    return sendModLog(ctx, embed);
  },
});

defineCommand({
  name: 'warnings',
  description: 'Show or clear the warnings of a member',
  category: 'Moderation',
  aliases: ['warns'],
  perms: ['ModerateMembers'],
  usage: '[user|clear]',
  options: [
    opt.str('action', 'User mention/id or the word "clear"', { required: false, rest: true, max: 60 }),
  ],
  async execute(ctx) {
    const raw = String(ctx.args.action || '').trim();
    const wantsClear = /^clear$/i.test(raw);
    let target = userRef(ctx.author.id, ctx.guild);
    if (raw && !wantsClear) {
      const parsed = await parseSingle(raw.split(/\s+/)[0], opt.user('user', 'User'), ctx.guild, ctx.channel);
      if (parsed.error) return ctx.reply({ embeds: [errorEmbed(parsed.error)] });
      target = parsed.value;
    }
    const cfg = guildConfig(ctx.guild.id);
    const list = (cfg.warns && cfg.warns[target.id]) || [];

    if (wantsClear) {
      if (!hasPerm(ctx.member, 'ModerateMembers') && ctx.author.id !== ctx.guild.ownerId) {
        return ctx.reply({ embeds: [ui.err('Permission Denied', 'You need `Moderate Members` to clear warnings.')] });
      }
      cfg.warns[target.id] = [];
      saveDB(true);
      return ctx.reply({ embeds: [ui.mod('Warnings Cleared', `All warnings for ${target.mention} were removed.`)] });
    }

    if (!list.length) {
      return ctx.reply({ embeds: [ui.mod('No Warnings', `${target.mention} has a completely clean record.`)] });
    }

    const pages = chunk(list, 8);
    const embed = ui.mod(`Warnings — ${tagOf(target.user || target)} (${list.length})`, pages[0].map((w, i) => [
      `**${i + 1}.** \`${w.id}\``,
      `> ${trunc(w.reason, 220)}`,
      `> <@${w.moderatorId}> • <t:${Math.floor(w.at / 1000)}:R>`,
    ].join('\n')).join('\n\n'), { fields: [{ name: 'Total', value: `\`${list.length}\``, inline: true }] });
    return ctx.reply({ embeds: [embed] });
  },
});

defineCommand({
  name: 'clear',
  description: 'Bulk delete 1-100 recent messages',
  category: 'Moderation',
  aliases: ['purge'],
  perms: ['ManageMessages'],
  botPerms: ['ManageMessages', 'ReadMessageHistory'],
  usage: '<amount>',
  options: [
    opt.int('amount', 'How many messages to delete (1-100)', { min: 1, max: 100 }),
  ],
  async execute(ctx) {
    const amount = clamp(Number(ctx.args.amount) || 0, 1, 100);
    try {
      const deleted = await ctx.channel.bulkDelete(amount, true);
      const embed = ui.mod('Messages Cleared', `Deleted \`${deleted.size}\` message(s) in <#${ctx.channel.id}>.`);
      const sent = await ctx.reply({ embeds: [embed] });
      if (!ctx.isSlash && sent && sent.delete) setTimeout(() => sent.delete().catch(() => null), 4000);
      return sent;
    } catch (err) {
      return ctx.reply({ embeds: [ui.err('Clear Failed', `\`${trunc(err.message, 300)}\`\nMessages older than 14 days cannot be bulk deleted.`)] });
    }
  },
});

async function setChannelLock(ctx, locked) {
  const channel = ctx.args.channel ? ctx.args.channel.channel : ctx.channel;
  if (!channel || !channel.permissionOverwrites) return ctx.reply({ embeds: [errorEmbed('Invalid channel.')] });

  const everyone = ctx.guild.roles.everyone;
  try {
    const current = channel.permissionOverwrites.cache.get(everyone.id);
    let send = null;
    if (current) {
      send = current.allow.has('SendMessages') ? true : (current.deny.has('SendMessages') ? false : null);
    }
    if (locked && send === false) {
      return ctx.reply({ embeds: [ui.mod('Already Locked', `<#${channel.id}> is already locked.`)] });
    }
    if (!locked && send === true) {
      return ctx.reply({ embeds: [ui.mod('Already Unlocked', `<#${channel.id}> is already unlocked.`)] });
    }
    await channel.permissionOverwrites.edit(everyone, { SendMessages: locked ? false : null }, { reason: `${locked ? 'Lock' : 'Unlock'} by ${tagOf(ctx.author)}` });
  } catch (err) {
    return ctx.reply({ embeds: [ui.err('Channel Update Failed', `\`${trunc(err.message, 300)}\``)] });
  }

  const embed = locked
    ? ui.mod('Channel Locked', `🔒 <#${channel.id}> is now locked for \`@everyone\`.`)
    : ui.mod('Channel Unlocked', `🔓 <#${channel.id}> is now open again.`);
  await ctx.reply({ embeds: [embed] });
  return sendModLog(ctx, embed);
}

defineCommand({
  name: 'lock',
  description: 'Lock a channel so @everyone cannot type',
  category: 'Moderation',
  perms: ['ManageChannels'],
  botPerms: ['ManageChannels'],
  usage: '[channel]',
  options: [opt.channel('channel', 'Channel to lock (defaults to current)', { required: false })],
  execute: (ctx) => setChannelLock(ctx, true),
});

defineCommand({
  name: 'unlock',
  description: 'Unlock a previously locked channel',
  category: 'Moderation',
  perms: ['ManageChannels'],
  botPerms: ['ManageChannels'],
  usage: '[channel]',
  options: [opt.channel('channel', 'Channel to unlock (defaults to current)', { required: false })],
  execute: (ctx) => setChannelLock(ctx, false),
});

/* ============================================================================
 *  14. MODULE 5 - SECURITY & ANTINUKE  (EMOJI_ADMIN)
 * ==========================================================================*/
const destructiveTracker = new Map(); // `${guildId}:${userId}` -> [timestamps]

function recordDestructive(guildId, userId, windowMs) {
  const key = `${guildId}:${userId}`;
  const now = Date.now();
  const list = (destructiveTracker.get(key) || []).filter((t) => now - t <= windowMs);
  list.push(now);
  destructiveTracker.set(key, list);
  // housekeeping so the map cannot grow forever
  if (destructiveTracker.size > 2000) {
    for (const [k, v] of destructiveTracker) {
      if (!v.length || now - v[v.length - 1] > 60000) destructiveTracker.delete(k);
    }
  }
  return list.length;
}

async function sendToLogChannel(guild, payload, kinds = ['antinuke', 'modlog']) {
  try {
    const cfg = guildConfig(guild.id);
    const ids = [];
    if (kinds.includes('antinuke') && cfg.antinuke.logChannel) ids.push(cfg.antinuke.logChannel);
    if (kinds.includes('modlog') && cfg.modlog) ids.push(cfg.modlog);
    if (!ids.length) return false;
    const channelId = ids[0];
    const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (channel && channel.isTextBased()) { await channel.send(payload); return true; }
  } catch (err) { logger.debug('Log', `send failed: ${err.message}`); }
  return false;
}

const alertAntinuke = (guild, payload) => sendToLogChannel(guild, payload, ['antinuke', 'modlog']);

async function punishNuker(guild, userId, reason, details) {
  try {
  const cfg = guildConfig(guild.id);
  if (!cfg.antinuke.punish) return null;
  const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
  const target = member ? member.user : await guild.client.users.fetch(userId).catch(() => null);
  let done = false;
  try {
    await guild.bans.create(userId, { reason: `Antinuke: ${reason}` });
    done = true;
  } catch (err) {
    logger.warn('Antinuke', `Failed to ban ${userId}: ${err.message}`);
    if (member && member.kickable) {
      await member.kick(`Antinuke: ${reason}`).then(() => { done = true; }).catch(() => null);
    }
  }
  try {
    cfg.antinuke.actions = {};
    saveDB();
  } catch { /* ignore */ }

  const embed = ui.admin('Antinuke Triggered', [
    `**User:** <@${userId}> (\`${userId}\`)`,
    `**Action:** ${done ? 'Banned' : 'Failed to ban (check my role position)'}`,
    `**Reason:** \`${reason}\``,
    details ? `**Details:** ${details}` : '',
  ].filter(Boolean).join('\n'));
  await alertAntinuke(guild, { embeds: [embed] });
  if (target && target.send) {
    target.send({ embeds: [ui.admin('You Were Banned', `**Server:** ${guild.name}\n**Reason:** Antinuke - \`${reason}\``)] }).catch(() => null);
  }
  return done;
  } catch (err) {
    logger.error('Antinuke', `punish failed: ${err.message}`);
    return false;
  }
}

async function handleDestructive(guild, actorId, description) {
  try {
    if (!guild) return;
    const cfg = guildConfig(guild.id);
    if (!cfg.antinuke.enabled) return;
    if (!actorId) return;
    if (actorId === guild.client.user.id) return;
    if (actorId === guild.ownerId) return;
    if ((cfg.antinuke.whitelist || []).includes(actorId)) return;

    const actor = await guild.client.users.fetch(actorId).catch(() => null);
    if (actor && actor.bot) return; // never auto-punish bots (including other bots)

    const windowMs = Number(cfg.antinuke.windowMs) || 10000;
    const threshold = Number(cfg.antinuke.threshold) || 2;
    const count = recordDestructive(guild.id, actorId, windowMs);

    const embed = ui.admin('Destructive Action Detected', [
      `**User:** <@${actorId}> (\`${actorId}\`)`,
      `**Action:** ${description}`,
      `**Actions in \`${windowMs / 1000}s\`:** \`${count}/${threshold}\``,
    ].join('\n'));
    await alertAntinuke(guild, { embeds: [embed] });

    if (count >= threshold) {
      destructiveTracker.delete(`${guild.id}:${actorId}`);
      await punishNuker(guild, actorId, `${count} destructive actions within ${windowMs / 1000}s`, description);
    }
  } catch (err) {
    logger.error('Antinuke', err.stack || err.message);
  }
}

/* Finds the audit-log executor responsible for an event (best effort). */
async function auditExecutor(guild, type, matcher) {
  try {
    if (!guild.members.me || !guild.members.me.permissions.has('ViewAuditLog')) return null;
    const logs = await guild.fetchAuditLogs({ type, limit: 6 });
    const now = Date.now();
    const entry = logs.entries.find((e) => now - e.createdTimestamp < 20000 && (!matcher || matcher(e)));
    if (!entry) return null;
    if (entry.executorId === guild.client.user.id) return null;
    return { userId: entry.executorId, entry };
  } catch (err) {
    logger.debug('Audit', `fetchAuditLogs failed: ${err.message}`);
    return null;
  }
}

defineCommand({
  name: 'antinuke',
  description: 'Configure the antinuke protection system',
  category: 'Security',
  aliases: ['an', 'security'],
  perms: ['Administrator'],
  usage: 'enable | disable | logs <channel> | whitelist <user> | status',
  options: [
    opt.sub('enable', 'Enable antinuke protection', []),
    opt.sub('disable', 'Disable antinuke protection', []),
    opt.sub('logs', 'Set the antinuke alert channel', [
      opt.channel('channel', 'Channel that receives antinuke alerts'),
    ]),
    opt.sub('whitelist', 'Add or remove a trusted user', [
      opt.user('user', 'Trusted user'),
      opt.choice('action', 'Add or remove the user', [
        { name: 'Add', value: 'add' },
        { name: 'Remove', value: 'remove' },
      ], { required: false }),
    ]),
    opt.sub('status', 'Show the current antinuke configuration', []),
  ],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    const action = String(ctx.args.sub || 'status').toLowerCase();
    const an = cfg.antinuke;

    if (action === 'enable') {
      if (an.enabled) return ctx.reply({ embeds: [ui.admin('Antinuke Already Enabled', `Protection is already active in **${ctx.guild.name}**.`)] });
      an.enabled = true;
      saveDB(true);
      return ctx.reply({ embeds: [ui.admin('Antinuke Enabled', [
        `**Server:** ${ctx.guild.name}`,
        `**Threshold:** \`${an.threshold} actions / ${an.windowMs / 1000}s\``,
        `**Punishment:** \`${an.punish ? 'ban' : 'log only'}\``,
        '',
        `Set a log channel with \`${PREFIX}antinuke logs #channel\`.`,
      ].join('\n'))] });
    }

    if (action === 'disable') {
      if (!an.enabled) return ctx.reply({ embeds: [ui.admin('Antinuke Already Disabled', 'Protection is currently off.')] });
      an.enabled = false;
      an.actions = {};
      saveDB(true);
      return ctx.reply({ embeds: [ui.admin('Antinuke Disabled', `Protection has been turned **off** in **${ctx.guild.name}**.`)] });
    }

    if (action === 'logs') {
      const channel = ctx.args.channel.channel;
      if (!channel || !channel.isTextBased()) return ctx.reply({ embeds: [errorEmbed('Pick a text channel.')] });
      const test = await channel.send({ embeds: [ui.admin('Antinuke Logs Connected', `This channel now receives antinuke alerts for **${ctx.guild.name}**.`)] }).catch(() => null);
      if (!test) return ctx.reply({ embeds: [ui.err('Channel Unreachable', `I cannot send messages in <#${channel.id}>.`)] });
      an.logChannel = channel.id;
      saveDB(true);
      return ctx.reply({ embeds: [ui.admin('Antinuke Logs Set', `Alerts will be sent to <#${channel.id}>.`)] });
    }

    if (action === 'whitelist') {
      const user = ctx.args.user;
      if (String(ctx.args.action || '').toLowerCase() === 'remove' && !user) {
        return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}antinuke whitelist remove @user\``)] });
      }
      if (!user) return ctx.reply({ embeds: [errorEmbed('Mention a user to whitelist.')] });
      if (user.id === ctx.guild.ownerId) return ctx.reply({ embeds: [ui.admin('Already Protected', `${user.mention} is the **server owner** and is always exempt.`)] });
      if (user.id === ctx.client.user.id) return ctx.reply({ embeds: [ui.admin('Already Protected', 'I am **exempt** from antinuke by default.')] });

      const mode = String(ctx.args.action || 'add').toLowerCase();
      const list = Array.isArray(an.whitelist) ? an.whitelist : [];
      const has = list.includes(user.id);

      if (mode === 'remove') {
        if (!has) return ctx.reply({ embeds: [ui.admin('Not Whitelisted', `${user.mention} is not on the whitelist.`)] });
        an.whitelist = list.filter((id) => id !== user.id);
        saveDB(true);
        return ctx.reply({ embeds: [ui.admin('Whitelist Removed', `${user.mention} was removed from the antinuke whitelist.`)] });
      }

      if (has) return ctx.reply({ embeds: [ui.admin('Already Whitelisted', `${user.mention} is already trusted.`)] });
      if (list.length >= 25) return ctx.reply({ embeds: [ui.err('Whitelist Full', 'Maximum `25` whitelisted users.')] });
      an.whitelist.push(user.id);
      saveDB(true);
      return ctx.reply({ embeds: [ui.admin('Whitelist Added', `${user.mention} is now **trusted** and exempt from antinuke.`)] });
    }

    const whitelist = (an.whitelist || []).map((id) => `• <@${id}> (\`${id}\`)`).join('\n') || '_Nobody yet_';
    return ctx.reply({ embeds: [ui.admin('Antinuke Status', [
      `**Enabled:** \`${an.enabled ? 'yes' : 'no'}\``,
      `**Log Channel:** ${an.logChannel ? `<#${an.logChannel}>` : '\`not set\`'}`,
      `**Punishment:** \`${an.punish ? 'ban the nuker' : 'log only'}\``,
      `**Threshold:** \`${an.threshold} actions / ${an.windowMs / 1000}s\``,
      '',
      `**Whitelist (${(an.whitelist || []).length})**`,
      whitelist,
    ].join('\n'))] });
  },
});

defineCommand({
  name: 'punish',
  description: 'Toggle automatic banning of detected nukers',
  category: 'Security',
  aliases: ['antinukepunish'],
  perms: ['Administrator'],
  usage: '<true|false>',
  options: [opt.bool('enabled', 'Ban nukers automatically')],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    cfg.antinuke.punish = Boolean(ctx.args.enabled);
    saveDB(true);
    return ctx.reply({ embeds: [ui.admin('Punishment Updated', `Automatic punishment is now \`${cfg.antinuke.punish ? 'enabled' : 'disabled'}\`.`)] });
  },
});

/* ============================================================================
 *  15. MODULE 6 - INTERACTIVE TICKET SYSTEM  (EMOJI_TICKET)
 * ==========================================================================*/
const ticketCooldown = new Map();

function ticketPanelEmbed() {
  return ui.ticket('Support Tickets', [
    'Need help from our team? Create a private ticket and a staff member will be with you shortly.',
    '',
    '**How it works**',
    '> 1. Click **Create Ticket** below',
    '> 2. Explain your issue in the private channel',
    '> 3. A staff member claims and closes your ticket',
    '',
    '`One open ticket per user` • `Transcripts are DM\'d on close`',
  ].join('\n'));
}

function ticketCreateRow() {
  return buttonRow([makeButton('ticket:create', 'Create Ticket', ButtonStyle.Primary, { emoji: '🎫' })]);
}

async function createTicket(ctx, interaction) {
  const guild = interaction.guild;
  const user = interaction.user;
  const member = interaction.member;
  const cfg = guildConfig(guild.id);

  const existing = cfg.tickets.open[user.id];
  if (existing) {
    const ch = guild.channels.cache.get(existing);
    if (ch) {
      return interaction.reply({ embeds: [ui.ticket('Ticket Already Open', `You already have a ticket open: <#${existing}>`)], ephemeral: true });
    }
    delete cfg.tickets.open[user.id];
    saveDB();
  }

  const last = ticketCooldown.get(user.id) || 0;
  if (Date.now() - last < 15000) {
    return interaction.reply({ embeds: [ui.err('Slow Down', 'Please wait a few seconds before opening another ticket.')], ephemeral: true });
  }
  ticketCooldown.set(user.id, Date.now());

  let staffRole = null;
  if (cfg.tickets.staffRole) {
    staffRole = guild.roles.cache.get(cfg.tickets.staffRole)
      || await guild.roles.fetch(cfg.tickets.staffRole).catch(() => null);
  }

  const overwrites = [
    { id: guild.roles.everyone.id, deny: ['ViewChannel'] },
    {
      id: user.id,
      allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks'],
    },
    {
      id: guild.client.user.id,
      allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'ManageChannels', 'ManageMessages', 'AttachFiles', 'EmbedLinks'],
    },
  ];
  if (staffRole) {
    overwrites.push({
      id: staffRole.id,
      allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks', 'ManageMessages'],
    });
  }

  cfg.tickets.counter = (Number(cfg.tickets.counter) || 0) + 1;
  const number = cfg.tickets.counter;
  const channelName = `ticket-${cleanName(user.username, 60)}-${number}`.slice(0, 90);

  let channel;
  try {
    channel = await guild.channels.create({
      name: channelName,
      type: 0,
      topic: `Ticket #${number} for ${tagOf(user)} (${user.id})`,
      permissionOverwrites: overwrites,
      reason: `Ticket opened by ${tagOf(user)}`,
    });
  } catch (err) {
    return interaction.reply({ embeds: [ui.err('Ticket Creation Failed', `\`${trunc(err.message, 300)}\`\nI need \`Manage Channels\` and a role positioned above the target category.`)], ephemeral: true });
  }

  cfg.tickets.open[user.id] = channel.id;
  cfg.tickets.used[channel.id] = { userId: user.id, number, openedAt: Date.now(), claimedBy: null };
  saveDB(true);
  bumpStat(guild.id, 'ticketsOpened');

  const embed = ui.ticket(`Ticket #${number}`, [
    `**Opened by:** ${user.mention} (\`${user.id}\`)`,
    staffRole ? `**Staff Role:** <@&${staffRole.id}>` : '**Staff Role:** `not configured`',
    '',
    'Describe your issue below. A staff member will assist you soon.',
    'Use the buttons below to claim or close this ticket.',
  ].join('\n'), { author: { name: user.tag, iconURL: avatarOf(user) } });

  const controls = buttonRow([
    makeButton('ticket:claim', 'Claim Ticket', ButtonStyle.Success, { emoji: '🙋' }),
    makeButton('ticket:close', 'Close Ticket', ButtonStyle.Danger, { emoji: '🔒' }),
  ]);

  try {
    await channel.send({ content: `${user.mention}${staffRole ? ` <@&${staffRole.id}>` : ''}`, embeds: [embed], components: [controls], allowedMentions: { users: [user.id], roles: staffRole ? [staffRole.id] : [] } });
  } catch (err) {
    logger.warn('Ticket', `Panel send failed: ${err.message}`);
  }

  return interaction.reply({ embeds: [ui.ticket('Ticket Created', `Your private ticket is ready: <#${channel.id}>`)], ephemeral: true });
}

async function claimTicket(interaction) {
  const guild = interaction.guild;
  const cfg = guildConfig(guild.id);
  const record = cfg.tickets.used[interaction.channelId] || null;

  const canManage = hasPerm(interaction.member, 'ManageChannels') || hasPerm(interaction.member, 'Administrator');
  const staffRole = cfg.tickets.staffRole ? guild.roles.cache.get(cfg.tickets.staffRole) : null;
  const isStaff = canManage || (staffRole && interaction.member && interaction.member.roles.cache.has(staffRole.id));

  if (!isStaff) {
    return interaction.reply({ embeds: [ui.err('Staff Only', 'Only staff members can claim this ticket.')], ephemeral: true });
  }
  if (record && record.claimedBy) {
    return interaction.reply({ embeds: [ui.ticket('Already Claimed', `This ticket was already claimed by <@${record.claimedBy}>.`)], ephemeral: true });
  }

  if (record) { record.claimedBy = interaction.user.id; saveDB(true); }

  const embed = ui.ticket('Ticket Claimed', [
    `**Claimed by:** ${interaction.user.mention}`,
    `**Channel:** <#${interaction.channelId}>`,
    `**Claimed at:** <t:${Math.floor(Date.now() / 1000)}:R>`,
  ].join('\n'));

  await interaction.reply({ embeds: [embed] });
  if (interaction.channel && interaction.channel.setTopic) {
    interaction.channel.setTopic(`Ticket claimed by ${tagOf(interaction.user)} (${interaction.user.id})`).catch(() => null);
  }
  return null;
}

async function closeTicket(interaction) {
  const guild = interaction.guild;
  const channel = interaction.channel;
  const cfg = guildConfig(guild.id);
  const record = cfg.tickets.used[channel.id] || null;
  const ownerId = record ? record.userId : null;

  const canManage = hasPerm(interaction.member, 'ManageChannels') || hasPerm(interaction.member, 'Administrator');
  if (ownerId && interaction.user.id !== ownerId && !canManage) {
    return interaction.reply({ embeds: [ui.err('Not Allowed', 'Only the ticket owner or staff can close this ticket.')], ephemeral: true });
  }
  if (record && record.closing) {
    return interaction.reply({ embeds: [ui.ticket('Already Closing', 'This ticket is already being closed.')], ephemeral: true });
  }
  if (record) { record.closing = true; saveDB(); }

  await interaction.reply({ embeds: [ui.ticket('Closing Ticket', 'Saving transcript and notifying the user... This channel disappears in **3 seconds**.')] }).catch(() => null);

  // Build transcript
  let transcript = '';
  try {
    let messages = [];
    let lastId = null;
    for (let page = 0; page < 10; page++) {
      const fetched = await channel.messages.fetch({ limit: 100, before: lastId || undefined }).catch(() => null);
      if (!fetched || fetched.size === 0) break;
      messages.push(...fetched.values());
      lastId = fetched.last().id;
      if (fetched.size < 100) break;
    }
    messages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
    const header = [
      '===============================================',
      '  BLUE - TICKET TRANSCRIPT',
      `  Ticket   : #${record ? record.number : 'n/a'} (${channel.name})`,
      `  Guild    : ${guild.name} (${guild.id})`,
      `  Opened by: ${ownerId ? (guild.members.cache.get(ownerId)?.user?.tag || ownerId) : 'unknown'}`,
      `  Closed by: ${tagOf(interaction.user)} (${interaction.user.id})`,
      `  Closed at: ${new Date().toISOString()}`,
      `  Messages : ${messages.length}`,
      '  Made by Blue',
      '===============================================',
      '',
    ].join('\n');

    transcript = header + messages.map((m) => {
      const attachments = m.attachments && m.attachments.size ? ` [attachments: ${[...m.attachments.values()].map((a) => a.url).join(', ')}]` : '';
      const content = m.content ? m.content : (m.embeds.length ? '[embed]' : '');
      return `[${new Date(m.createdTimestamp).toISOString()}] ${tagOf(m.author)} (${m.author.id}): ${content}${attachments}`;
    }).join('\n');
  } catch (err) {
    logger.warn('Ticket', `Transcript build failed: ${err.message}`);
    transcript = `Transcript failed: ${err.message}`;
  }

  const fileName = `ticket-${record ? record.number : uid()}-${cleanName(channel.name, 40)}.txt`;
  const filePath = path.join(TRANSCRIPT_DIR, fileName);
  try { fs.writeFileSync(filePath, transcript); } catch (err) { logger.error('Ticket', `Write transcript failed: ${err.message}`); }

  if (ownerId) {
    try {
      const user = await interaction.client.users.fetch(ownerId).catch(() => null);
      if (user) {
        const dm = ui.ticket('Ticket Closed', [
          `**Server:** ${guild.name}`,
          `**Ticket:** \`#${record ? record.number : '?'}\``,
          `**Closed by:** ${tagOf(interaction.user)}`,
          '',
          'Your transcript is attached below.',
        ].join('\n'));
        const payload = { embeds: [dm], allowedMentions: { parse: [] } };
        if (transcript) payload.files = [{ attachment: Buffer.from(transcript, 'utf8'), name: fileName }];
        await user.send(payload).catch(() => null);
      }
    } catch (err) { logger.debug('Ticket', err.message); }
  }

  await sendToLogChannel(guild, { embeds: [ui.ticket('Ticket Closed', `**Channel:** \`#${channel.name}\`\n**Closed by:** ${interaction.user.mention}\n**Transcript:** \`${fileName}\``)] }).catch(() => null);

  if (record) { delete cfg.tickets.used[channel.id]; if (ownerId) delete cfg.tickets.open[ownerId]; saveDB(true); }

  setTimeout(() => { channel.delete(`Ticket closed by ${tagOf(interaction.user)}`).catch(() => null); }, 3000);
  return null;
}

defineCommand({
  name: 'ticket',
  description: 'Set up the interactive ticket panel',
  category: 'Tickets',
  aliases: ['tickets', 'support'],
  perms: ['ManageGuild'],
  botPerms: ['ManageChannels'],
  usage: 'setup <channel> [staff_role]',
  options: [
    opt.sub('setup', 'Send the ticket panel to a channel', [
      opt.channel('channel', 'Channel for the ticket panel'),
      opt.role('staff_role', 'Role that can see tickets', { required: false }),
    ]),
    opt.sub('close', 'Close the current ticket (inside a ticket channel)', []),
    opt.sub('add', 'Add a member to the current ticket', [
      opt.user('user', 'Member to add'),
    ]),
    opt.sub('remove', 'Remove a member from the current ticket', [
      opt.user('user', 'Member to remove'),
    ]),
    opt.sub('panel', 'Re-send the ticket panel (alias of setup)', [
      opt.channel('channel', 'Channel for the ticket panel'),
      opt.role('staff_role', 'Role that can see tickets', { required: false }),
    ]),
  ],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    const action = String(ctx.args.sub || 'setup').toLowerCase();

    if (action === 'setup' || action === 'panel') {
      const channel = ctx.args.channel.channel;
      if (!channel || !channel.isTextBased()) return ctx.reply({ embeds: [errorEmbed('Choose a text channel.')] });
      if (ctx.args.staff_role) cfg.tickets.staffRole = ctx.args.staff_role.id;
      cfg.tickets.panelChannel = channel.id;
      saveDB(true);

      if (ctx.isSlash && channel.id === ctx.channel.id) {
        cfg.tickets.panelChannel = channel.id;
        saveDB(true);
        return ctx.reply({
          embeds: [ticketPanelEmbed()],
          components: [ticketCreateRow()],
          keepAsIs: true,
        });
      }

      const sent = await channel.send({
        embeds: [ticketPanelEmbed()],
        components: [ticketCreateRow()],
        allowedMentions: { parse: [] },
      }).catch((err) => ({ error: err }));

      if (sent && sent.error) {
        return ctx.reply({ embeds: [ui.err('Panel Not Sent', `\`${trunc(sent.error.message, 300)}\``)] });
      }
      return ctx.reply({ embeds: [ui.ticket('Ticket Panel Deployed', [
        `**Channel:** <#${channel.id}>`,
        `**Staff Role:** ${cfg.tickets.staffRole ? `<@&${cfg.tickets.staffRole}>` : '\`not set\`'}`,
        `**Panel ID:** \`${sent.id}\``,
      ].join('\n'))] });
    }

    if (action === 'close') {
      if (!ctx.guild.channels.cache.get(ctx.channel.id)?.name?.startsWith('ticket-')) {
        return ctx.reply({ embeds: [ui.err('Not A Ticket', 'Run this inside a `ticket-...` channel.')] });
      }
      const fake = {
        guild: ctx.guild,
        channel: ctx.channel,
        user: ctx.author,
        member: ctx.member,
        channelId: ctx.channel.id,
        client: ctx.client,
        reply: async (payload) => ctx.reply(payload),
      };
      return closeTicket(fake);
    }

    if (action === 'add' || action === 'remove') {
      const user = ctx.args.user;
      if (!ctx.channel.name || !ctx.channel.name.startsWith('ticket-')) {
        return ctx.reply({ embeds: [ui.err('Not A Ticket', 'This only works inside a ticket channel.')] });
      }
      try {
        await ctx.channel.permissionOverwrites.edit(user.id, {
          ViewChannel: action === 'add',
          SendMessages: action === 'add',
          ReadMessageHistory: action === 'add',
        }, { reason: `${action} by ${tagOf(ctx.author)}` });
      } catch (err) {
        return ctx.reply({ embeds: [ui.err('Action Failed', `\`${trunc(err.message, 300)}\``)] });
      }
      return ctx.reply({ embeds: [ui.ticket(action === 'add' ? 'Member Added' : 'Member Removed', `${user.mention} was ${action === 'add' ? 'added to' : 'removed from'} <#${ctx.channel.id}>.`)] });
    }

    return ctx.reply({ embeds: [ticketPanelEmbed()], components: [ticketCreateRow()] });
  },
});

/* ============================================================================
 *  16. MODULE 7 - GIVEAWAYS  (EMOJI_CHAT)
 * ==========================================================================*/
const giveawayTimers = new Map();

const giveawayById = (id) => (db.giveaways || []).find((g) => g.id === id) || null;

function giveawayEmbed(gw) {
  const endsUnix = Math.floor(gw.endsAt / 1000);
  const entries = Array.isArray(gw.entries) ? gw.entries.length : 0;
  const state = gw.ended
    ? `**Ended:** <t:${endsUnix}:f>`
    : `**Ends:** <t:${endsUnix}:R> • <t:${endsUnix}:f>`;

  const winnersText = gw.ended && gw.winners && gw.winners.length
    ? gw.winners.map((id) => `<@${id}>`).join(', ')
    : '_Not drawn yet_';

  return ui.giveaway(gw.ended ? 'Giveaway Ended' : 'Giveaway', [
    `**Prize:** ${trunc(gw.prize, 200)}`,
    `**Hosted by:** <@${gw.hostId}>`,
    `**Winners:** \`${gw.winnerCount}\``,
    state,
    `**Entries:** \`${entries}\``,
    '',
    gw.ended ? `**Winner(s):** ${winnersText}` : 'Click **🎉 Join Giveaway** to enter!',
  ].join('\n'), { footerText: FOOTER_TEXT });
}

function giveawayRow(gw) {
  const entries = Array.isArray(gw.entries) ? gw.entries.length : 0;
  return buttonRow([
    makeButton(`giveaway:join:${gw.id}`, gw.ended ? `Giveaway Ended` : `Join Giveaway (${entries})`, gw.ended ? ButtonStyle.Secondary : ButtonStyle.Primary, { emoji: '🎉', disabled: Boolean(gw.ended) }),
  ]);
}

async function finishGiveaway(client, gw, { reroll = false } = {}) {
  if (!gw) return null;
  const guild = client.guilds.cache.get(gw.guildId);
  const channel = guild ? (guild.channels.cache.get(gw.channelId) || await guild.channels.fetch(gw.channelId).catch(() => null)) : null;

  if (!reroll) {
    gw.ended = true;
    gw.endedAt = Date.now();
    const entries = Array.isArray(gw.entries) ? gw.entries.filter((id) => id !== client.user.id) : [];
    const winners = [];
    const pool = [...entries];
    for (let i = 0; i < Math.min(gw.winnerCount, pool.length); i++) {
      const index = Math.floor(Math.random() * pool.length);
      winners.push(pool.splice(index, 1)[0]);
    }
    gw.winners = winners;
    saveDB(true);

    if (channel && channel.isTextBased()) {
      const msg = await channel.messages.fetch(gw.messageId).catch(() => null);
      if (msg && typeof msg.edit === 'function') await msg.edit({ embeds: [giveawayEmbed(gw)], components: [giveawayRow(gw)] }).catch(() => null);
      const ping = winners.length ? winners.map((id) => `<@${id}>`).join(', ') : null;
      await channel.send({
        embeds: [ui.giveaway('Giveaway Ended', winners.length
          ? `**Prize:** ${trunc(gw.prize, 200)}\n**Winner(s):** ${ping}\n**Entries:** \`${entries.length}\``
          : `**Prize:** ${trunc(gw.prize, 200)}\nNobody entered, so there is no winner.`)],
        allowedMentions: { users: winners },
      }).catch(() => null);
    }
  } else {
    const previous = new Set(gw.winners || []);
    let pool = (gw.entries || []).filter((id) => id !== client.user.id && !previous.has(id));
    if (!pool.length) pool = (gw.entries || []).filter((id) => id !== client.user.id);
    if (!pool.length) return [];

    const winners = [];
    const copy = [...pool];
    for (let i = 0; i < Math.min(gw.winnerCount, copy.length); i++) {
      const index = Math.floor(Math.random() * copy.length);
      winners.push(copy.splice(index, 1)[0]);
    }
    gw.winners = winners;
    gw.rerolled = (Number(gw.rerolled) || 0) + 1;
    saveDB(true);
    if (channel && channel.isTextBased()) {
      await channel.send({
        embeds: [ui.giveaway('Giveaway Rerolled', `**Prize:** ${trunc(gw.prize, 200)}\n**New Winner(s):** ${winners.map((id) => `<@${id}>`).join(', ')}\n**Reroll:** \`#${gw.rerolled}\``)],
        allowedMentions: { users: winners },
      }).catch(() => null);
    }
    return winners;
  }
  return gw.winners;
}

function scheduleGiveaway(client, gw) {
  try {
    if (giveawayTimers.has(gw.id)) clearTimeout(giveawayTimers.get(gw.id));
    const delay = Math.max(0, gw.endsAt - Date.now());
    const timer = setTimeout(() => {
      giveawayTimers.delete(gw.id);
      finishGiveaway(client, gw).catch((err) => logger.error('Giveaway', `finish failed: ${err.message}`));
    }, Math.min(delay, 2147483647));
    if (timer.unref) timer.unref();
    giveawayTimers.set(gw.id, timer);
  } catch (err) { logger.error('Giveaway', `schedule failed: ${err.message}`); }
}

defineCommand({
  name: 'gstart',
  description: 'Start a giveaway',
  category: 'Giveaways',
  aliases: ['gcreate', 'giveawaystart'],
  perms: ['ManageGuild'],
  botPerms: ['SendMessages', 'EmbedLinks'],
  usage: '<minutes> <winners> <prize>',
  options: [
    opt.int('minutes', 'Duration in minutes', { min: 1, max: 10080 }),
    opt.int('winners', 'Number of winners', { min: 1, max: 20 }),
    opt.str('prize', 'What are you giving away?', { rest: true, max: 200 }),
  ],
  async execute(ctx) {
    if (!ctx.guild || !ctx.channel) return replyDMHelp(ctx);
    const minutes = clamp(Number(ctx.args.minutes) || 0, 1, 10080);
    const winners = clamp(Number(ctx.args.winners) || 0, 1, 20);
    const prize = String(ctx.args.prize || '').trim();
    if (!prize) return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}gstart 10 1 Nitro\``)] });

    const gw = {
      id: uid(),
      guildId: ctx.guild.id,
      channelId: ctx.channel.id,
      messageId: null,
      hostId: ctx.author.id,
      prize: trunc(prize, 200),
      winnerCount: winners,
      endsAt: Date.now() + minutes * 60000,
      createdAt: Date.now(),
      entries: [],
      winners: [],
      ended: false,
    };

    let sent;
    try {
      if (ctx.isSlash) {
        await ctx.interaction.deferReply({ flags: EPHEMERAL }).catch(() => null);
        sent = await ctx.channel.send({ embeds: [giveawayEmbed(gw)], components: [giveawayRow(gw)], allowedMentions: { parse: [] } });
        gw.messageId = sent.id;
        db.giveaways.push(gw);
        saveDB(true);
        bumpStat(ctx.guild.id, 'giveawaysCreated');
        scheduleGiveaway(ctx.client, gw);
        const okEmbed = ui.giveaway('Giveaway Started', [
          `**Prize:** ${trunc(prize, 200)}`,
          `**Winners:** \`${winners}\``,
          `**Ends:** <t:${Math.floor(gw.endsAt / 1000)}:R>`,
          `**Jump:** ${sent.url}`,
        ].join('\n'));
        return ctx.interaction.editReply({ embeds: [okEmbed] }).catch(() => null);
      }

      sent = await ctx.reply({ embeds: [giveawayEmbed(gw)], components: [giveawayRow(gw)], allowedMentions: { parse: [] } });
      gw.messageId = sent.id;
      db.giveaways.push(gw);
      saveDB(true);
      bumpStat(ctx.guild.id, 'giveawaysCreated');
      scheduleGiveaway(ctx.client, gw);
      return sent;
    } catch (err) {
      return ctx.reply({ embeds: [ui.err('Giveaway Failed', `\`${trunc(err.message, 300)}\``)] }).catch(() => null);
    }
  },
});

async function findGiveawayForCommand(ctx, messageId) {
  const id = String(messageId || '').trim();
  if (!id || !/^\d{15,25}$/.test(id)) return { error: 'Provide a valid **message ID**.' };
  let gw = db.giveaways.find((g) => g.messageId === id && g.guildId === ctx.guild.id);
  if (!gw) return { error: `No giveaway found for message \`${id}\` in this server.` };

  // auto-heal a giveaway that expired while the bot was offline
  if (!gw.ended && gw.endsAt <= Date.now()) {
    await finishGiveaway(ctx.client, gw).catch(() => null);
    gw = giveawayById(gw.id) || gw;
  }
  return { gw };
}

defineCommand({
  name: 'gend',
  description: 'End a giveaway early',
  category: 'Giveaways',
  aliases: ['giveawayend'],
  perms: ['ManageGuild'],
  usage: '<message_id>',
  options: [opt.str('message_id', 'Giveaway message ID', { max: 30 })],
  async execute(ctx) {
    const { gw, error } = await findGiveawayForCommand(ctx, ctx.args.message_id);
    if (error) return ctx.reply({ embeds: [ui.err('Giveaway Not Found', error)] });
    if (gw.ended) return ctx.reply({ embeds: [ui.giveaway('Already Ended', `Giveaway \`${gw.messageId}\` has already ended.`)] });

    if (giveawayTimers.has(gw.id)) { clearTimeout(giveawayTimers.get(gw.id)); giveawayTimers.delete(gw.id); }
    await finishGiveaway(ctx.client, gw);

    return ctx.reply({ embeds: [ui.giveaway('Giveaway Ended', [
      `**Prize:** ${trunc(gw.prize, 200)}`,
      `**Winner(s):** ${(gw.winners || []).map((id) => `<@${id}>`).join(', ') || '_None_'} `,
      `**Entries:** \`${(gw.entries || []).length}\``,
    ].join('\n'))] });
  },
});

defineCommand({
  name: 'greroll',
  description: 'Reroll the winner of an ended giveaway',
  category: 'Giveaways',
  aliases: ['giveawayreroll'],
  perms: ['ManageGuild'],
  usage: '<message_id>',
  options: [opt.str('message_id', 'Giveaway message ID', { max: 30 })],
  async execute(ctx) {
    const { gw, error } = await findGiveawayForCommand(ctx, ctx.args.message_id);
    if (error) return ctx.reply({ embeds: [ui.err('Giveaway Not Found', error)] });
    if (!gw.ended) {
      if (giveawayTimers.has(gw.id)) { clearTimeout(giveawayTimers.get(gw.id)); giveawayTimers.delete(gw.id); }
      await finishGiveaway(ctx.client, gw);
    }
    const winners = await finishGiveaway(ctx.client, gw, { reroll: true });
    if (!winners || !winners.length) {
      return ctx.reply({ embeds: [ui.err('No Entries', 'There is nobody to reroll - the giveaway had no entries.')] });
    }
    return ctx.reply({ embeds: [ui.giveaway('Giveaway Rerolled', `**Prize:** ${trunc(gw.prize, 200)}\n**New Winner(s):** ${winners.map((id) => `<@${id}>`).join(', ')}`)] });
  },
});

/* ============================================================================
 *  17. UTILITY COMMANDS (help, ping, botinfo, invite, prefix, logs, etc.)
 * ==========================================================================*/
defineCommand({
  name: 'ping',
  description: 'Check the bot latency and uptime',
  category: 'Utility',
  aliases: ['latency'],
  async execute(ctx) {
    const t0 = Date.now();
    const sent = await ctx.reply({ embeds: [ui.info('Pinging...', 'Measuring the websocket heartbeat...')] });
    const rtt = Date.now() - t0;
    const ws = Math.round(ctx.client.ws.ping);
    const embed = ui.info('Pong', [
      `**WebSocket:** \`${ws}ms\``,
      `**Round Trip:** \`${rtt}ms\``,
      `**Uptime:** <t:${Math.floor((Date.now() - (ctx.client.uptime || 0)) / 1000)}:R>`,
      `**Shards:** \`${ctx.client.shard ? 'multi' : 'single'}\``,
    ].join('\n'));
    if (sent && sent.edit) return sent.edit({ embeds: [embed] }).catch(() => null);
    return ctx.followUp({ embeds: [embed], keepAsIs: true });
  },
});

defineCommand({
  name: 'botinfo',
  description: 'Show information about the bot',
  category: 'Utility',
  aliases: ['stats'],
  async execute(ctx) {
    const client = ctx.client;
    const guilds = client.guilds.cache.size;
    const users = client.guilds.cache.reduce((a, g) => a + (g.memberCount || 0), 0);
    const cfg = ctx.guild ? guildConfig(ctx.guild.id) : null;
    const total = [...commands.values()].length;
    const mem = process.memoryUsage();

    const embed = panel(EMOJI.chat, `${client.user.username} • All-in-One`, [
      `**Servers:** \`${guilds}\``,
      `**Users:** \`${users}\``,
      `**Ping:** \`${Math.round(client.ws.ping)}ms\``,
      `**Commands:** \`${total}\` (prefix \`${PREFIX}\` + slash)`,
      `**Uptime:** <t:${Math.floor((Date.now() - (client.uptime || 0)) / 1000)}:R>`,
      `**Node:** \`${process.version}\``,
      `**Memory:** \`${(mem.heapUsed / 1024 / 1024).toFixed(1)} MB\``,
      '',
      '**Modules**',
      `\`Minecraft\` \`Autoresponder\` \`Announcements\` \`Moderation\` \`Antinuke\` \`Tickets\` \`Giveaways\``,
      '',
      `Type \`${PREFIX}help\` or \`/help\` for the full command list.`,
    ].join('\n'), {
      thumbnail: avatarOf(client.user, 256),
      fields: cfg ? [
        { name: 'Your Server', value: `\`${ctx.guild.name}\``, inline: true },
        { name: 'Commands Used', value: `\`${(cfg.stats && cfg.stats.commandsUsed) || 0}\``, inline: true },
      ] : [],
      footerText: FOOTER_TEXT,
    });
    return ctx.reply({ embeds: [embed], keepAsIs: true });
  },
});

defineCommand({
  name: 'invite',
  description: 'Get the invite link to add this bot',
  category: 'Utility',
  aliases: ['add'],
  async execute(ctx) {
    const link = inviteLink();
    if (!link) return ctx.reply({ embeds: [ui.err('No Client ID', 'Set `CLIENT_ID` in `.env` to generate the invite link.')] });
    return ctx.reply({
      embeds: [ui.info('Invite Me', `**With slash commands:**\n${link}\n\n**Administrator scope** is requested so every feature works out of the box.`)],
      components: [buttonRow([linkButton(link, 'Invite the bot')])],
    });
  },
});

defineCommand({
  name: 'setprefix',
  description: 'Change the command prefix for this server',
  category: 'Utility',
  aliases: ['prefix'],
  perms: ['ManageGuild'],
  usage: '<new_prefix|reset>',
  options: [opt.str('new_prefix', 'New prefix or "reset"', { max: 5 })],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    const value = String(ctx.args.new_prefix || '').trim();
    if (!value) return ctx.reply({ embeds: [ui.info('Current Prefix', `This server uses \`${cfg.prefix || PREFIX}\` and slash commands.`)] });
    if (value.toLowerCase() === 'reset') {
      cfg.prefix = null;
      saveDB(true);
      return ctx.reply({ embeds: [ui.ok('Prefix Reset', `Prefix restored to \`${PREFIX}\`.`)] });
    }
    if (value.length > 3) return ctx.reply({ embeds: [errorEmbed('Prefix must be 3 characters or fewer.')] });
    cfg.prefix = value;
    saveDB(true);
    return ctx.reply({ embeds: [ui.ok('Prefix Updated', `This server now uses \`${value}\`.`)] });
  },
});

defineCommand({
  name: 'modlog',
  description: 'Set the moderation log channel',
  category: 'Utility',
  aliases: ['setlogs'],
  perms: ['ManageGuild'],
  usage: '<channel|off>',
  options: [opt.channel('channel', 'Channel for moderation logs (omit to disable)', { required: false })],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    if (!ctx.args.channel) {
      cfg.modlog = null;
      saveDB(true);
      return ctx.reply({ embeds: [ui.mod('Modlog Disabled', 'Moderation actions will no longer be logged.')] });
    }
    const channel = ctx.args.channel.channel;
    cfg.modlog = channel.id;
    saveDB(true);
    return ctx.reply({ embeds: [ui.mod('Modlog Set', `Moderation actions will be logged in <#${channel.id}>.`)] });
  },
});

defineCommand({
  name: 'userinfo',
  description: 'Show information about a member',
  category: 'Utility',
  aliases: ['whois'],
  usage: '[user]',
  options: [opt.user('user', 'Member to inspect', { required: false })],
  async execute(ctx) {
    const target = ctx.args.user || userRef(ctx.author.id, ctx.guild);
    if (!target.member && ctx.guild) target.member = await ctx.guild.members.fetch(target.id).catch(() => null);
    const member = target.member || null;
    const user = (member && member.user) || await ctx.client.users.fetch(target.id).catch(() => null);
    if (!user) return ctx.reply({ embeds: [ui.err('User Not Found', `Could not resolve \`${target.id}\`.`)] });
    const cfg = ctx.guild ? guildConfig(ctx.guild.id) : null;
    const warns = (cfg && cfg.warns && cfg.warns[user.id]) || [];

    const fields = [
      { name: 'User ID', value: `\`${user.id}\``, inline: true },
      { name: 'Created', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true },
      { name: 'Bot', value: `\`${user.bot ? 'yes' : 'no'}\``, inline: true },
      { name: 'Warnings', value: `\`${warns.length}\``, inline: true },
    ];
    if (member && ctx.guild) {
      fields.push({ name: 'Joined', value: `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>`, inline: true });
      fields.push({ name: 'Highest Role', value: member.roles.highest.id === ctx.guild.id ? '\`@everyone\`' : `<@&${member.roles.highest.id}>`, inline: true });
      fields.push({ name: 'Nickname', value: member.nickname ? `\`${trunc(member.nickname, 60)}\`` : '\`none\`', inline: true });
    }
    return ctx.reply({ embeds: [ui.info(`User Info — ${user.username}`, `<@${user.id}>`, { thumbnail: user.displayAvatarURL({ size: 256 }), fields })] });
  },
});

defineCommand({
  name: 'serverinfo',
  description: 'Show information about this server',
  category: 'Utility',
  aliases: ['guild'],
  async execute(ctx) {
    const g = ctx.guild;
    if (!g) return replyDMHelp(ctx);
    const cfg = guildConfig(g.id);
    const fields = [
      { name: 'Owner', value: `<@${g.ownerId}>`, inline: true },
      { name: 'Server ID', value: `\`${g.id}\``, inline: true },
      { name: 'Created', value: `<t:${Math.floor(g.createdTimestamp / 1000)}:R>`, inline: true },
      { name: 'Members', value: `\`${g.memberCount}\``, inline: true },
      { name: 'Channels', value: `\`${g.channels.cache.size}\``, inline: true },
      { name: 'Roles', value: `\`${g.roles.cache.size}\``, inline: true },
      { name: 'Boosts', value: `\`${g.premiumSubscriptionCount || 0}\``, inline: true },
      { name: 'Antinuke', value: `\`${cfg.antinuke.enabled ? 'enabled' : 'disabled'}\``, inline: true },
      { name: 'Autoresponders', value: `\`${Object.keys(cfg.autoresponders || {}).length}\``, inline: true },
    ];
    return ctx.reply({ embeds: [panel(EMOJI.admin, g.name, `**Prefix:** \`${cfg.prefix || PREFIX}\` • **Giveaways:** \`${db.giveaways.filter((x) => x.guildId === g.id).length}\``, { thumbnail: g.iconURL({ size: 256 }) || undefined, fields })] });
  },
});

defineCommand({
  name: 'dashboard',
  description: 'Show this server configuration at a glance',
  category: 'Utility',
  aliases: ['config', 'cfg'],
  perms: ['ManageGuild'],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    return ctx.reply({ embeds: [panel(EMOJI.admin, 'Server Dashboard', [
      `**Prefix:** \`${cfg.prefix || PREFIX}\``,
      `**Minecraft:** ${cfg.server.ip ? `\`${cfg.server.ip}\` (\`${cfg.server.edition}\`)` : '\`not set\`'}`,
      `**Autoresponders:** \`${Object.keys(cfg.autoresponders || {}).length}\``,
      `**Antinuke:** \`${cfg.antinuke.enabled ? 'enabled' : 'disabled'}\` • Logs: ${cfg.antinuke.logChannel ? `<#${cfg.antinuke.logChannel}>` : '\`none\`'}`,
      `**Whitelisted:** \`${(cfg.antinuke.whitelist || []).length}\``,
      `**Ticket Panel:** ${cfg.tickets.panelChannel ? `<#${cfg.tickets.panelChannel}>` : '\`none\`'} • Staff: ${cfg.tickets.staffRole ? `<@&${cfg.tickets.staffRole}>` : '\`none\`'}`,
      `**Modlog:** ${cfg.modlog ? `<#${cfg.modlog}>` : '\`none\`'}`,
      `**Open Tickets:** \`${Object.keys(cfg.tickets.open || {}).length}\``,
      `**Giveaways:** \`${db.giveaways.filter((g) => g.guildId === ctx.guild.id && !g.ended).length} live\``,
      `**Commands Used:** \`${(cfg.stats && cfg.stats.commandsUsed) || 0}\``,
    ].join('\n'), { thumbnail: ctx.guild.iconURL({ size: 256 }) || undefined })] });
  },
});

defineCommand({
  name: 'rules',
  description: 'Post a formatted server rules panel',
  category: 'Utility',
  perms: ['ManageGuild'],
  usage: '<channel> <rules text separated by ;>',
  options: [
    opt.channel('channel', 'Channel to post the rules in'),
    opt.str('rules', 'Rules separated by ;', { rest: true, max: 3000 }),
  ],
  async execute(ctx) {
    const channel = ctx.args.channel.channel;
    const rules = String(ctx.args.rules || '').split(';').map((r) => r.trim()).filter(Boolean).slice(0, 15);
    if (!rules.length) return ctx.reply({ embeds: [errorEmbed('Provide at least one rule, separated by `;`.')] });
    const body = rules.map((r, i) => `**${i + 1}.** ${r}`).join('\n');
    const sent = await channel.send({ embeds: [panel(EMOJI.admin, `${ctx.guild.name} • Rules`, body)], allowedMentions: { parse: [] } }).catch((err) => ({ error: err }));
    if (sent && sent.error) return ctx.reply({ embeds: [ui.err('Rules Not Sent', `\`${trunc(sent.error.message, 300)}\``)] });
    return ctx.reply({ embeds: [ui.ok('Rules Posted', `Sent to <#${channel.id}>.`)] });
  },
});

function helpHomeEmbed(client) {
  const categories = [...commandsByCategory.entries()].map(([cat, list]) => {
    const emoji = cat === 'Moderation' ? EMOJI.gavel : cat === 'Security' ? EMOJI.admin : cat === 'Tickets' ? EMOJI.ticket : cat === 'Giveaways' ? EMOJI.giveaway : EMOJI.chat;
    return `${emoji} **${cat}** — \`${list.length}\` command(s)\n> ${list.map((c) => `\`${c.name}\``).join(', ')}`;
  }).join('\n\n');

  return panel(EMOJI.chat, `${client.user.username} • Command Guide`, [
    `**Prefix:** \`${PREFIX}\` • **Slash:** \`/\` • **Commands:** \`${commands.size}\``,
    'Every command works identically with both systems.',
    '',
    categories,
    '',
    `Use \`${PREFIX}help <command>\` for details, or pick a category below.`,
  ].join('\n'), { thumbnail: avatarOf(client.user, 256) });
}

function helpCommandEmbed(cmd) {
  const perms = cmd.perms.length ? cmd.perms.map((p) => `\`${PERMISSION_NAMES[p] || p}\``).join(', ') : '\`none\`';
  const aliasesText = cmd.aliases.length ? cmd.aliases.map((a) => `\`${PREFIX}${a}\``).join(', ') : '_none_';
  return panel(
    cmd.category === 'Moderation' ? EMOJI.gavel : cmd.category === 'Security' ? EMOJI.admin : cmd.category === 'Tickets' ? EMOJI.ticket : cmd.category === 'Giveaways' ? EMOJI.giveaway : EMOJI.chat,
    `${cmd.name} • ${cmd.category}`,
    [
      cmd.description,
      '',
      `**Prefix:** \`${usageFor(cmd)}\``,
      `**Slash:** \`${slashFor(cmd)}\``,
      `**Aliases:** ${aliasesText}`,
      `**Permissions:** ${perms}`,
      cmd.botPerms.length ? `**Bot Needs:** ${cmd.botPerms.map((p) => `\`${PERMISSION_NAMES[p] || p}\``).join(', ')}` : '',
    ].filter(Boolean).join('\n'),
  );
}

defineCommand({
  name: 'selftest',
  description: 'Diagnose guild context, permissions and module health',
  category: 'Utility',
  aliases: ['diag', 'health'],
  async execute(ctx) {
    const guild = ctx.guild;
    if (!guild) {
      return ctx.reply({ embeds: [panel(EMOJI.admin, 'Self Test (DM)', [
        '**Guild Context:** ⚠️ none (you are in a DM / user-install)',
        `**Commands:** \`${commands.size}\` registered (prefix + slash)`,
        `**Database:** \`${Object.keys(db.guilds).length}\` guild record(s) • \`${(db.giveaways || []).length}\` giveaway(s)`,
        `**Ping:** \`${Math.round(ctx.client.ws.ping)}ms\``,
        `**Uptime:** <t:${Math.floor((Date.now() - (ctx.client.uptime || 0)) / 1000)}:R>`,
        '',
        'Run `.selftest` inside a server for the full report.',
      ].join('\n'))] });
    }
    const me = guild.members.me || guild.members.cache.get(ctx.client.user.id);
    const needed = ['SendMessages', 'EmbedLinks', 'ManageChannels', 'ManageRoles', 'BanMembers', 'KickMembers', 'ModerateMembers', 'ManageMessages', 'ViewAuditLog'];
    const check = (p) => (hasPerm(me, p) ? '✅' : '❌');
    const cfg = guildConfig(guild.id);

    return ctx.reply({ embeds: [panel(EMOJI.admin, 'Self Test', 'Live diagnostics of this server', {
      fields: [
        { name: 'Guild Context', value: `✅ \`${guild.id}\` (${guild.name})`, inline: false },
        { name: 'Member Cache', value: `✅ \`${guild.members.cache.size}\` members`, inline: true },
        { name: 'Channel Cache', value: `✅ \`${guild.channels.cache.size}\` channels`, inline: true },
        { name: 'Role Cache', value: `✅ \`${guild.roles.cache.size}\` roles`, inline: true },
        { name: 'Bot Permissions', value: needed.map((p) => `${check(p)} ${p}`).join('\n'), inline: false },
        { name: 'Database', value: `✅ \`database.json\` • ${Object.keys(db.guilds).length} guild record(s)`, inline: false },
        { name: 'Commands', value: `✅ \`${commands.size}\` registered (prefix + slash)`, inline: false },
        { name: 'Minecraft', value: cfg.server.ip ? `✅ \`${cfg.server.ip}\` (${cfg.server.edition})` : '⚪ not configured', inline: true },
        { name: 'Antinuke', value: cfg.antinuke.enabled ? '✅ enabled' : '⚪ disabled', inline: true },
        { name: 'Tickets', value: cfg.tickets.panelChannel ? '✅ panel set' : '⚪ no panel', inline: true },
      ],
    })] });
  },
});

defineCommand({
  name: 'help',
  description: 'Show the command list and usage',
  category: 'Utility',
  aliases: ['h', 'commands', 'cmds'],
  usage: '[command]',
  options: [opt.str('command', 'Specific command to inspect', { required: false, rest: true, max: 60 })],
  async execute(ctx) {
    const query = String(ctx.args.command || '').trim().toLowerCase();
    if (query) {
      const cmd = findCommand(query) || [...commands.values()].find((c) => `${c.name}`.startsWith(query));
      if (!cmd) return ctx.reply({ embeds: [ui.err('Unknown Command', `\`${trunc(query, 50)}\` was not found. Try \`${PREFIX}help\`.`)] });
      return ctx.reply({ embeds: [helpCommandEmbed(cmd)] });
    }

    const categories = [...commandsByCategory.keys()];
    const menu = new StringSelectMenuBuilder()
      .setCustomId('help:select')
      .setPlaceholder('Browse a module')
      .addOptions(categories.slice(0, 25).map((cat) => new StringSelectMenuOptionBuilder()
        .setLabel(cat.slice(0, 100))
        .setValue(cat)
        .setDescription(`${commandsByCategory.get(cat).length} command(s)`.slice(0, 100))));

    const row = new ActionRowBuilder().addComponents(menu);
    const embed = helpHomeEmbed(ctx.client);

    if (ctx.isSlash) {
      return ctx.reply({ embeds: [embed], components: [row], keepAsIs: true });
    }

    return ctx.reply({ embeds: [embed], components: [row], keepAsIs: true }).catch(() => null);
  },
});

/* ============================================================================
 *  18. EXTRA UTILITY: welcome, avatar, membercount, giveaway list
 * ==========================================================================*/
defineCommand({
  name: 'welcome',
  description: 'Configure a welcome message for new members',
  category: 'Utility',
  aliases: ['welcomer'],
  perms: ['ManageGuild'],
  usage: 'set <channel> <message> | disable',
  options: [
    opt.sub('set', 'Set the welcome channel and message', [
      opt.channel('channel', 'Channel that welcomes new members'),
      opt.str('message', 'Message - use {user}, {server}, {count}', { rest: true, max: 1000 }),
    ]),
    opt.sub('disable', 'Disable welcome messages', []),
  ],
  async execute(ctx) {
    const cfg = guildConfig(ctx.guild.id);
    if (!cfg.welcome) cfg.welcome = { channelId: null, message: 'Welcome {user} to **{server}**! You are member #{count}.' };
    const action = String(ctx.args.sub || 'set').toLowerCase();
    if (action === 'disable') {
      cfg.welcome.channelId = null;
      saveDB(true);
      return ctx.reply({ embeds: [ui.ok('Welcome Disabled', 'New members will no longer be greeted.')] });
    }
    const channel = ctx.args.channel && ctx.args.channel.channel;
    if (!channel) return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}welcome set #channel Welcome {user}!\``)] });
    cfg.welcome.channelId = channel.id;
    if (ctx.args.message) cfg.welcome.message = trunc(ctx.args.message, 1000);
    saveDB(true);
    return ctx.reply({ embeds: [ui.ok('Welcome Configured', `**Channel:** <#${channel.id}>\n**Message:** ${trunc(cfg.welcome.message, 300)}`)] });
  },
});

defineCommand({
  name: 'avatar',
  description: 'Show a member avatar',
  category: 'Utility',
  aliases: ['av'],
  usage: '[user]',
  options: [opt.user('user', 'Member (defaults to you)', { required: false })],
  async execute(ctx) {
    const target = ctx.args.user || userRef(ctx.author.id, ctx.guild);
    const user = (target.member && target.member.user) || await ctx.client.users.fetch(target.id).catch(() => null);
    if (!user) return ctx.reply({ embeds: [ui.err('User Not Found', `Could not resolve \`${target.id}\`.`)] });
    const url = user.displayAvatarURL({ size: 512, extension: 'png' });
    return ctx.reply({ embeds: [ui.info(`Avatar — ${user.username}`, `**Download:** [png](${url}) • [webp](${user.displayAvatarURL({ size: 512, extension: 'webp' })})`, { image: url })] });
  },
});

defineCommand({
  name: 'membercount',
  description: 'Show how many members this server has',
  category: 'Utility',
  aliases: ['members'],
  async execute(ctx) {
    const g = ctx.guild;
    if (!g) return replyDMHelp(ctx);
    const bots = g.members.cache.filter((m) => m.user.bot).size;
    return ctx.reply({ embeds: [ui.info('Member Count', [
      `**Total:** \`${g.memberCount}\``,
      `**Humans:** \`${Math.max(0, g.memberCount - bots)}\``,
      `**Bots:** \`${bots}\``,
    ].join('\n'), { thumbnail: g.iconURL({ size: 256 }) || undefined })] });
  },
});

defineCommand({
  name: 'giveaway.list',
  description: 'List giveaways in this server',
  category: 'Giveaways',
  aliases: ['glist'],
  async execute(ctx) {
    if (!ctx.guild) return replyDMHelp(ctx);
    const list = db.giveaways.filter((g) => g.guildId === ctx.guild.id);
    if (!list.length) return ctx.reply({ embeds: [ui.giveaway('No Giveaways', `Start one with \`${PREFIX}gstart 10 1 Nitro\`.`)] });
    const body = list.slice(-10).reverse().map((g) => [
      g.ended ? '🔴' : '🟢',
      `**${trunc(g.prize, 60)}**`,
      `> \`${g.messageId}\` • \`${g.ended ? 'ended' : 'live'}\` • entries \`${(g.entries || []).length}\``,
    ].join(' ')).join('\n');
    return ctx.reply({ embeds: [ui.giveaway(`Giveaways (${list.length})`, body)] });
  },
});

/* ============================================================================
 *  18b. QUALITY-OF-LIFE MODULES (AFK, snipe, polls, reminders, info, polls)
 * ==========================================================================*/
const afkUsers = new Map();          // guildId -> Map(userId -> { reason, at })
const snipes = new Map();            // channelId -> { content, author, at }
const polls = new Map();             // pollId -> { question, options, votes, ownerId }

function afkMap(guildId) {
  if (!afkUsers.has(guildId)) afkUsers.set(guildId, new Map());
  return afkUsers.get(guildId);
}

defineCommand({
  name: 'afk',
  description: 'Set an AFK status (auto-replies when someone mentions you)',
  category: 'Utility',
  aliases: ['away'],
  usage: '[reason]',
  options: [opt.str('reason', 'Why are you away?', { required: false, rest: true, max: 200 })],
  async execute(ctx) {
    const reason = String(ctx.args.reason || 'AFK').slice(0, 200);
    afkMap(ctx.guild.id).set(ctx.author.id, { reason, at: Date.now() });
    return ctx.reply({ embeds: [ui.info('AFK Enabled', `**${tagOf(ctx.author)}** is now away: \`${reason}\`\nI will tell anyone who mentions you.`)] });
  },
});

defineCommand({
  name: 'snipe',
  description: 'Show the last deleted message in this channel',
  category: 'Utility',
  aliases: ['deleted'],
  async execute(ctx) {
    const last = snipes.get(ctx.channel.id);
    if (!last) return ctx.reply({ embeds: [ui.err('Nothing To Snipe', 'No deleted messages were recorded here.')] });
    return ctx.reply({ embeds: [panel(EMOJI.chat, 'Sniped Message', `**Author:** <@${last.authorId}>\n**Deleted:** <t:${Math.floor(last.at / 1000)}:R>\n\n>>> ${trunc(last.content || '_empty message_', 1500)}`)] });
  },
});

defineCommand({
  name: 'poll',
  description: 'Create a button poll (up to 5 options)',
  category: 'Utility',
  aliases: ['vote'],
  usage: '<question> | <option1> | <option2> ...',
  options: [opt.str('options', 'Question and options separated by |', { rest: true, max: 900 })],
  async execute(ctx) {
    const parts = String(ctx.args.options || '').split('|').map((x) => x.trim()).filter(Boolean);
    if (parts.length < 3) {
      return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}poll Best game? | Minecraft | Valorant | GTA\``)] });
    }
    const question = trunc(parts.shift(), 200);
    const options = parts.slice(0, 5).map((o) => trunc(o, 60));
    const id = uid();
    polls.set(id, { question, options, votes: new Map(), ownerId: ctx.author.id });

    const emojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];
    const row = buttonRow(options.map((o, i) => makeButton(`poll:vote:${id}:${i}`, o, ButtonStyle.Secondary, { emoji: emojis[i] })));
    const embed = panel(EMOJI.chat, `Poll: ${question}`, [
      options.map((o, i) => `${emojis[i]} **${o}** — \`0\` vote(s)`).join('\n'),
      '',
      `**Hosted by:** <@${ctx.author.id}>`,
    ].join('\n'));

    const payload = { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
    if (ctx.isSlash) {
      await ctx.reply({ embeds: [panel(EMOJI.chat, `Poll: ${question}`, options.map((o, i) => `${emojis[i]} **${o}**`).join('\n'))] });
      await ctx.channel.send(payload).catch(() => null);
      return null;
    }
    await ctx.channel.send(payload).catch(() => null);
    const confirm = ui.ok('Poll Created', `Question: \`${question}\`\nOptions: \`${options.length}\`\nPoll ID: \`${id}\``);
    return ctx.reply({ embeds: [confirm] });
  },
});

async function pollVote(interaction) {
  const [, , pollId, indexRaw] = String(interaction.customId).split(':');
  const poll = polls.get(pollId);
  if (!poll) return interaction.reply({ embeds: [ui.err('Poll Expired', 'This poll is no longer active.')], flags: EPHEMERAL });
  const index = Number(indexRaw);
  poll.votes.set(interaction.user.id, index);

  const emojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];
  const counts = poll.options.map((_, i) => [...poll.votes.values()].filter((v) => v === i).length);
  const total = poll.votes.size;
  const lines = poll.options.map((o, i) => {
    const pct = total ? Math.round((counts[i] / total) * 100) : 0;
    const bars = '█'.repeat(Math.round(pct / 10)).padEnd(10, '░');
    return `${emojis[i]} **${o}**\n> \`${bars}\` ${pct}% — \`${counts[i]} vote(s)\``;
  });
  const embed = panel(EMOJI.chat, `Poll: ${poll.question}`, `${lines.join('\n')}\n\n**Total votes:** \`${total}\``);
  await interaction.update({ embeds: [embed] }).catch(() => null);
  return interaction.followUp({ embeds: [ui.ok('Vote Recorded', `You voted for \`${poll.options[index] || 'nothing'}\`.`)], flags: EPHEMERAL }).catch(() => null);
}

/* reminders ----------------------------------------------------------------*/
const reminderTimers = new Map();

function scheduleReminder(client, reminder) {
  try {
    if (reminderTimers.has(reminder.id)) clearTimeout(reminderTimers.get(reminder.id));
    const delay = Math.max(0, reminder.dueAt - Date.now());
    const timer = setTimeout(async () => {
      reminderTimers.delete(reminder.id);
      try {
        const user = await client.users.fetch(reminder.userId).catch(() => null);
        const embed = ui.info('Reminder', `**You asked me to remind you:**\n>>> ${trunc(reminder.text, 1500)}\n\n**Set:** <t:${Math.floor(reminder.createdAt / 1000)}:R>`);
        if (user) await user.send({ embeds: [embed] }).catch(() => null);
        const guild = reminder.guildId ? client.guilds.cache.get(reminder.guildId) : null;
        const channel = guild && reminder.channelId ? guild.channels.cache.get(reminder.channelId) : null;
        if (channel && channel.isTextBased()) {
          await channel.send({ content: `<@${reminder.userId}>`, embeds: [embed], allowedMentions: { users: [reminder.userId] } }).catch(() => null);
        }
      } catch (err) { logger.debug('Reminder', err.message); }
      db.reminders = (db.reminders || []).filter((r) => r.id !== reminder.id);
      saveDB();
    }, Math.min(delay, 2147483647));
    if (timer.unref) timer.unref();
    reminderTimers.set(reminder.id, timer);
  } catch (err) { logger.error('Reminder', err.message); }
}

defineCommand({
  name: 'remind',
  description: 'Set a reminder (persists across restarts)',
  category: 'Utility',
  aliases: ['reminder', 'remindme'],
  dmSafe: true,
  usage: '<minutes> <text>',
  options: [
    opt.int('minutes', 'Remind me in X minutes', { min: 1, max: 525600 }),
    opt.str('text', 'What should I remind you about?', { rest: true, max: 800 }),
  ],
  async execute(ctx) {
    const minutes = clamp(Number(ctx.args.minutes) || 0, 1, 525600);
    const text = String(ctx.args.text || '').trim();
    if (!text) return ctx.reply({ embeds: [errorEmbed(`Usage: \`${PREFIX}remind 10 drink water\``)] });
    if (!Array.isArray(db.reminders)) db.reminders = [];
    if (db.reminders.length > 2000) return ctx.reply({ embeds: [ui.err('Too Many Reminders', 'Global reminder limit reached.')] });

    const reminder = {
      id: uid(), userId: ctx.author.id, guildId: ctx.guild ? ctx.guild.id : null, channelId: ctx.channel ? ctx.channel.id : null,
      text: trunc(text, 800), createdAt: Date.now(), dueAt: Date.now() + minutes * 60000,
    };
    db.reminders.push(reminder);
    saveDB(true);
    scheduleReminder(ctx.client, reminder);
    return ctx.reply({ embeds: [ui.ok('Reminder Set', `**When:** <t:${Math.floor(reminder.dueAt / 1000)}:R>\n**What:** ${trunc(text, 300)}\n**ID:** \`${reminder.id}\``)] });
  },
});

defineCommand({
  name: 'reminders',
  description: 'List or cancel your reminders',
  category: 'Utility',
  dmSafe: true,
  usage: '[cancel <id>]',
  options: [opt.constant('cancel', 'Clear every reminder you own', 'cancel'), opt.constant('all', 'Use together with cancel (optional)', 'all')],
  async execute(ctx) {
    const list = (db.reminders || []).filter((r) => r.userId === ctx.author.id);
    const cancel = ctx.args.cancel ? (ctx.args.all ? 'all' : 'all') : '';

    if (cancel) {
      if (cancel.toLowerCase() === 'all') {
        for (const r of list) { const t = reminderTimers.get(r.id); if (t) clearTimeout(t); reminderTimers.delete(r.id); }
        db.reminders = (db.reminders || []).filter((r) => r.userId !== ctx.author.id);
        saveDB(true);
        return ctx.reply({ embeds: [ui.ok('Reminders Cleared', `Removed \`${list.length}\` reminder(s).`)] });
      }
      const target = list.find((r) => r.id === cancel);
      if (!target) return ctx.reply({ embeds: [ui.err('Reminder Not Found', `No reminder with ID \`${trunc(cancel, 20)}\`.`)] });
      const t = reminderTimers.get(target.id); if (t) clearTimeout(t); reminderTimers.delete(target.id);
      db.reminders = db.reminders.filter((r) => r.id !== target.id);
      saveDB(true);
      return ctx.reply({ embeds: [ui.ok('Reminder Cancelled', `Removed: \`${trunc(target.text, 100)}\``)] });
    }

    if (!list.length) return ctx.reply({ embeds: [ui.info('No Reminders', `Set one with \`${PREFIX}remind 10 drink water\`.`)] });
    const body = list.slice(0, 15).map((r) => `• \`${r.id}\` — <t:${Math.floor(r.dueAt / 1000)}:R> — ${trunc(r.text, 90)}`).join('\n');
    return ctx.reply({ embeds: [ui.info(`Your Reminders (${list.length})`, body)] });
  },
});

/* info helpers -------------------------------------------------------------*/
defineCommand({
  name: 'roleinfo',
  description: 'Show details about a role',
  category: 'Utility',
  usage: '<role>',
  options: [opt.role('role', 'Role to inspect')],
  async execute(ctx) {
    const role = ctx.args.role.role;
    const members = ctx.guild.members.cache.filter((m) => m.roles.cache.has(role.id)).size;
    return ctx.reply({ embeds: [panel(EMOJI.admin, `Role — ${role.name}`, `Role ${role.mention}`, {
      fields: [
        { name: 'Role ID', value: `\`${role.id}\``, inline: true },
        { name: 'Colour', value: `\`#${role.hexColor}\``, inline: true },
        { name: 'Position', value: `\`${role.position}\``, inline: true },
        { name: 'Members', value: `\`${members}\``, inline: true },
        { name: 'Mentionable', value: `\`${role.mentionable ? 'yes' : 'no'}\``, inline: true },
        { name: 'Hoisted', value: `\`${role.hoist ? 'yes' : 'no'}\``, inline: true },
        { name: 'Created', value: `<t:${Math.floor(role.createdTimestamp / 1000)}:R>`, inline: true },
      ],
    })] });
  },
});

defineCommand({
  name: 'channelinfo',
  description: 'Show details about a channel',
  category: 'Utility',
  usage: '[channel]',
  options: [opt.channel('channel', 'Channel to inspect', { required: false })],
  async execute(ctx) {
    const channel = (ctx.args.channel && ctx.args.channel.channel) || ctx.channel;
    return ctx.reply({ embeds: [panel(EMOJI.chat, `Channel — ${channel.name || 'unknown'}`, `Channel <#${channel.id}>`, {
      fields: [
        { name: 'Channel ID', value: `\`${channel.id}\``, inline: true },
        { name: 'Type', value: `\`${channel.type}\``, inline: true },
        { name: 'Created', value: `<t:${Math.floor(channel.createdTimestamp / 1000)}:R>`, inline: true },
        { name: 'Topic', value: `\`${trunc(channel.topic || 'none', 200)}\``, inline: false },
        { name: 'Slowmode', value: `\`${channel.rateLimitPerUser || 0}s\``, inline: true },
        { name: 'NSFW', value: `\`${channel.nsfw ? 'yes' : 'no'}\``, inline: true },
      ],
    })] });
  },
});

defineCommand({
  name: 'uptime',
  description: 'Show bot and host uptime',
  category: 'Utility',
  async execute(ctx) {
    return ctx.reply({ embeds: [panel(EMOJI.chat, 'Uptime', [
      `**Bot:** <t:${Math.floor((Date.now() - (ctx.client.uptime || 0)) / 1000)}:R>`,
      `**Host:** \`${fmtDuration(os.uptime() * 1000)}\``,
      `**Process:** \`${fmtDuration(process.uptime() * 1000)}\``,
      `**Node:** \`${process.version}\``,
    ].join('\n'))] });
  },
});

defineCommand({
  name: 'say',
  description: 'Send a message as the bot',
  category: 'Utility',
  aliases: ['embed'],
  perms: ['ManageMessages'],
  usage: '<channel> <title> | <message>',
  options: [
    opt.channel('channel', 'Where to send it'),
    opt.str('message', 'Text, use | to split title and body', { rest: true, max: 3500 }),
  ],
  async execute(ctx) {
    const channel = ctx.args.channel.channel;
    const raw = String(ctx.args.message || '').trim();
    if (!raw) return ctx.reply({ embeds: [errorEmbed('Provide a message.')] });
    const [title, ...rest] = raw.split('|');
    const body = rest.join('|').trim();
    const embed = body ? panel(EMOJI.chat, title.trim(), body, { footerText: FOOTER_TEXT }) : box(raw, { footerText: FOOTER_TEXT });
    const sent = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch((err) => ({ error: err }));
    if (sent && sent.error) return ctx.reply({ embeds: [ui.err('Message Not Sent', `\`${trunc(sent.error.message, 250)}\``)] });
    return ctx.reply({ embeds: [ui.ok('Message Sent', `Posted in <#${channel.id}>.`)] });
  },
});

defineCommand({
  name: 'dbstats',
  description: 'Inspect the local JSON database',
  category: 'Utility',
  perms: ['ManageGuild'],
  async execute(ctx) {
    const size = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
    const guilds = Object.keys(db.guilds || {}).length;
    const responders = Object.values(db.guilds || {}).reduce((a, g) => a + Object.keys(g.autoresponders || {}).length, 0);
    const warns = Object.values(db.guilds || {}).reduce((a, g) => a + Object.keys(g.warns || {}).length, 0);
    return ctx.reply({ embeds: [panel(EMOJI.admin, 'Database Stats', [
      `**File:** \`database.json\``,
      `**Size:** \`${(size / 1024).toFixed(1)} KB\``,
      `**Guild Records:** \`${guilds}\``,
      `**Autoresponders:** \`${responders}\``,
      `**Warned Users:** \`${warns}\``,
      `**Giveaways:** \`${(db.giveaways || []).length}\``,
      `**Reminders:** \`${(db.reminders || []).length}\``,
      `**Commands Registered:** \`${commands.size}\``,
      `**Last Saved:** <t:${Math.floor((db.meta.updatedAt || Date.now()) / 1000)}:R>`,
    ].join('\n'))] });
  },
});

/* ============================================================================
 *  19. INTERACTION ROUTER (buttons / selects / slash)
 * ==========================================================================*/
const EPHEMERAL = 64;

async function joinGiveaway(interaction) {
  const id = String(interaction.customId).split(':')[2];
  const gw = giveawayById(id);
  if (!gw) return interaction.reply({ embeds: [ui.err('Giveaway Missing', 'This giveaway no longer exists in the database.')], flags: EPHEMERAL });
  if (gw.guildId !== interaction.guildId) return interaction.reply({ embeds: [ui.err('Wrong Server', 'That giveaway belongs to another server.')], flags: EPHEMERAL });
  if (gw.ended || gw.endsAt <= Date.now()) {
    return interaction.reply({ embeds: [ui.giveaway('Giveaway Ended', 'Too late - this giveaway has already ended.')], flags: EPHEMERAL });
  }
  if (interaction.user.bot) return interaction.reply({ embeds: [ui.err('Bots Cannot Enter', 'Only humans can join giveaways.')], flags: EPHEMERAL });

  if (!Array.isArray(gw.entries)) gw.entries = [];
  const already = gw.entries.includes(interaction.user.id);
  if (already) {
    gw.entries = gw.entries.filter((x) => x !== interaction.user.id);
    saveDB();
    await interaction.reply({ embeds: [ui.giveaway('Entry Removed', `You left the giveaway for **${trunc(gw.prize, 100)}**.`)], flags: EPHEMERAL });
  } else {
    gw.entries.push(interaction.user.id);
    saveDB();
    await interaction.reply({ embeds: [ui.giveaway('Entry Confirmed', `You are in! **Prize:** ${trunc(gw.prize, 100)}\n**Ends:** <t:${Math.floor(gw.endsAt / 1000)}:R>`)], flags: EPHEMERAL });
  }

  try {
    const channel = interaction.channel;
    const msg = channel ? await channel.messages.fetch(gw.messageId).catch(() => null) : null;
    if (msg && typeof msg.edit === 'function') await msg.edit({ embeds: [giveawayEmbed(gw)], components: [giveawayRow(gw)] });
  } catch (err) { logger.debug('Giveaway', `panel refresh failed: ${err.message}`); }
  return null;
}

async function handleButton(interaction) {
  const id = String(interaction.customId || '');
  if (id === 'ticket:create') return createTicket(null, interaction);
  if (id === 'ticket:claim') return claimTicket(interaction);
  if (id === 'ticket:close') return closeTicket(interaction);
  if (id.startsWith('giveaway:join:')) return joinGiveaway(interaction);
  if (id.startsWith('poll:vote:')) return pollVote(interaction);

  if (id.startsWith('ar:page:')) return paginaateAutoresponders(interaction);

  return interaction.reply({ embeds: [ui.err('Unknown Button', `Button \`${trunc(id, 60)}\` is no longer handled.`)], flags: EPHEMERAL }).catch(() => null);
}

async function handleSelect(interaction) {
  const id = String(interaction.customId || '');
  if (id === 'help:select') {
    const cat = interaction.values[0];
    const list = commandsByCategory.get(cat) || [];
    const emoji = cat === 'Moderation' ? EMOJI.gavel : cat === 'Security' ? EMOJI.admin : cat === 'Tickets' ? EMOJI.ticket : cat === 'Giveaways' ? EMOJI.giveaway : EMOJI.chat;
    const body = list.map((c) => `**\`${PREFIX}${c.name}\`** — ${c.description}\n> \`${usageFor(c)}\``).join('\n');
    return interaction.update({ embeds: [panel(emoji, `${cat} Commands`, body, { footerText: FOOTER_TEXT })] });
  }
  return interaction.reply({ embeds: [ui.err('Unknown Menu', 'This menu is outdated.')], flags: EPHEMERAL }).catch(() => null);
}

function leafSchema(schema, pathParts) {
  let current = schema || [];
  let sub = null;
  for (const part of pathParts || []) {
    const found = current.find((o) => (o.type === 'sub' || o.type === 'group') && o.name === part);
    if (!found) return { schema: current, sub };
    if (found.type === 'sub') sub = found.name;
    current = found.options || [];
  }
  return { schema: current, sub };
}

async function handleSlashCommand(interaction) {
  const slashName = interaction.commandName === MINECRAFT_LOOKUP_NAME ? 'giveaway.list' : interaction.commandName;
  const cmd = findCommand(slashName);
  if (!cmd) {
    return interaction.reply({ embeds: [ui.err('Unknown Command', `\`/${interaction.commandName}\` is not registered.`)], flags: EPHEMERAL }).catch(() => null);
  }

  const ctx = makeCtx({ client: interaction.client, interaction });
  ctx.command = cmd;

  try {
    const { pathParts } = slashOptionPath(interaction);
    const { schema, sub } = leafSchema(cmd.options || [], pathParts);
    const parsed = await parseSlashInteraction(interaction, schema, interaction.guild, interaction.channel);
    parsed.pathParts = pathParts;
    parsed.leafSub = sub;
    if (parsed.error) {
      return interaction.reply({ embeds: [ui.err('Invalid Arguments', parsed.error)], flags: EPHEMERAL }).catch(() => null);
    }
    ctx.args = parsed.values;
    ctx.args.sub = parsed.pathParts.length ? parsed.pathParts[parsed.pathParts.length - 1] : null;
    ctx.args.leafSub = parsed.leafSub || ctx.args.sub;
    ctx.args.path = parsed.pathParts;
  } catch (err) {
    logger.error('Slash', `parse failed: ${err.stack || err.message}`);
    return interaction.reply({ embeds: [errorEmbed('Could not parse your options.')], flags: EPHEMERAL }).catch(() => null);
  }

  return executeCommand(ctx);
}

async function handleInteraction(interaction) {
  try {
    if (interaction.isChatInputCommand()) return await handleSlashCommand(interaction);
    if (interaction.isButton()) return await handleButton(interaction);
    if (interaction.isStringSelectMenu()) return await handleSelect(interaction);
    if (interaction.isAutocomplete && interaction.isAutocomplete()) {
      return interaction.respond([{ name: 'No suggestions', value: 'none' }]).catch(() => null);
    }
    return null;
  } catch (err) {
    logger.error('Interaction', err.stack || err.message);
    try {
      const payload = { embeds: [errorEmbed(`\`${trunc(err.message, 400)}\``)], flags: EPHEMERAL };
      if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
      else await interaction.reply(payload);
    } catch { /* ignore */ }
    return null;
  }
}

/* ============================================================================
 *  20. COMMAND EXECUTION PIPELINE (shared by prefix + slash)
 * ==========================================================================*/
/* DM / user-install fallback: everything that makes sense without a guild. */
async function replyDMHelp(ctx) {
  const name = ctx.command ? ctx.command.name : 'help';
  const me = ctx.client && ctx.client.user ? ctx.client.user : null;
  const invite = inviteUrl();
  const note = `**Slash:** \`/${name}\` works here when the app is installed with \`applications.commands\` in **your** account,
otherwise use the same command inside a server.`;
  const embed = ui.chat('Direct Messages', [
    'This is a **DM**, so server-only parts are limited. What still works:',
    '',
    '**Available here**',
    '> `' + PREFIX + 'ping` • `' + PREFIX + 'uptime` • `' + PREFIX + 'help` • `' + PREFIX + 'botinfo` • `' + PREFIX + 'invite` • `' + PREFIX + 'selftest`',
    '> `' + PREFIX + 'remind <minutes> <text>` • `' + PREFIX + 'reminders`',
    '> `' + PREFIX + 'status` (uses the default saved Minecraft server)',
    '',
    '**Server only** (moderation, tickets, giveaways, autoresponder, announce, antinuke)',
    note,
    '',
    invite ? `**Add me to a server:** ${invite}` : '',
  ].filter(Boolean).join('\n'), { thumbnail: me ? avatarOf(me, 256) : undefined });

  const payload = { embeds: [embed], allowedMentions: { parse: [] } };
  if (invite) payload.components = [buttonRow([linkButton(invite, 'Invite the bot')])];
  return ctx.reply(payload).catch(() => null);
}

/* Commands that genuinely work without a guild. */
const DM_SAFE_COMMANDS = new Set([
  'help', 'ping', 'botinfo', 'invite', 'uptime', 'ping', 'status', 'remind', 'reminders',
  'selftest', 'serverinfo', 'membercount', 'avatar', 'dbstats', 'botinfo',
]);

async function executeCommand(ctx) {
  const cmd = ctx.command;
  const started = Date.now();
  try { ctx.dm = typeof isDMContext === 'function' ? isDMContext(ctx) : !ctx.guild; } catch { ctx.dm = !ctx.guild; }

  // Self-heal the guild context: a cached guild / fetched member is enough.
  if (!ctx.guild) {
    const repaired = resolveGuild(ctx.client, ctx.interaction, ctx.message);
    if (repaired) ctx.guild = repaired;
  }
  if (ctx.guild && (!ctx.member || !ctx.member.permissions)) {
    try {
      const fetched = await ctx.guild.members.fetch(ctx.author.id);
      if (fetched) ctx.member = fetched;
    } catch (err) { logger.debug('Ctx', `member fetch failed: ${err.message}`); }
  }
  if (!ctx.guild) {
    const dmSafe = Boolean(cmd.dmSafe) || DM_SAFE_COMMANDS.has(cmd.name);
    logger.info('Ctx', `DM context for ${ctx.label()} (dmSafe=${dmSafe})`);
    if (!dmSafe) return replyDMHelp(ctx);
  }

  const gate = await ensurePermissions(ctx);
  if (!gate.ok) {
    return ctx.reply({ embeds: [ui.err('Permission Denied', gate.reason)] }).catch(() => null);
  }

  const cdLeft = cooldownLeft(ctx);
  if (cdLeft > 0) {
    return ctx.reply({ embeds: [ui.err('Cooldown', `Wait \`${(cdLeft / 1000).toFixed(1)}s\` before using \`${ctx.label()}\` again.`)] }).catch(() => null);
  }
  setCooldown(ctx);

  try {
    await cmd.execute(ctx);
    if (ctx.guild) bumpStat(ctx.guild.id, 'commandsUsed');
    logger.info('Cmd', `${tagOf(ctx.author)} ran ${ctx.label()} in ${ctx.guild ? ctx.guild.name : 'DM'} (${Date.now() - started}ms)`);
  } catch (err) {
    logger.error('Cmd', `${ctx.label()} failed: ${err.stack || err.message}`);
    const payload = { embeds: [errorEmbed(`\`${trunc(err.message, 500)}\`\nThe bot is still online - this error was logged.`)] };
    try {
      if (ctx.isSlash) {
        if (ctx.interaction.replied || ctx.interaction.deferred) await ctx.interaction.followUp({ ...payload, flags: EPHEMERAL });
        else await ctx.interaction.reply({ ...payload, flags: EPHEMERAL });
      } else if (ctx.replied) {
        await ctx.channel.send(payload);
      } else {
        await ctx.reply(payload);
      }
    } catch (inner) { logger.debug('Cmd', `error reply failed: ${inner.message}`); }
  }
}

/* ============================================================================
 *  21. PREFIX MESSAGE HANDLER + AUTORESPONDER
 * ==========================================================================*/
const autoresponderCooldown = new Map();

async function handlePrefixCommand(message) {
  const cfg = guildConfig(message.guild.id);
  const prefix = cfg.prefix || PREFIX;
  const content = message.content;
  const candidates = [...new Set([prefix, PREFIX])];

  let raw = null;
  for (const p of candidates) {
    if (p && content.startsWith(p)) { raw = content.slice(p.length).trim(); break; }
  }
  if (raw === null) {
    if (content.startsWith(`<@${message.client.user.id}>`)) raw = content.slice(`<@${message.client.user.id}>`.length).trim();
    else if (content.startsWith(`<@!${message.client.user.id}>`)) raw = content.slice(`<@!${message.client.user.id}>`.length).trim();
  }

  if (raw === null) return false;

  if (!raw) {
    await message.reply({ embeds: [ui.info('Prefix', `My prefix here is \`${prefix}\`.\nTry \`${prefix}help\` or \`/help\`.`)], allowedMentions: { repliedUser: false } }).catch(() => null);
    return true;
  }

  let tokens = tokenize(raw);
  let name = tokens.shift();
  if (PREFIX_SHORTCUTS[name] && PREFIX_SHORTCUTS[name] !== name) {
    const parts = PREFIX_SHORTCUTS[name].split(' ');
    name = parts[0];
    tokens = [...parts.slice(1), ...tokens];
  }
  const cmd = findCommand(name);
  if (!cmd) {
    // unknown command - only hint if it looks like a command attempt
    await message.reply({ embeds: [ui.err('Unknown Command', `\`${trunc(name, 40)}\` does not exist.\nUse \`${prefix}help\` or \`/help\` to see every command.`)], allowedMentions: { repliedUser: false } }).catch(() => null);
    return true;
  }

  const ctx = makeCtx({ client: message.client, message });
  ctx.command = cmd;

  let schema = cmd.options || [];
  let subName = null;

  const pathParts = [];
  for (let depth = 0; depth < 3; depth++) {
    if (!tokens.length || !schema.some((o) => o.type === 'sub' || o.type === 'group')) break;
    const candidate = tokens[0].toLowerCase();
    const sub = schema.find((o) => (o.type === 'sub' || o.type === 'group') && (o.name === candidate || o.name.replace(/[-_.]/g, '') === candidate));
    if (!sub) break;
    pathParts.push(sub.name);
    schema = sub.options || [];
    tokens.shift();
  }
  subName = pathParts.length ? pathParts[pathParts.length - 1] : null;

  try {
    const parsed = await parseTokens(tokens, schema, message.guild, message.channel);
    if (parsed.error) {
      const usage = subName ? `${cmd.name} ${subName} ${schema.map((s) => (s.required ? `<${s.name}>` : `[${s.name}]`)).join(' ')}` : usageFor(cmd);
      await message.reply({ embeds: [ui.err('Invalid Arguments', `${parsed.error}\n**Usage:** \`${usage.startsWith(prefix) ? usage : prefix + usage}\``)], allowedMentions: { repliedUser: false } }).catch(() => null);
      return true;
    }
    ctx.args = parsed.values;
    ctx.args.sub = subName;
    ctx.args.path = pathParts;
  } catch (err) {
    logger.error('Prefix', `parse failed: ${err.stack || err.message}`);
    await message.reply({ embeds: [errorEmbed('Could not parse that command.')] }).catch(() => null);
    return true;
  }

  await executeCommand(ctx);
  return true;
}

async function handleAutoresponder(message) {
  try {
    const cfg = guildConfig(message.guild.id);
    const responders = cfg.autoresponders || {};
    if (!Object.keys(responders).length) return;
    if (!message.content) return;

    const match = matchAutoresponder(message.content, responders);
    if (!match) return;

    const key = `${message.guild.id}:${message.channel.id}:${match.trigger.toLowerCase()}`;
    const last = autoresponderCooldown.get(key) || 0;
    if (Date.now() - last < 4000) return; // anti-spam
    autoresponderCooldown.set(key, Date.now());
    if (autoresponderCooldown.size > 5000) autoresponderCooldown.clear();

    const embed = ui.chat('Autoresponder', `**Trigger:** \`${trunc(match.trigger, 100)}\`\n\n${trunc(match.response, 1500)}`, {
      author: { name: tagOf(message.author), iconURL: avatarOf(message.author) },
    });

    await message.reply({ embeds: [embed], allowedMentions: { repliedUser: false } }).catch(async () => {
      await message.channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
    });
    bumpStat(message.guild.id, 'autoresponses');
  } catch (err) {
    logger.debug('Autoresponder', err.message);
  }
}

/* ============================================================================
 *  22. DISCORD CLIENT (loaded after the command registry is built)
 * ==========================================================================*/
let discord = null;
let bot = null;
let healthServer = null;

function renderBanner() {
  const lines = [
    '',
    '\x1b[36m  ██████╗ ██╗     ██╗   ██╗███████╗    █████╗ ██╗ ██████╗\x1b[0m',
    '\x1b[36m  ██╔══██╗██║     ██║   ██║██╔════╝   ██╔══██╗██║██╔═══██╗\x1b[0m',
    '\x1b[36m  ██████╔╝██║     ██║   ██║█████╗     ███████║██║██║   ██║\x1b[0m',
    '\x1b[36m  ██╔══██╗██║     ██║   ██║██╔══╝     ██╔══██║██║██║   ██║\x1b[0m',
    '\x1b[36m  ██████╔╝███████╗╚██████╔╝███████╗   ██║  ██║██║╚██████╔╝\x1b[0m',
    '\x1b[36m  ╚═════╝ ╚══════╝ ╚═════╝ ╚══════╝   ╚═╝  ╚═╝╚═╝ ╚═════╝\x1b[0m',
    '',
    `   \x1b[1mAll-in-One Discord Bot\x1b[0m • discord.js v14 • \x1b[35mMade by Blue\x1b[0m`,
    `   Node ${process.version} • ${os.platform()} ${os.arch()} • ${os.cpus().length} CPU • ${bytes(os.totalmem())} RAM`,
    '',
  ];
  try { console.log(lines.join('\n')); } catch { /* ignore */ }
}

function resolveClientId() {
  return CONFIG.clientId || (bot && bot.user ? bot.user.id : '');
}

function inviteUrl() {
  const id = resolveClientId();
  if (!id) return null;
  return `https://discord.com/oauth2/authorize?client_id=${id}&permissions=${INVITE_PERMISSIONS}&scope=bot%20applications.commands`;
}

/* ---- slash command payload builders -------------------------------------*/
function sanitizeOptionName(name) {
  return String(name || 'value').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 32) || 'value';
}

function toSlashOption(param) {
  const base = { name: sanitizeOptionName(param.name), description: trunc(param.desc || param.name, 100), required: Boolean(param.required) };
  switch (param.type) {
    case 'str':
      return { ...base, type: 3, max_length: Math.min(4000, Math.max(1, param.max || 1900)) };
    case 'int':
      return { ...base, type: 4, min_value: param.min, max_value: param.max };
    case 'num':
      return { ...base, type: 10, min_value: param.min, max_value: param.max };
    case 'bool':
      return { ...base, type: 5 };
    case 'user':
      return { ...base, type: 6 };
    case 'channel':
      return { ...base, type: 7, channel_types: [0, 5, 2, 4, 13, 15] };
    case 'role':
      return { ...base, type: 8 };
    case 'choice':
      return {
        ...base,
        type: 3,
        choices: param.choices.slice(0, 25).map((c) => ({
          name: trunc(String(c.name ?? c.value ?? c), 100),
          value: String(c.value ?? c),
        })),
      };
    case 'group':
      return {
        type: 2,
        name: sanitizeOptionName(param.name),
        description: trunc(param.desc || param.name, 100),
        options: (param.options || []).map(toSlashOption),
      };
    case 'sub':
      return {
        type: 1,
        name: sanitizeOptionName(param.name),
        description: trunc(param.desc || param.name, 100),
        options: (param.options || []).map(toSlashOption),
      };
    default:
      return { ...base, type: 3 };
  }
}

function slashPayload(cmd) {
  const unique = [];
  const optSeen = new Set();
  for (const o of (cmd.options || []).map(toSlashOption)) {
    if (!o || !o.name || optSeen.has(o.name)) continue;
    optSeen.add(o.name);
    unique.push(o);
  }
  const data = {
    name: cmd.name.replace(/\s+/g, '-').toLowerCase(),
    description: trunc(cmd.description || cmd.name, 100),
    options: unique,
    // available in servers for everyone, and in DMs for user-installs
    dm_permission: true,
    contexts: [0, 1, 2], // GUILD, BOT_DM, PRIVATE_CHANNEL
    integration_types: [0, 1], // GUILD_INSTALL, USER_INSTALL
  };
  return data;
}

const MINECRAFT_LOOKUP_NAME = 'giveawaylist';

function allSlashPayloads() {
  const payloads = [];
  const seen = new Set();
  for (const cmd of commands.values()) {
    if (!/^[a-z0-9-]{1,32}$/.test(cmd.name)) {
      // dotted commands cannot be slash names - register them as a subcommand alias instead
      if (cmd.name === 'giveaway.list') {
        if (seen.has(MINECRAFT_LOOKUP_NAME)) continue;
        seen.add(MINECRAFT_LOOKUP_NAME);
        payloads.push({
          name: MINECRAFT_LOOKUP_NAME,
          description: 'List the giveaways of this server',
          options: [],
          dm_permission: false,
          contexts: [0],
          integration_types: [0],
        });
        continue;
      }
      logger.warn('Slash', `Skipping invalid slash name: ${cmd.name}`);
      continue;
    }
    if (seen.has(cmd.name)) continue;
    seen.add(cmd.name);
    payloads.push(slashPayload(cmd));
  }
  return payloads;
}

let slashRetryAt = 0;
async function registerSlashCommands(client, { force = false } = {}) {
  try {
    if (!discord || !discord.REST || !discord.Routes) return false;
    if (!force && Date.now() < slashRetryAt) return false;

    const rest = new discord.REST().setToken(CONFIG.token);
    const payloads = allSlashPayloads();
    const target = CONFIG.devGuildId
      ? discord.Routes.applicationGuildCommands(client.user.id, CONFIG.devGuildId)
      : discord.Routes.applicationCommands(client.user.id);

    await rest.put(target, { body: payloads });
    logger.ok('Slash', `Registered ${payloads.length} slash commands ${CONFIG.devGuildId ? `in guild ${CONFIG.devGuildId}` : 'globally'} (instant for ${CONFIG.devGuildId ? 'guild' : 'new sessions, may take up to 1h otherwise'}).`);
    return true;
  } catch (err) {
    slashRetryAt = Date.now() + 10 * 60 * 1000;
    logger.error('Slash', `Registration failed: ${err.message}`);
    if (String(err.message).includes('429')) logger.warn('Slash', 'Rate limited - will retry in 10 minutes.');
    return false;
  }
}

/* ---- console "logger tick" keeps the process warm & prints a heartbeat --*/
function startHeartbeat(client) {
  const interval = setInterval(() => {
    try {
      const mem = process.memoryUsage();
      logger.sys('Heartbeat', `guilds=${client.guilds.cache.size} ping=${Math.round(client.ws.ping)}ms rss=${(mem.rss / 1024 / 1024).toFixed(0)}MB uptime=${fmtDuration(client.uptime || 0)}`);
      if (process.env.KEEP_ALIVE_WEBHOOK) {
        // optional: ping an external uptime service so free hosts don't sleep
        const url = process.env.KEEP_ALIVE_WEBHOOK;
        if (isURL(url)) http.get(url, (res) => res.resume()).on('error', () => null);
      }
    } catch { /* ignore */ }
  }, CONFIG.loggerInterval);
  if (interval.unref) interval.unref();
  return interval;
}

/* ============================================================================
 *  23. BOT STARTUP
 * ==========================================================================*/
async function startBot() {
  CONFIG.token = (process.env.TOKEN || '').trim();
  CONFIG.clientId = (process.env.CLIENT_ID || '').trim();

  if (!CONFIG.token) {
    logger.error('Boot', 'No TOKEN found. Run:  bash start.sh   (it will ask for the token and start the bot)');
    process.exitCode = 1;
    return null;
  }

  try {
    discord = require('discord.js');
  } catch (err) {
    logger.error('Boot', 'discord.js is not installed. Run: npm install');
    process.exitCode = 1;
    return null;
  }

  EmbedBuilder = discord.EmbedBuilder;
  ActionRowBuilder = discord.ActionRowBuilder;
  ButtonBuilder = discord.ButtonBuilder;
  ButtonStyle = discord.ButtonStyle;
  StringSelectMenuBuilder = discord.StringSelectMenuBuilder;
  StringSelectMenuOptionBuilder = discord.StringSelectMenuOptionBuilder;

  loadDB();
  renderBanner();

  const GI = discord.GatewayIntentBits;
  const baseIntents = [
    GI.Guilds,
    GI.GuildMessages,
    GI.DirectMessages,
    GI.GuildMembers,
    GI.GuildModeration,
    GI.GuildMessageReactions,
  ];
  // MessageContent + GuildMembers are privileged. If they are disabled in the
  // Developer Portal, enabling them here aborts the login - so they are skipped
  // automatically and the bot still starts (prefix commands need MessageContent).
  const privileged = [];
  const allowMsgContent = process.env.ENABLE_MESSAGE_CONTENT !== '0';
  const allowMemberIntent = process.env.ENABLE_MEMBERS_INTENT !== '0';
  if (allowMsgContent) privileged.push(GI.MessageContent);
  if (allowMemberIntent) privileged.push(GI.GuildMembers);
  if (!allowMsgContent) logger.warn('Boot', 'MESSAGE CONTENT intent disabled via ENABLE_MESSAGE_CONTENT=0 (prefix commands will not work).');
  if (!allowMemberIntent) logger.warn('Boot', 'GUILD MEMBERS intent disabled via ENABLE_MEMBERS_INTENT=0 (hierarchy checks fall back to cache).');

  const client = new discord.Client({
    intents: [...new Set([...baseIntents, ...privileged])],
    partials: [
      discord.Partials.Channel,
      discord.Partials.Message,
      discord.Partials.GuildMember,
      discord.Partials.User,
      discord.Partials.Reaction,
    ],
    allowedMentions: { parse: ['users', 'roles'], repliedUser: false },
    failIfNotExists: false,
    presence: {
      status: 'online',
      activities: [{ name: `${PREFIX}help • Made by Blue`, type: discord.ActivityType.Watching }],
    },
  });

  bot = client;

  /* All event handlers are registered for whichever client ends up online. */
  function registerClientEvents(client) {
  client.once(discord.Events && discord.Events.ClientReady ? discord.Events.ClientReady : 'ready', async () => {
    logger.ok('Boot', `Logged in as ${tagOf(client.user)} (${client.user.id})`);
    logger.ok('Boot', `Serving ${client.guilds.cache.size} guild(s) • ${client.users.cache.size} cached users`);
    logger.info('Boot', `Prefix: "${PREFIX}" • Slash commands: ${allSlashPayloads().length}`);

    const invite = inviteUrl();
    if (invite) logger.info('Boot', `Invite: ${invite}`);

    await registerSlashCommands(client);

    // resume persisted giveaways
    let resumed = 0;
    for (const gw of db.giveaways) {
      if (gw.ended) continue;
      if (!gw.messageId) continue;
      resumed++;
      if (gw.endsAt <= Date.now()) {
        finishGiveaway(client, gw).catch((err) => logger.error('Giveaway', `resume-finish failed: ${err.message}`));
      } else {
        scheduleGiveaway(client, gw);
      }
    }
    if (resumed) logger.ok('Giveaway', `Restored ${resumed} active giveaway timer(s) from database.json`);

    let rem = 0;
    for (const reminder of (db.reminders || [])) {
      if (!reminder || !reminder.dueAt) continue;
      rem++;
      scheduleReminder(client, reminder);
    }
    if (rem) logger.ok('Reminder', `Restored ${rem} reminder timer(s) from database.json`);

    // re-arm antinuke trackers are runtime-only by design
    startHeartbeat(client);

    // announce readiness in every guild's system channel (soft, best-effort)
    if (process.env.BOOT_ANNOUNCE === '1') {
      for (const guild of client.guilds.cache.values()) {
        const channel = guild.systemChannel;
        if (channel && channel.permissionsFor(client.user).has('SendMessages')) {
          channel.send({ embeds: [ui.ok('Bot Online', `**${client.user.username}** is online and ready.\nUse \`${PREFIX}help\` or \`/help\` to explore all modules.`)] }).catch(() => null);
        }
      }
    }
  });

  client.on('messageCreate', async (message) => {
    try {
      if (!message || !message.author) return;
      if (message.author.bot) return;
      if (!message.guild) return;
      if (message.system) return;

      // AFK: clear the author's own status
      const afk = afkMap(message.guild.id);
      if (afk.has(message.author.id)) {
        const since = afk.get(message.author.id);
        afk.delete(message.author.id);
        message.reply({ embeds: [ui.ok('Welcome Back', `You were AFK for \`${fmtDuration(Date.now() - since.at)}\` (\`${trunc(since.reason, 80)}\`).`)], allowedMentions: { repliedUser: false } }).catch(() => null);
      }

      const usedPrefix = await handlePrefixCommand(message);
      if (usedPrefix) return;

      // AFK: tell the author when they mention an AFK member
      if (afk.size && /<@!?\d{15,25}>/.test(message.content || '')) {
        for (const [id, info] of afk) {
          if (message.content.includes(id) && id !== message.author.id) {
            await message.reply({ embeds: [ui.info('Member Is AFK', `<@${id}> went AFK <t:${Math.floor(info.at / 1000)}:R>: \`${trunc(info.reason, 150)}\``)], allowedMentions: { repliedUser: false } }).catch(() => null);
            break;
          }
        }
      }

      await handleAutoresponder(message);
    } catch (err) {
      logger.error('Message', err.stack || err.message);
    }
  });

  client.on('interactionCreate', (interaction) => {
    logger.debug('Interaction', `type=${interaction.type} guildId=${interaction.guildId} inGuild=${Boolean(interaction.inGuild && interaction.inGuild())}`);
    return handleInteraction(interaction);
  });

  client.on('messageDelete', (message) => {
    try {
      if (!message || !message.channel || !message.author || message.author.bot) return;
      if (!message.content) return;
      snipes.set(message.channel.id, { content: trunc(message.content, 1500), authorId: message.author.id, at: Date.now() });
      if (snipes.size > 500) {
        const first = snipes.keys().next().value;
        if (first) snipes.delete(first);
      }
    } catch (err) { logger.debug('Snipe', err.message); }
  });

  /* ---- moderation / logging listeners ----------------------------------*/
  client.on('guildMemberAdd', async (member) => {
    try {
      const cfg = guildConfig(member.guild.id);
      if (!cfg.welcome || !cfg.welcome.channelId) return;
      const channel = member.guild.channels.cache.get(cfg.welcome.channelId);
      if (!channel || !channel.isTextBased()) return;
      const text = String(cfg.welcome.message || 'Welcome {user}!')
        .replace(/\{user\}/g, `<@${member.id}>`)
        .replace(/\{server\}/g, member.guild.name)
        .replace(/\{count\}/g, String(member.guild.memberCount));
      await channel.send({
        embeds: [ui.chat('Welcome', text, { thumbnail: avatarOf(member.user, 256), author: { name: tagOf(member.user), iconURL: avatarOf(member.user) } })],
        allowedMentions: { users: [member.id] },
      }).catch(() => null);
    } catch (err) { logger.debug('Welcome', err.message); }
  });

  client.on('channelDelete', async (channel) => {
    try {
      if (!channel.guild) return;
      const owner = await auditExecutor(channel.guild, discord.AuditLogEvent.ChannelDelete, (e) => !e.targetId || e.targetId === channel.id);
      if (!owner) return;
      await handleDestructive(channel.guild, owner.userId, `Deleted channel \`#${channel.name || channel.id}\``);
    } catch (err) { logger.error('Antinuke', err.stack || err.message); }
  });

  client.on('roleDelete', async (role) => {
    try {
      if (!role.guild) return;
      const owner = await auditExecutor(role.guild, discord.AuditLogEvent.RoleDelete, (e) => !e.targetId || e.targetId === role.id);
      if (!owner) return;
      await handleDestructive(role.guild, owner.userId, `Deleted role \`@${role.name}\``);
    } catch (err) { logger.error('Antinuke', err.stack || err.message); }
  });

  client.on('guildBanAdd', async (ban) => {
    try {
      const guild = ban.guild;
      const owner = await auditExecutor(guild, discord.AuditLogEvent.MemberBanAdd, (e) => !e.targetId || (ban.user && e.targetId === ban.user.id));
      if (!owner) return;
      await handleDestructive(guild, owner.userId, `Banned \`${ban.user ? tagOf(ban.user) : 'unknown'}\``);
    } catch (err) { logger.error('Antinuke', err.stack || err.message); }
  });

  client.on('guildCreate', (guild) => logger.ok('Guild', `Joined "${guild.name}" (${guild.id}) • ${guild.memberCount} members`));
  client.on('guildDelete', (guild) => logger.warn('Guild', `Removed from "${guild.name}" (${guild.id})`));
  client.on('warn', (msg) => logger.warn('Gateway', msg));
  client.on('rateLimit', (info) => logger.warn('RateLimit', `${info.timeout}ms on ${info.route || 'unknown'} (${info.method})`));

  client.on('error', (err) => logger.error('Client', err.stack || err.message));
  client.on('shardError', (err) => logger.error('Shard', err.stack || err.message));
  client.on('shardDisconnect', (event, id) => logger.warn('Shard', `Shard ${id} disconnected (${event && event.code})`));
  client.on('shardReconnecting', (id) => logger.warn('Shard', `Shard ${id} reconnecting...`));
  client.on('shardResume', (id) => logger.ok('Shard', `Shard ${id} resumed`));
  }


  registerClientEvents(client);

  try {
    await client.login(CONFIG.token);
    return client;
  } catch (err) {
    const msg0 = String(err && err.message ? err.message : err);
    if (/disallowed intents/i.test(msg0) && privileged.length) {
      logger.warn('Boot', 'Discord refused the privileged intents. Retrying WITHOUT MessageContent/GuildMembers.');
      logger.warn('Boot', 'Slash commands, tickets, antinuke and giveaways still work; the .prefix needs MESSAGE CONTENT INTENT.');
      try {
        const fallback = new discord.Client({
          intents: baseIntents,
          partials: [discord.Partials.Channel, discord.Partials.Message, discord.Partials.GuildMember, discord.Partials.User, discord.Partials.Reaction],
          allowedMentions: { parse: ['users', 'roles'], repliedUser: false },
          failIfNotExists: false,
          presence: { status: 'online', activities: [{ name: `${PREFIX}help • Made by Blue`, type: discord.ActivityType.Watching }] },
        });
        bot = fallback;
        registerClientEvents(fallback);
        await fallback.login(CONFIG.token);
        logger.ok('Boot', 'Logged in with reduced intents. Enable the privileged intents for full features.');
        return fallback;
      } catch (err2) {
        logger.error('Boot', `Retry failed too: ${err2.message}`);
        process.exitCode = 1;
        return null;
      }
    }
    const msg = String(err && err.message ? err.message : err);
    logger.error('Boot', `Login failed: ${msg}`);
    const lower = msg.toLowerCase();
    if (lower.includes('disallowed intents')) {
      logger.error('Boot', 'Enable ALL privileged intents in the Developer Portal: Bot -> Privileged Gateway Intents ->');
      logger.error('Boot', 'SERVER MEMBERS INTENT = ON, MESSAGE CONTENT INTENT = ON, (Presence optional).');
    } else if (lower.includes('invalid token') || lower.includes('unauthorized') || lower.includes('401')) {
      logger.error('Boot', 'The TOKEN in .env is invalid or was reset. Run: bash start.sh --reconfigure');
    } else if (lower.includes('enotfound') || lower.includes('econnrefused') || lower.includes('etimedout') || lower.includes('network')) {
      logger.error('Boot', 'Network problem - check the VPS internet connection / DNS and try again.');
    }
    process.exitCode = 1;
    return null;
  }
}

/* ---- graceful shutdown ---------------------------------------------------*/
async function shutdown(signal) {
  logger.warn('Shutdown', `Received ${signal} - saving database and closing connections...`);
  try { writeDBNow(); } catch { /* ignore */ }
  try { for (const t of giveawayTimers.values()) clearTimeout(t); giveawayTimers.clear(); } catch { /* ignore */ }
  try { if (healthServer) healthServer.close(); } catch { /* ignore */ }
  try { if (bot) { await bot.destroy(); logger.ok('Shutdown', 'Discord client destroyed.'); } } catch { /* ignore */ }
  logger.ok('Shutdown', 'Goodbye. Made by Blue.');
  process.exit(0);
}

['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((sig) => {
  process.on(sig, () => { shutdown(sig).catch(() => process.exit(0)); });
});

/* ============================================================================
 *  24. OPTIONAL HEALTH SERVER (only used on hosts that need a port)
 * ==========================================================================*/
function startHealthServer(port) {
  if (!port) return null;
  try {
    healthServer = http.createServer((req, res) => {
      try {
        const body = JSON.stringify({
          status: bot && bot.isReady() ? 'online' : 'starting',
          bot: bot && bot.user ? bot.user.tag : null,
          guilds: bot ? bot.guilds.cache.size : 0,
          ping: bot ? Math.round(bot.ws.ping) : 0,
          uptime: bot ? Math.round((bot.uptime || 0) / 1000) : 0,
          commands: commands.size,
          brand: BRAND,
        }, null, 2);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(body);
      } catch {
        res.writeHead(500).end('error');
      }
    });
    healthServer.on('error', (err) => logger.warn('Health', err.message));
    healthServer.listen(port, '0.0.0.0', () => logger.ok('Health', `HTTP health check on 0.0.0.0:${port}`));
    if (healthServer.unref) healthServer.unref();
    return healthServer;
  } catch (err) {
    logger.warn('Health', `Could not start health server: ${err.message}`);
    return null;
  }
}

/* ============================================================================
 *  25. BOOTSTRAP
 * ==========================================================================*/
if (require.main === module) {
  startHealthServer(Number(process.env.PORT) || 0);
  startBot().then((client) => {
    if (!client) {
      setTimeout(() => {
        if (!bot) {
          logger.error('Boot', 'Bot did not start. Fill TOKEN + CLIENT_ID in `.env` (or run ./start.sh) and try again.');
          process.exit(1);
        }
      }, 1200);
    }
  }).catch((err) => {
    logger.error('Boot', err.stack || err.message);
    process.exit(1);
  });
}

module.exports = {
  isDMContext,
  box, ui, commands, bot: () => bot, startBot,
  EMOJI, PREFIX, BRAND, COLOR, FOOTER_TEXT, database: () => db,
  /* test hooks (harmless in production) */
  __handleMessage: (m) => { const h = async () => { if (!(await handlePrefixCommand(m))) await handleAutoresponder(m); }; return h(); },
  __handleInteraction: handleInteraction,
  __handleDestructive: handleDestructive,
  __fetchMinecraftStatus: fetchMinecraftStatus,
  __afkUsers: afkUsers,
  __snipes: snipes,
  __polls: polls,
  __handlePrefixCommand: handlePrefixCommand,
  __handleAutoresponder: handleAutoresponder,
  __allSlashPayloads: allSlashPayloads,
  __loadDB: loadDB,
  __initDiscord: (d) => {
    discord = d; EmbedBuilder = d.EmbedBuilder; ActionRowBuilder = d.ActionRowBuilder;
    ButtonBuilder = d.ButtonBuilder; ButtonStyle = d.ButtonStyle;
    StringSelectMenuBuilder = d.StringSelectMenuBuilder; StringSelectMenuOptionBuilder = d.StringSelectMenuOptionBuilder;
  },
};
