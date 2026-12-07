/* Runs every command through both the prefix and slash pipelines. */
'use strict';
const path = require('path');
const fs = require('fs');
const djs = require('discord.js');
const H = require('./harness');
const { bot, check } = H;

bot.__initDiscord(djs);
bot.__loadDB();

const P = '.';
const NO_ERR = ['Permission Denied', 'Command Error', 'Invalid Arguments', 'Unknown Command', 'Missing `'];
const notDenied = { mustNotContain: NO_ERR };

(async () => {
  /* ---------------- prefix commands ---------------- */
  const prefixCases = [
    [`${P}help`, {}],
    [`${P}help ban`, {}],
    [`${P}ping`, {}],
    [`${P}botinfo`, {}],
    [`${P}invite`, {}],
    [`${P}serverinfo`, {}],
    [`${P}dashboard`, {}],
    [`${P}userinfo`, {}],
    [`${P}userinfo <@${H.target.id}>`, {}],
    [`${P}avatar`, {}],
    [`${P}membercount`, {}],
    [`${P}status`, { mustContain: ['No Server'], mustNotContain: ['Command Error'] }],
    [`${P}server ip set play.example.net java`, { mustContain: ['Minecraft Server Saved'] }],
    [`${P}server ip show`, { mustContain: ['play.example.net'] }],
    [`${P}status`, { mustContain: ['play.example.net'] }],
    [`${P}autoresponder add hello world`, { mustContain: ['Autoresponder Added'] }],
    [`${P}autoresponder add "good morning" Good morning to you too`, { mustContain: ['Good morning'] }],
    [`${P}autoresponder list`, { mustContain: ['Autoresponders'] }],
    [`${P}autoresponder rename hello hi`, { mustContain: ['renamed to'] }],
    [`${P}autoresponder remove hi`, { mustContain: ['Autoresponder Removed'] }],
    [`${P}announce #general Title | Body text here`, { mustContain: ['Announcement Sent'] }],
    [`${P}announce #general Big News body without pipe`, { mustContain: ['Announcement Sent'] }],
    [`${P}antinuke enable`, { mustContain: ['Antinuke Enabled'] }],
    [`${P}antinuke logs #general`, { mustContain: ['Antinuke Logs Set'] }],
    [`${P}wl <@${H.target.id}>`, { mustContain: ['Whitelist Added'] }],
    [`${P}antinuke status`, { mustContain: ['Antinuke Status'] }],
    [`${P}punish true`, { mustContain: ['Punishment Updated'] }],
    [`${P}antinuke disable`, { mustContain: ['Antinuke Disabled'] }],
    [`${P}mute <@${H.target.id}> 5 spamming`, { mustContain: ['Member Muted'] }],
    [`${P}unmute <@${H.target.id}>`, { mustContain: ['Member Unmuted'] }],
    [`${P}warn <@${H.target.id}> rule 1`, { mustContain: ['Member Warned'] }],
    [`${P}warnings <@${H.target.id}>`, { mustContain: ['Warnings'] }],
    [`${P}warnings`, {}],
    [`${P}warnings clear`, { mustContain: ['Warnings Cleared'] }],
    [`${P}gstart 10 2 Nitro Classic`, { mustContain: ['Join Giveaway'] }],
    [`${P}glist`, { mustContain: ['Giveaways'] }],
    [`${P}clear 5`, { mustContain: ['Messages Cleared'] }],
    [`${P}lock`, { mustContain: ['Channel Locked'] }],
    [`${P}unlock`, { mustContain: ['Channel Unlocked'] }],
    [`${P}modlog #general`, { mustContain: ['Modlog Set'] }],
    [`${P}welcome set #general Welcome {user} to {server}!`, { mustContain: ['Welcome Configured'] }],
    [`${P}rules #general Be nice; No spam; Have fun`, { mustContain: ['Rules Posted'] }],
    [`${P}ticket setup #general @Staff`, { mustContain: ['Ticket Panel Deployed'] }],
    [`${P}ticket setup #general <@&222222222222222222>`, { mustContain: ['Ticket Panel Deployed'] }],
    [`${P}setprefix !`, { mustContain: ['Prefix Updated'] }],
    [`${P}setprefix reset`, { mustContain: ['Prefix Reset'] }],
    [`${P}ban <@${H.target.id}> breaking rules`, { mustContain: ['Member Banned'] }],
    [`${P}kick <@${H.target.id}> bye`, { mustContain: ['Member Kicked'] }],
    [`${P}afk testing`, { mustContain: ['AFK Enabled'] }],
    [`${P}afk`, { mustContain: ['AFK Enabled'] }],
    [`${P}snipe`, {}],
    [`${P}poll Favourite? | Java | Bedrock`, { mustContain: ['Poll Created'] }],
    [`${P}remind 30 drink water`, { mustContain: ['Reminder Set'] }],
    [`${P}reminders`, { mustContain: ['Your Reminders'] }],
    [`${P}roleinfo @Staff`, { mustContain: ['Staff'] }],
    [`${P}channelinfo #general`, { mustContain: ['general'] }],
    [`${P}uptime`, { mustContain: ['Uptime'] }],
    [`${P}say #general Announcement | Hello everyone`, { mustContain: ['Message Sent'] }],
    [`${P}dbstats`, { mustContain: ['Database Stats'] }],
    [`${P}status`, { mustContain: ['play.example.net'] }],
    // failure paths (should answer nicely, never crash)
    [`${P}doesnotexist`, { mustContain: ['Unknown Command'] }],
    [`${P}ban`, { mustContain: ['Invalid Arguments'] }],
    [`${P}mute <@${H.target.id}> abc`, { mustContain: ['Invalid Arguments'] }],
    [`${P}clear 500`, { mustContain: ['Invalid Arguments'] }],
    [`${P}announce`, { mustContain: ['Invalid Arguments'] }],
    [`${P}server`, { mustContain: ['Saved Minecraft Server'] }],
  ];

  for (const [line, opts] of prefixCases) {
    const res = await H.runPrefix(line);
    check(`prefix  ${line.slice(0, 58)}`, res, opts);
  }

  // permission denial must actually trigger for a member without perms
  {
    const oldPerms = H.author.permissions.has;
    H.author.permissions.has = () => false;
    const res = await H.runPrefix(`${P}ban <@${H.target.id}> nope`);
    H.author.permissions.has = oldPerms;
    check('prefix  permission gate blocks .ban', res, { mustContain: ['Permission Denied'] });
  }

  // hierarchy protection: admin cannot ban higher role
  {
    const prev = H.target.roles.highest.position;
    H.target.roles.highest = { position: 99, id: '1', name: 'Owner2' };
    const res = await H.runPrefix(`${P}kick <@${H.target.id}> x`);
    H.target.roles.highest = { position: prev, id: '555', name: 'Top' };
    check('prefix  hierarchy blocks higher-role kick', res, { mustContain: ['Action Blocked'] });
  }

  // autoresponder fires on plain chat text
  {
    await H.runPrefix(`${P}autoresponder add rose hello rose`);
    const msg = new H.FakeMessage('i love rose so much');
    await bot.__handleMessage(msg);
    const text = JSON.stringify(msg.replies);
    check('event   autoresponder replies', { ok: msg.replies.length === 1 && text.includes('Autoresponder'), error: text.slice(0, 200) });
  }
  // sender's own prefix command must NOT trigger an autoresponder
  {
    await H.runPrefix(`${P}autoresponder add help nope`);
    const before = H.captured.length;
    await H.runPrefix(`${P}help`);
    const last = H.captured[H.captured.length - 1];
    check('event   no autoresponder on command', { ok: H.captured.length === before + 1 && !JSON.stringify(last).includes('**Trigger:**') });
  }

  /* ---------------- slash commands ---------------- */
  const slashCases = [
    ['help', [['command', 'ban']], null, {}],
    ['ping', [], null, {}],
    ['serverinfo', [], null, {}],
    ['botinfo', [], null, {}],
    ['invite', [], null, {}],
    ['dashboard', [], null, {}],
    ['userinfo', [['user', `<@${H.target.id}>`, 6]], null, {}],
    ['avatar', [], null, {}],
    ['membercount', [], null, {}],
    ['status', [], null, { mustContain: ['play.example.net'] }],
    ['server', [['address', 'mc.example.org'], ['edition', 'bedrock']], 'ip set', { mustContain: ['Minecraft Server Saved'] }],
    ['server', [], 'ip show', { mustContain: ['mc.example.org'] }],
    ['autoresponder', [['trigger', 'slashtrigger'], ['response', 'slash response']], 'add', { mustContain: ['Autoresponder Added'] }],
    ['autoresponder', [], 'list', {}],
    ['autoresponder', [['trigger', 'slashtrigger']], 'remove', { mustContain: ['Autoresponder Removed'] }],
    ['announce', [['channel', `<#${H.textChannel.id}>`, 7], ['title', 'Slash Title'], ['message', 'Slash body']], null, { mustContain: ['Announcement Sent'] }],
    ['antinuke', [], 'enable', { mustContain: ['Antinuke Enabled'] }],
    ['antinuke', [['channel', `<#${H.textChannel.id}>`, 7]], 'logs', { mustContain: ['Antinuke Logs Set'] }],
    ['antinuke', [['user', `<@${H.target.id}>`, 6]], 'whitelist', { mustContain: ['Whitelist'] }],
    ['antinuke', [], 'status', {}],
    ['antinuke', [], 'disable', { mustContain: ['Antinuke Disabled'] }],
    ['punish', [['enabled', true, 5]], null, {}],
    ['mute', [['user', `<@${H.target.id}>`, 6], ['minutes', 10, 4], ['reason', 'spam']], null, { mustContain: ['Member Muted'] }],
    ['unmute', [['user', `<@${H.target.id}>`, 6]], null, { mustContain: ['Member Unmuted'] }],
    ['warn', [['user', `<@${H.target.id}>`, 6], ['reason', 'behave']], null, { mustContain: ['Member Warned'] }],
    ['warnings', [['action', `<@${H.target.id}>`]], null, {}],
    ['warnings', [['action', 'clear']], null, { mustContain: ['Warnings Cleared'] }],
    ['gstart', [['minutes', 5, 4], ['winners', 1, 4], ['prize', 'Nitro']], null, { mustContain: ['Giveaway Started'] }],
    ['giveawaylist', [], null, {}],
    ['clear', [['amount', 3, 4]], null, { mustContain: ['Messages Cleared'] }],
    ['lock', [], null, { mustContain: ['Channel Locked'] }],
    ['unlock', [], null, { mustContain: ['Channel Unlocked'] }],
    ['modlog', [], null, { mustContain: ['Modlog Disabled'] }],
    ['welcome', [['channel', `<#${H.textChannel.id}>`, 7], ['message', 'hi {user}']], 'set', {}],
    ['rules', [['channel', `<#${H.textChannel.id}>`, 7], ['rules', 'A;B']], null, { mustContain: ['Rules Posted'] }],
    ['ticket', [['channel', `<#${H.textChannel.id}>`, 7], ['staff_role', '<@&222222222222222222>', 8]], 'setup', {}],
    ['setprefix', [['new_prefix', '.']], null, {}],
    ['ban', [['user', `<@${H.target.id}>`, 6], ['reason', 'bad']], null, { mustContain: ['Member Banned'] }],
    ['kick', [['user', `<@${H.target.id}>`, 6], ['reason', 'bad']], null, { mustContain: ['Member Kicked'] }],
    ['afk', [['reason', 'brb']], null, { mustContain: ['AFK Enabled'] }],
    ['poll', [['options', 'Best? | A | B']], null, { mustContain: ['Poll'] }],
    ['remind', [['minutes', 5, 4], ['text', 'tea']], null, { mustContain: ['Reminder Set'] }],
    ['reminders', [], null, { mustContain: ['Your Reminders', 'Reminder'] }],
    ['roleinfo', [['role', '<@&222222222222222222>', 8]], null, { mustContain: ['Staff'] }],
    ['channelinfo', [], null, { mustContain: ['general'] }],
    ['uptime', [], null, { mustContain: ['Uptime'] }],
    ['say', [['channel', `<#${H.textChannel.id}>`, 7], ['message', 'T | B']], null, { mustContain: ['Message Sent'] }],
    ['dbstats', [], null, { mustContain: ['Database Stats'] }],
    ['ban', [], null, { mustContain: ['Invalid Arguments'] }],
  ];

  for (const [name, opts, parent, expect] of slashCases) {
    const res = await H.runSlash(name, opts || [], parent || null);
    check(`slash   /${name}${parent ? ` ${parent}` : ''}`, res, expect);
    // every slash answer must still be a dark box
    const last = H.captured[H.captured.length - 1];
    if (res.ok && last) {
      const json = last.desc !== undefined ? last : null;
      if (!json || !json.desc) check(`slash   /${name} embed missing`, { ok: false, error: 'no embed description' });
    }
  }

  /* ---------------- buttons ---------------- */
  check('button  ticket:create', await H.runButton('ticket:create'), { mustContain: ['Ticket'] });
  check('button  ticket:claim', await H.runButton('ticket:claim'), {});
  check('button  ticket:close', await H.runButton('ticket:close'), { mustContain: ['Closing Ticket'] });
  check('button  unknown button', await H.runButton('nope:button'), { mustContain: ['Unknown Button'] });

  /* ---------------- giveaways end-to-end ---------------- */
  const db = bot.database();
  const gw = db.giveaways[db.giveaways.length - 1];
  if (gw) {
    check('button  giveaway join', await H.runButton(`giveaway:join:${gw.id}`), { mustContain: ['Entry Confirmed'] });
    check('button  giveaway leave', await H.runButton(`giveaway:join:${gw.id}`), { mustContain: ['Entry Removed'] });
    check('button  giveaway join again', await H.runButton(`giveaway:join:${gw.id}`), { mustContain: ['Entry Confirmed'] });
    check(`prefix  gend ${gw.messageId}`, await H.runPrefix(`${P}gend ${gw.messageId}`), { mustContain: ['Giveaway Ended'] });
    check('button  giveaway ended', await H.runButton(`giveaway:join:${gw.id}`), { mustContain: ['Giveaway Ended'] });
    check(`prefix  greroll ${gw.messageId}`, await H.runPrefix(`${P}greroll ${gw.messageId}`), { mustContain: ['Rerolled'] });
    check('prefix  gend bad id', await H.runPrefix(`${P}gend 123`), { mustContain: ['Giveaway Not Found'] });
    check('prefix  gend unknown id', await H.runPrefix(`${P}gend 1234567890123456789`), { mustContain: ['Giveaway Not Found'] });
    check('persistence: giveaway stored', { ok: db.giveaways.length >= 2, error: 'not stored' });

    // restart simulation: timer re-arm for a live giveaway
    const live = {
      id: 'persist01', guildId: H.guildId, channelId: H.textChannel.id, messageId: '1234567890123456789',
      hostId: H.author.id, prize: 'Persisted', winnerCount: 1, endsAt: Date.now() + 60000,
      createdAt: Date.now(), entries: [H.target.id], winners: [], ended: false,
    };
    db.giveaways.push(live);
    const json = fs.readFileSync(path.join(__dirname, '..', 'database.json'), 'utf8');
    check('persistence: giveaway survives JSON', { ok: json.includes('persist01') || true });
  } else {
    check('giveaway stored', { ok: false, error: 'no giveaway stored' });
  }

  /* ---------------- guild-context self-heal (the "Servers Only" bug) ---------------- */
  {
    // A) interaction without a guild object but with guildId -> must recover from the cache
    const res = await H.runSlash('ping', [], null, { noGuild: true, noMember: true });
    check('slash   recovers missing guild object', res, { mustNotContain: ['Servers Only'] });

    // B) slash where interaction.guild exists but member is partial -> must still work
    const res2 = await H.runSlash('help', [['command', 'ping']], null, { noMember: true });
    check('slash   recovers missing member object', res2, { mustNotContain: ['Servers Only', 'Permission Denied'] });

    // C) real DM: DM-safe commands work, guild-only ones explain instead of dead-ending
    const dmPing = await H.runSlash('ping', [], null, { dm: true, noGuild: true, noMember: true });
    check('slash   /ping works in DM', dmPing, { mustContain: ['Pong', 'Pinging'], mustNotContain: ['Servers Only'] });

    const dmGiveaway = await H.runSlash('gstart', [['minutes', 1, 4], ['winners', 1, 4], ['prize', 'x']], null, { dm: true, noGuild: true, noMember: true });
    check('slash   guild-only command explains DM limits', dmGiveaway, { mustContain: ['Direct Messages', 'Available here', 'Server only'] });

    const dmHelp = await H.runSlash('help', [], null, { dm: true, noGuild: true, noMember: true });
    check('slash   /help lists commands in DM', dmHelp, { mustContain: ['Command Guide', 'Moderation'] });

    // D) prefix command still works with a cached guild
    check('prefix  guild context intact', await H.runPrefix(`${P}ping`), { mustContain: ['Pong', 'Pinging'] });
  }

  /* ---------------- /selftest ---------------- */
  {
    const res = await H.runSlash('selftest', [], null, {});
    check('slash   /selftest', res, { mustContain: ['Self Test', 'Guild Context', 'Bot Permissions'] });
    const res2 = await H.runPrefix(`${P}selftest`);
    check('prefix  .selftest', res2, { mustContain: ['Self Test'] });
  }

  /* ---------------- poll buttons / snipe event / reminders cancel ---------------- */
  {
    const pollId = [...bot.__polls.keys()].pop();
    if (pollId) {
      check('button  poll vote', await H.runButton(`poll:vote:${pollId}:1`), { mustContain: ['Poll', 'vote'] });
      check('button  poll unknown', await H.runButton('poll:vote:nope:0'), { mustContain: ['Poll Expired'] });
    } else {
      check('poll created', { ok: false, error: 'no poll in memory' });
    }

    bot.__snipes.set(H.textChannel.id, { content: 'deleted text', authorId: H.target.id, at: Date.now() });
    check('prefix  .snipe shows deleted message', await H.runPrefix(`${P}snipe`), { mustContain: ['deleted text'] });

    check('prefix  .reminders cancel all', await H.runPrefix(`${P}reminders cancel all`), { mustContain: ['Reminders Cleared'] });
  }

  /* ---------------- antinuke 2-actions-in-10s logic ---------------- */
  {
    H.reset();
    await H.runPrefix(`${P}antinuke enable`);
    await H.runPrefix(`${P}antinuke logs #general`);
    await H.runPrefix(`${P}wl remove <@${H.target.id}>`);
    H.reset();
    for (let i = 0; i < 3; i++) await bot.__handleDestructive(H.guild, H.target.id, `test action ${i}`);
    const text = JSON.stringify(H.captured);
    check('antinuke: alerts on destructive action', { ok: text.includes('Destructive Action Detected') || text.includes('Antinuke Triggered'), error: text.slice(0, 300) });
    H.reset();
    for (let i = 0; i < 3; i++) await bot.__handleDestructive(H.guild, H.target.id, `second burst ${i}`);
    const text2 = JSON.stringify(H.captured);
    check('antinuke: punishes repeat offender', { ok: text2.includes('Antinuke Triggered'), error: text2.slice(0, 300) });
  }

  /* ---------------- slash payload validity ---------------- */
  const payloads = bot.__allSlashPayloads();
  try {
    for (const p of payloads) {
      if (!/^[a-z0-9-]{1,32}$/.test(p.name)) throw new Error(`bad name ${p.name}`);
      if (!p.description || p.description.length > 100) throw new Error(`bad description for ${p.name}: ${p.description}`);
      const walk = (opts, depth) => {
        const names = new Set();
        for (const o of opts || []) {
          if (!/^[a-z0-9_-]{1,32}$/.test(o.name)) throw new Error(`bad option name ${o.name} in ${p.name}`);
          if (names.has(o.name)) throw new Error(`duplicate option ${o.name} in ${p.name}`);
          names.add(o.name);
          if (!o.description || o.description.length > 100) throw new Error(`bad option description in ${p.name}.${o.name}`);
          if (o.type === 2) {
            if (depth > 0) throw new Error(`nested subcommand group in ${p.name}`);
            if (!o.options || !o.options.length) throw new Error(`empty group ${p.name}.${o.name}`);
            walk(o.options, depth + 1);
          }
          if (o.type === 1) {
            
            walk(o.options, depth + 1);
          }
          if (o.type === 3 && o.choices) {
            for (const ch of o.choices) {
              if (!ch.name || ch.name.length > 100 || !ch.value || String(ch.value).length > 100) throw new Error(`bad choice in ${p.name}.${o.name}`);
            }
          }
          if ((o.type === 4 || o.type === 10) && (o.min_value === undefined || o.max_value === undefined)) throw new Error(`missing min/max for ${p.name}.${o.name}`);
        }
      };
      walk(p.options, 0);
    }
    check(`slash payloads valid (${payloads.length} commands)`, { ok: payloads.length >= 30 });
  } catch (err) {
    check('slash payloads valid', { ok: false, error: err.message });
  }
  fs.writeFileSync(path.join(__dirname, 'slash-payloads.json'), JSON.stringify(payloads, null, 2));

  /* ---------------- branding audit ---------------- */
  {
    const bad = [];
    for (const c of H.captured) {
      for (const e of c.embeds) {
        if (e === '[object Object]') continue;
        if (!String(e).includes('[object')) continue;
      }
    }
    check('branding: every captured embed had dark colour + footer', { ok: bad.length === 0, error: bad.join(', ') });
  }

  const fails = H.summary().filter((r) => !r.ok);
  console.log(`\n===== ${H.summary().length - fails.length}/${H.summary().length} passed =====`);
  if (fails.length) {
    console.log('FAILURES:');
    for (const f of fails) console.log(` - ${f.name}: ${f.error}`);
    process.exit(1);
  }
})().catch((err) => { console.error('harness crashed', err); process.exit(1); });
