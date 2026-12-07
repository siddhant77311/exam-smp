/* Local smoke-test harness (not part of the 3 deliverable files).
 * Boots the bot without logging in, then runs every command against
 * lightweight Discord mocks to catch runtime errors. */
'use strict';

process.env.NO_LOG_FILE = '1';
process.env.TOKEN = 'TEST_FAKE_TOKEN';
process.env.CLIENT_ID = '123456789012345678';
process.env.EMOJI_CHAT = '<:rosechat:123456789012345678>';
process.env.EMOJI_GAVEL = '<:rosegavel:123456789012345679>';
process.env.EMOJI_ADMIN = '<:roseadmin:123456789012345680>';
process.env.EMOJI_TICKET = '<:fev_ticket:123456789012345681>';

const path = require('path');
const fs = require('fs');

// keep the real .env (with an empty TOKEN) from interfering with the fake env
try {
  const dotenvPath = require.resolve('dotenv', { paths: [path.join(__dirname, '..')] });
  require.cache[dotenvPath] = {
    id: dotenvPath, filename: dotenvPath, loaded: true, children: [], paths: [],
    exports: { config: () => ({ parsed: {} }), parse: () => ({}) },
  };
} catch { /* ignore */ }
const djs = require('discord.js');
const botPath = path.join(__dirname, '..', 'index.js');

// clean db
for (const f of ['database.json', 'database.json.tmp']) {
  try { fs.unlinkSync(path.join(__dirname, '..', f)); } catch {}
}

process.env.DATABASE_PATH_OVERRIDE = path.join(__dirname, '..', 'database.json');
const bot = require(botPath);
const { Collection, EmbedBuilder } = djs;

const captured = [];
function capture(where, payload) {
  const norm = Array.isArray(payload?.embeds) ? payload.embeds : payload?.embeds ? [payload.embeds] : [];
  const jsons = norm.map((e) => (e.toJSON ? e.toJSON() : e));
  captured.push({
    where,
    embeds: norm.map(String),
    components: payload?.components || [],
    desc: jsons.map((j) => j.description || '').join('|'),
    fields: jsons.flatMap((j) => (j.fields || []).map((f) => `${f.name}: ${f.value}`)),
  });
  // validate every embed: colour + footer
  for (const e of norm) {
    const json = e.toJSON ? e.toJSON() : e;
    if (json.color !== 0x2b2d31) throw new Error(`${where}: embed color is ${json.color}, expected 0x2b2d31`);
    if (!json.footer || json.footer.text !== 'Made by Blue') {
      throw new Error(`${where}: missing "Made by Blue" footer -> ${JSON.stringify(json.footer)}`);
    }
    if (json.description && json.description.length > 4096) throw new Error(`${where}: description too long`);
    for (const f of json.fields || []) {
      if (f.value.length > 1024) throw new Error(`${where}: field value too long`);
      if (f.name.length > 256) throw new Error(`${where}: field name too long`);
    }
  }
}

/* ---------------- mocks ---------------- */
const BOT_ID = '999999999999999999';
const client = {
  user: { id: BOT_ID, tag: 'BlueBot#0001', username: 'BlueBot', displayAvatarURL: () => 'https://cdn.discordapp.com/x.png', bot: true },
  ws: { ping: 42 },
  uptime: 90000,
  guilds: { cache: new Collection() },
  users: { cache: new Collection(), fetch: async (id) => ({ id, tag: `user${id}`, username: `user${id}`, bot: false, send: async (p) => capture('dm', p), displayAvatarURL: () => 'https://cdn/x.png' }) },
  channels: { cache: new Collection(), fetch: async () => null },
};

const guildId = '111111111111111111';
const everyoneRole = { id: guildId, name: '@everyone', position: 0 };
const staffRole = { id: '222222222222222222', name: 'Staff', position: 3 };
const modRole = { id: '333333333333333333', name: 'Mod', position: 4 };

function makeMember(id, { perms = [], top = 5, bot = false } = {}) {
  const member = {
    id,
    user: { id, tag: `user${id}#0001`, username: `user${id}`, bot, displayAvatarURL: () => 'https://cdn/x.png', createdTimestamp: Date.now() - 86400000 },
    roles: { highest: { position: top, id: '555', name: 'Top' }, cache: new Collection([[staffRole.id, staffRole]]) },
    permissions: { has: (p) => perms.includes(p) || perms.includes('Administrator') },
    bannable: true, kickable: true, moderatable: true,
    kick: async () => true,
    timeout: async () => true,
    joinedTimestamp: Date.now() - 3600000,
    nickname: null,
  };
  return member;
}

const allPerms = ['Administrator', 'BanMembers', 'KickMembers', 'ModerateMembers', 'ManageMessages', 'ManageChannels', 'ManageGuild', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory', 'ManageRoles', 'ViewAuditLog'];

const owner = makeMember('777777777777777777', { perms: allPerms, top: 10 });
const author = makeMember('444444444444444444', { perms: allPerms, top: 9 });
const target = makeMember('666666666666666666', { perms: [], top: 1 });

const textChannel = {
  id: '888888888888888888',
  name: 'general',
  type: 0,
  isTextBased: () => true,
  permissionOverwrites: { cache: new Collection(), edit: async () => true },
  messages: {
    fetch: async () => ({ id: '1234567890123456789', edit: async (p) => { capture('msg.edit', p); return true; }, delete: async () => true }),
    cache: new Collection(),
  },
  bulkDelete: async (n) => ({ size: n }),
  send: async (p) => { capture('channel.send', p); return makeSent(p); },
  setTopic: async () => true,
  delete: async () => true,
  permissionsFor: () => ({ has: () => true }),
  guild: null,
};

function makeSent(payload) {
  const sent = {
    id: String(Math.floor(Math.random() * 1e17 + 1e16)),
    url: 'https://discord.com/channels/1/2/3',
    payload,
    edit: async (p) => { capture('sent.edit', p); return sent; },
    delete: async () => true,
    createMessageComponentCollector: () => ({ on: () => null }),
  };
  sent.channel = { messages: { fetch: async () => sent } };
  return sent;
}

const guild = {
  id: guildId,
  name: 'Test Server',
  ownerId: owner.id,
  memberCount: 42,
  createdTimestamp: Date.now() - 1e9,
  premiumSubscriptionCount: 3,
  iconURL: () => 'https://cdn/x.png',
  systemChannel: null,
  roles: { everyone: everyoneRole, cache: new Collection([[guildId, everyoneRole], [staffRole.id, staffRole], [modRole.id, modRole]]), fetch: async () => null },
  channels: {
    cache: new Collection([[textChannel.id, textChannel]]),
    fetch: async () => textChannel,
    create: async (opts) => {
      capture('channels.create', { embeds: [new EmbedBuilder().setColor(0x2b2d31).setFooter({ text: 'Made by Blue' }).setDescription('created')] });
      return { ...textChannel, id: '121212121212121212', name: opts.name, setTopic: async () => true };
    },
  },
  members: {
    cache: new Collection([[author.id, author], [target.id, target], [owner.id, owner], [BOT_ID, makeMember(BOT_ID, { perms: allPerms, top: 20, bot: true })]]),
    me: makeMember(BOT_ID, { perms: allPerms, top: 20, bot: true }),
    fetch: async (id) => makeMember(id, { perms: [], top: 1 }),
  },
  bans: { create: async () => true },
  fetchAuditLogs: async () => ({ entries: new Collection() }),
  client,
};
textChannel.guild = guild;
client.guilds.cache.set(guildId, guild);

function memberRef(id) {
  if (id === author.id) return author;
  if (id === target.id) return target;
  if (id === owner.id) return owner;
  return makeMember(id, { perms: [], top: 1 });
}

class FakeMessage {
  constructor(content) {
    this.content = content;
    this.id = '101010101010101010';
    this.guild = guild;
    this.channel = textChannel;
    this.author = author;
    this.member = author;
    this.client = client;
    this.embeds = [];
    this.system = false;
    this.replies = [];
  }
  async reply(payload) { capture('message.reply', payload); this.replies.push(payload); return makeSent(payload); }
}

/* ---------------- runner ---------------- */
const results = [];
let mark = 0;
const reset = () => { captured.length = 0; mark = 0; };
function callText() {
  const slice = captured.slice(mark);
  mark = captured.length;
  return JSON.stringify(slice);
}
async function runPrefix(line) {
  const msg = new FakeMessage(line);
  try {
    await bot.__handleMessage(msg);
    return { ok: true, replies: msg.replies.length, text: callText() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function runSlash(cmdName, options = [], parent = null, sim = {}) {
  // wrap mentions/ids the way discord.js resolves them
  const flat = options.map(([name, value, type]) => {
    const raw = String(value);
    if (type === 6) return { name, value: raw.replace(/[<>@!]/g, ''), type };
    if (type === 7) return { name, value: raw.replace(/[<>#]/g, ''), type };
    if (type === 8) return { name, value: raw.replace(/[<>&@]/g, ''), type };
    return { name, value, type: type ?? 3 };
  });
  // build nested subcommand groups out of "ip set" style paths
  let data = flat;
  if (parent) {
    const parts = String(parent).split(' ');
    for (let i = parts.length - 1; i >= 0; i--) {
      data = [{ name: parts[i], type: 1, options: data }];
    }
  }
  const interaction = {
    commandName: cmdName,
    guild: sim.noGuild ? undefined : guild,
    guildId: sim.dm ? undefined : guildId,
    inGuild: () => !sim.dm,
    channel: sim.noGuild ? undefined : textChannel,
    channelId: sim.noGuild ? undefined : textChannel.id,
    user: author,
    member: sim.noMember ? undefined : author,
    client,
    replied: false, deferred: false,
    options: { data },
    isChatInputCommand: () => true,
    deferReply: async () => { interaction.deferred = true; return true; },
    reply: async (p) => { capture('interaction.reply', p); interaction.replied = true; return makeSent(p); },
    editReply: async (p) => { capture('interaction.editReply', p); interaction.replied = true; return makeSent(p); },
    followUp: async (p) => { capture('interaction.followUp', p); return makeSent(p); },
  };
  try {
    await bot.__handleInteraction(interaction);
    return { ok: true, replied: interaction.replied, text: callText() };
  } catch (err) {
    return { ok: false, error: err.stack };
  }
}

async function runButton(customId) {
  const interaction = {
    customId, guild, guildId, channel: textChannel, channelId: '888888888888888888',
    user: author, member: author, client, message: { id: '1', embeds: [], edit: async (p) => capture('btn.msg.edit', p) },
    replied: false,
    isButton: () => true, isChatInputCommand: () => false, isStringSelectMenu: () => false,
    reply: async (p) => { capture('button.reply', p); interaction.replied = true; return makeSent(p); },
    update: async (p) => { capture('button.update', p); return true; },
    followUp: async (p) => { capture('button.followUp', p); return makeSent(p); },
  };
  try {
    await bot.__handleInteraction(interaction);
    return { ok: true, text: callText() };
  } catch (err) { return { ok: false, error: err.stack }; }
}

module.exports = {
  FakeMessage, reset,
  bot, captured, runPrefix, runSlash, runButton, guild, textChannel, author, target, owner, client, guildId,
  check: (name, res, opts = {}) => {
    const text = res.text || '';
    if (res.ok && opts.mustNotContain) {
      for (const bad of opts.mustNotContain) {
        if (text.includes(bad)) res = { ok: false, error: `reply contained forbidden text "${bad}" -> ${text.slice(0, 220)}` };
      }
    }
    if (res.ok && opts.mustContain) {
      for (const good of opts.mustContain) {
        if (!text.includes(good)) res = { ok: false, error: `reply missing expected text "${good}" -> ${text.slice(0, 220)}` };
      }
    }
    results.push({ name, ...res });
    const flag = res.ok ? 'PASS' : 'FAIL';
    console.log(`[${flag}] ${name}${res.error ? ` -> ${res.error}` : ''}`);
    return res.ok;
  },
  summary: () => results,
};
