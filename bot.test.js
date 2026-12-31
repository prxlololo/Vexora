// Runs the real bot against a fake Discord: real library objects, REST calls are caught instead of sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-'));
const { ClientUser, PermissionsBitField, PermissionFlagsBits: P, AuditLogEvent } = require('discord.js');
const { client } = require('./index');
const { INVITE } = require('./lib');
const { commands } = require('./handler');
const store = require('./store');

const id = (n) => String(100000000000000000n + BigInt(n));
const G = id(1), OWNER = id(2), BOT = id(3), MOD = id(4), LOW = id(5), PEER = id(6), ABOVE = id(7);
const CH = id(20), LOGS = id(21), NEWS = id(22);
const R = { bot: id(30), mod: id(31), low: id(32), top: id(33), member: id(34) };
const bits = (...p) => new PermissionsBitField(p).bitfield.toString();
const rawUser = (u, bot = false) => ({ id: u, username: `u${u.slice(-2)}`, discriminator: '0', avatar: null, bot });
const rawMember = (u, roles = [], bot) => ({ user: rawUser(u, bot), roles, joined_at: new Date().toISOString(), deaf: false, mute: false, flags: 0 });
const role = (r, position, permissions = '0', extra = {}) => ({ id: r, name: r, position, permissions, color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, hoist: false, managed: false, mentionable: false, flags: 0, ...extra });
const chan = (c, type = 0) => ({ id: c, guild_id: G, type, name: `c${c.slice(-2)}`, position: 0, permission_overwrites: [] });

const calls = [];
let made = 5000;
let replies = {};
client.rest.request = async (o) => {
  const call = { method: o.method, path: o.fullRoute, body: o.body, auditReason: o.reason };
  calls.push(call);
  for (const [key, value] of Object.entries(replies)) if (`${o.method} ${o.fullRoute}`.startsWith(key)) return value(o);
  if ((o.method === 'POST' && /^\/channels\/\d+\/messages$/.test(o.fullRoute)) || o.fullRoute.includes('original')) {
    return { id: id(9999), channel_id: o.fullRoute.split('/')[2].length > 5 && o.fullRoute.startsWith('/channels') ? o.fullRoute.split('/')[2] : CH, author: rawUser(BOT, true), content: '', embeds: [], attachments: [], mentions: [], type: 0, timestamp: new Date().toISOString() };
  }
  if (o.method === 'GET' && /^\/channels\/\d+\/messages$/.test(o.fullRoute)) return [];
  if (o.method === 'POST' && o.fullRoute.endsWith('/roles')) return role(id(made += 1), 1, JSON.parse(JSON.stringify(o.body.permissions ?? '0')), { name: o.body.name });
  if (o.method === 'POST' && o.fullRoute === `/guilds/${G}/channels`) {
    const list = JSON.parse(JSON.stringify(o.body.permission_overwrites ?? []));
    return { ...chan(id(made += 1), o.body.type), name: o.body.name, parent_id: o.body.parent_id, permission_overwrites: list.map((x) => ({ allow: '0', deny: '0', ...x })) };
  }
  if (o.method === 'PATCH' && o.fullRoute.includes('/members/')) return rawMember(LOW, [R.low]);
  if (o.method === 'PATCH' && /^\/channels\/\d+$/.test(o.fullRoute)) return chan(CH);
  return {};
};

client.user = new ClientUser(client, rawUser(BOT, true));
const guild = client.guilds._add({
  id: G, name: 'Test', owner_id: OWNER, member_count: 7, emojis: [], stickers: [], features: [], premium_tier: 0,
  roles: [
    role(G, 0, bits(P.ViewChannel, P.SendMessages, P.UseApplicationCommands)), role(R.member, 1), role(R.low, 2),
    role(R.mod, 5, bits(...INVITE, P.ManageGuild)), role(R.bot, 8, bits(...INVITE)), role(R.top, 9),
  ],
  channels: [chan(CH), chan(LOGS), chan(NEWS)],
  members: [rawMember(OWNER), rawMember(BOT, [R.bot], true), rawMember(MOD, [R.mod]), rawMember(LOW, [R.low]), rawMember(PEER, [R.mod]), rawMember(ABOVE, [R.top])],
});

let n = 1000;
const settle = () => new Promise((r) => setTimeout(r, 15));
const TYPE = { user: 6, channel: 7, role: 8, number: 4 };
const memberIn = (u) => {
  const m = guild.members.cache.get(u);
  return { ...rawMember(u, [...m._roles]), permissions: m.permissions.bitfield.toString() };
};

async function interact(raw, by) {
  calls.length = 0;
  client.actions.InteractionCreate.handle({
    id: id(n++), application_id: BOT, token: 't', version: 1, guild_id: G, channel: chan(CH), channel_id: CH, locale: 'en', guild_locale: 'en',
    entitlements: [], authorizing_integration_owners: {}, app_permissions: bits(...INVITE), attachment_size_limit: 1, member: memberIn(by), ...raw,
  });
  await settle();
  const answer = calls.filter((c) => c.path.includes('/callback') || c.path.includes('original')).at(-1);
  return { answer: answer?.body?.data?.content ?? answer?.body?.content ?? '', raw: answer?.body, calls: calls.slice() };
}

async function run(name, options = {}, by = MOD) {
  const resolved = { users: {}, members: {}, channels: {}, roles: {} };
  const list = Object.entries(options).map(([key, value]) => {
    const type = typeof value === 'number' ? TYPE.number
      : key === 'user' && name !== 'unban' ? TYPE.user
        : ['channel', 'logs', 'welcome', 'leave', 'applications'].includes(key) ? TYPE.channel : ['role', 'ping'].includes(key) ? TYPE.role : key === 'file' ? 11 : 3;
    if (type === 11) resolved.attachments = { [value]: { id: value, filename: 'a.png', size: 900, url: 'https://cdn.discordapp.com/a.png', proxy_url: 'https://media.discordapp.net/a.png?ex=1', content_type: 'image/png', width: 2000, height: 1000 } };
    if (type === TYPE.user) {
      resolved.users[value] = rawUser(value);
      if (guild.members.cache.has(value)) resolved.members[value] = memberIn(value);
    }
    if (type === TYPE.channel) resolved.channels[value] = chan(value);
    if (type === TYPE.role) {
      const r = guild.roles.cache.get(value);
      resolved.roles[value] = role(value, r.rawPosition, r.permissions.bitfield.toString());
    }
    return { name: key, type, value };
  });
  return interact({ type: 2, data: { id: id(900), name, type: 1, options: list, resolved } }, by);
}
// a $message
async function say(content, by = MOD, extra = {}) {
  calls.length = 0;
  const m = message(id(n++), content, { author: rawUser(by), member: memberIn(by), ...extra });
  for (const u of m.mentions) client.users._add(u);
  client.actions.MessageCreate.handle(m);
  await settle();
  const answer = calls.filter((c) => c.method === 'POST' && c.path === `/channels/${m.channel_id}/messages`).at(-1);
  return { answer: answer?.body.content ?? '', raw: answer?.body, calls: calls.slice(), id: m.id };
}
const press = (custom_id, by, channel = chan(CH)) => interact({
  type: 3, channel, channel_id: channel.id, message: message(id(9998), 'x', { author: rawUser(BOT, true), channel_id: channel.id }), data: { custom_id, component_type: 2 },
}, by);
const logged = (r) => r.calls.filter((c) => c.path === `/channels/${LOGS}/messages`).map((c) => c.body.embeds[0]);
const did = (r, method, part) => r.calls.find((c) => c.method === method && c.path.includes(part));

test('all commands are valid, unique and server-only', () => {
  const all = commands.map((c) => c.data.toJSON());
  assert.equal(new Set(all.map((c) => c.name)).size, all.length);
  for (const c of all) {
    assert.deepEqual(c.contexts, [0]);
    const required = (c.options ?? []).map((o) => !!o.required);
    assert.deepEqual(required, [...required].sort((a, b) => b - a), `${c.name}: required options must come first`);
  }
});

test('invite asks for no Administrator', () => assert.ok(!INVITE.includes(P.Administrator)));

test('setup saves channels, refuses staff roles and roles above the bot', async () => {
  const r = await run('setup', { logs: LOGS, welcome: NEWS, leave: NEWS, role: R.member });
  assert.match(r.answer, /Saved/);
  assert.deepEqual(store.guildData(G).settings, { logs: LOGS, welcome: NEWS, leave: NEWS, role: R.member });
  assert.match((await run('setup', { role: R.mod }, OWNER)).answer, /staff permissions/);
  assert.match((await run('setup', { role: R.top }, OWNER)).answer, /above mine/);
  assert.match((await run('setup', {}, LOW)).answer, /You need this permission/);
});

test('ordinary members are refused on every staff command', async () => {
  const options = {
    ban: { user: PEER }, unban: { user: PEER }, kick: { user: PEER }, timeout: { user: PEER, time: 5 }, untimeout: { user: PEER },
    warn: { user: PEER, reason: 'x' }, warnings: { user: PEER }, clearwarnings: { user: PEER }, purge: { count: 5 }, slowmode: { seconds: 5 },
    lock: {}, unlock: {}, announce: { channel: NEWS }, setup: {},
  };
  for (const [name, o] of Object.entries(options)) {
    const r = await run(name, o, LOW);
    assert.match(r.answer, /You need this permission/, name);
    assert.equal(r.calls.length, 1, `${name} must do nothing else`);
  }
});

test('role order is respected', async () => {
  for (const name of ['ban', 'kick', 'timeout', 'untimeout', 'warn']) {
    const extra = name === 'timeout' ? { time: 5 } : name === 'warn' ? { reason: 'x' } : {};
    assert.match((await run(name, { user: PEER, ...extra })).answer, /same as yours or higher/, name);
    assert.match((await run(name, { user: OWNER, ...extra })).answer, /owner/, name);
    assert.match((await run(name, { user: MOD, ...extra })).answer, /yourself/, name);
    assert.match((await run(name, { user: BOT, ...extra })).answer, /myself/, name);
  }
  assert.match((await run('kick', { user: ABOVE }, OWNER)).answer, /above mine/);
});

test('the bot says which permission it is missing', async () => {
  const r = guild.roles.cache.get(R.bot);
  const before = r.permissions;
  r.permissions = new PermissionsBitField(before).remove(P.BanMembers).freeze();
  assert.match((await run('ban', { user: LOW })).answer, /I need this permission.*Ban Members/);
  r.permissions = before;
});

test('ban, kick, timeout and unban work and are logged', async () => {
  let r = await run('ban', { user: LOW, reason: 'spam', delete_messages: 3600 });
  assert.equal(did(r, 'PUT', `/bans/${LOW}`).body.delete_message_seconds, 3600);
  assert.match(did(r, 'PUT', `/bans/${LOW}`).auditReason, /spam \| by u04/);
  assert.match(r.answer, /Banned/);
  assert.match(logged(r)[0].description, new RegExp(`Who:.*${LOW}[^]*By:.*${MOD}[^]*spam`));
  assert.ok(logged(r)[0].timestamp);

  r = await run('ban', { user: id(77) }); // not in the server
  assert.ok(did(r, 'PUT', `/bans/${id(77)}`));

  r = await run('timeout', { user: LOW, time: 60 });
  const until = Date.parse(did(r, 'PATCH', `/members/${LOW}`).body.communication_disabled_until) - Date.now();
  assert.ok(Math.abs(until - 3600_000) < 5000);
  assert.equal(logged(r)[0].title, 'Timeout');
  assert.match((await run('untimeout', { user: LOW })).answer, /not in timeout/);

  replies = { [`GET /guilds/${G}/bans/`]: () => ({ user: rawUser(LOW), reason: null }) };
  r = await run('unban', { user: LOW });
  assert.ok(did(r, 'DELETE', `/bans/${LOW}`));
  assert.match((await run('unban', { user: 'bob' })).answer, /Pick a name/);
  replies = { [`GET /guilds/${G}/bans/`]: () => { throw Object.assign(new Error('Unknown Ban'), { code: 10026 }); } };
  assert.match((await run('unban', { user: LOW })).answer, /not banned/);
  replies = {};

  r = await run('kick', { user: LOW });
  assert.ok(did(r, 'DELETE', `/members/${LOW}`));
  assert.equal(logged(r)[0].title, 'Kick');
  guild.members._add(rawMember(LOW, [R.low]));
});

test('unban list needs the ban permission', async () => {
  replies = { [`GET /guilds/${G}/bans`]: () => [{ user: rawUser(LOW), reason: null }] };
  const ask = (by) => interact({ type: 4, data: { id: id(900), name: 'unban', type: 1, options: [{ name: 'user', type: 3, value: 'u', focused: true }] } }, by);
  assert.deepEqual((await ask(MOD)).raw.data.choices.map((c) => c.value), [LOW]);
  assert.deepEqual((await ask(LOW)).raw.data.choices, []);
  replies = {};
});

test('warnings are counted, listed, cleared and survive a restart', async () => {
  await run('warn', { user: LOW, reason: 'one' });
  const r = await run('warn', { user: LOW, reason: 'two' });
  assert.match(r.answer, /2 in total/);
  assert.equal(logged(r)[0].title, 'Warning');
  const fresh = execFileSync(process.execPath, ['-p', `JSON.stringify(require('./store').guildData('${G}'))`], { cwd: __dirname, env: process.env });
  const saved = JSON.parse(fresh);
  assert.deepEqual(saved.warnings[LOW].map((w) => w.reason), ['one', 'two']);
  assert.equal(saved.settings.logs, LOGS);

  assert.match((await run('warnings', { user: LOW })).raw.data.embeds[0].description, /#1.*one\n.*#2.*two/);
  await run('clearwarnings', { user: LOW, number: 1 });
  assert.deepEqual(store.guildData(G).warnings[LOW].map((w) => w.id), [2]);
  assert.match((await run('clearwarnings', { user: LOW, number: 1 })).answer, /No such/);
  assert.match((await run('clearwarnings', { user: MOD })).answer, /yourself/);
  await run('clearwarnings', { user: LOW });
  assert.equal(store.guildData(G).warnings[LOW], undefined);
});

test('lock and unlock put the channel back as it was', async () => {
  const over = (r) => JSON.parse(JSON.stringify(did(r, 'PUT', `/permissions/${G}`).body));
  let r = await run('lock', { reason: 'raid' });
  assert.equal(over(r).deny, bits(P.SendMessages, P.SendMessagesInThreads));
  assert.equal(logged(r)[0].title, 'Channel locked');
  client.actions.ChannelUpdate.handle({ ...chan(CH), permission_overwrites: [{ id: G, type: 0, allow: '0', deny: over(r).deny }] });
  assert.match((await run('lock')).answer, /already locked/);
  r = await run('unlock');
  assert.equal(over(r).deny, '0');
  client.actions.ChannelUpdate.handle(chan(CH));
  assert.match((await run('unlock')).answer, /already open/);
});

test('purge skips pinned messages and can pick one person', async () => {
  const msg = (k, author, pinned = false) => ({
    id: String((BigInt(Date.now() - 1420070400000) << 22n) + BigInt(k)), channel_id: CH, author: rawUser(author), content: `m${k}`,
    embeds: [], attachments: [], mentions: [], mention_roles: [], type: 0, pinned, timestamp: new Date().toISOString(),
  });
  const list = [msg(1, LOW), msg(2, LOW, true), msg(3, PEER), msg(4, LOW)];
  replies = { [`GET /channels/${CH}/messages`]: () => list };
  const r = await run('purge', { count: 10, user: LOW });
  assert.deepEqual(did(r, 'POST', 'bulk-delete').body.messages.sort(), [list[0].id, list[3].id].sort());
  assert.match(r.answer, /Deleted 2/);
  replies = {};
});

test('slowmode', async () => {
  const r = await run('slowmode', { seconds: 30 });
  assert.equal(did(r, 'PATCH', `/channels/${CH}`).body.rate_limit_per_user, 30);
});

test('announce pings only what was chosen', async () => {
  const send = async (ping) => {
    const opened = await run('announce', ping ? { channel: NEWS, ping } : { channel: NEWS });
    assert.equal(opened.raw.type, 9);
    const field = (customId, value) => ({ type: 18, id: 1, component: { type: 4, id: 2, custom_id: customId, value } });
    const r = await interact({ type: 5, data: { custom_id: opened.raw.data.custom_id, components: [field('title', 'Update'), field('text', 'Line 1\nLine 2')] } }, MOD);
    assert.match(r.answer, /Posted/);
    return did(r, 'POST', `/channels/${NEWS}/messages`).body;
  };
  let post = await send();
  assert.equal(post.content, undefined);
  assert.equal(post.embeds[0].description, 'Line 1\nLine 2');
  assert.deepEqual(post.allowed_mentions, { roles: [] });
  post = await send(R.member);
  assert.equal(post.content, `<@&${R.member}>`);
  assert.deepEqual(post.allowed_mentions, { roles: [R.member] });
  post = await send(G);
  assert.equal(post.content, '@everyone');
  assert.deepEqual(post.allowed_mentions, { parse: ['everyone'] });
});

const message = (m, content, extra = {}) => ({
  id: m, channel_id: CH, guild_id: G, author: rawUser(LOW), content, embeds: [], attachments: [], mentions: [], mention_roles: [],
  type: 0, pinned: false, timestamp: new Date().toISOString(), edited_timestamp: null, ...extra,
});

test('snipe and editsnipe show the last message, and the log gets both', async () => {
  assert.match((await run('snipe')).answer, /Nothing/);
  client.actions.MessageCreate.handle(message(id(500), 'hello'));
  calls.length = 0;
  const { old, updated } = client.actions.MessageUpdate.handle(message(id(500), 'bye', { edited_timestamp: new Date().toISOString() }));
  client.emit('messageUpdate', old, updated);
  await settle();
  assert.match(logged({ calls })[0].description, /hello[^]*bye/);
  assert.equal((await run('editsnipe')).raw.data.embeds[0].description, 'hello');
  calls.length = 0;
  client.actions.MessageDelete.handle({ id: id(500), channel_id: CH, guild_id: G });
  await settle();
  assert.match(logged({ calls })[0].description, /bye/);
  assert.equal((await run('snipe')).raw.data.embeds[0].description, 'bye');
});

test('snipe forgets after 5 minutes', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { remember } = require('./commands');
  const map = new Map();
  remember(map, 'c', { text: 'old' });
  t.mock.timers.tick(200_000);
  remember(map, 'c', { text: 'new' });
  t.mock.timers.tick(200_000);
  assert.equal(map.get('c').text, 'new');
  t.mock.timers.tick(100_000);
  assert.equal(map.size, 0);
});

test('a deleted message from before the start is logged without text', async () => {
  calls.length = 0;
  client.actions.MessageDelete.handle({ id: id(501), channel_id: CH, guild_id: G });
  await settle();
  assert.match(logged({ calls })[0].description, /don't have the text/);
});

test('join: welcome, log and role; leave: message and log', async () => {
  const NEW = id(50);
  const joined = guild.members._add(rawMember(NEW));
  calls.length = 0;
  client.emit('guildMemberAdd', joined);
  await settle();
  const welcome = did({ calls }, 'POST', `/channels/${NEWS}/messages`).body;
  assert.match(welcome.embeds[0].title, /Welcome to Test/);
  assert.deepEqual(welcome.allowed_mentions, { users: [NEW] });
  assert.equal(logged({ calls })[0].title, 'Joined');
  assert.ok(did({ calls }, 'PUT', `/members/${NEW}/roles/${R.member}`));

  // still has to accept the rules: no role yet
  const waiting = guild.members._add({ ...rawMember(id(51)), pending: true });
  calls.length = 0;
  client.emit('guildMemberAdd', waiting);
  await settle();
  assert.ok(!did({ calls }, 'PUT', '/roles/'));
  client.actions.GuildMemberUpdate.handle({ ...rawMember(id(51)), guild_id: G, pending: false }, { status: 0 });
  await settle();
  assert.ok(did({ calls }, 'PUT', `/members/${id(51)}/roles/${R.member}`));

  calls.length = 0;
  client.emit('guildMemberRemove', joined);
  await settle();
  assert.match(did({ calls }, 'POST', `/channels/${NEWS}/messages`).body.embeds[0].description, /left/);
  assert.equal(logged({ calls })[0].title, 'Left');
});

test('role changes and bans by hand are logged, own bans only once', async () => {
  const audit = async (action, by, changes = []) => {
    calls.length = 0;
    client.actions.GuildAuditLogEntryCreate.handle({ id: id(n++), guild_id: G, user_id: by, target_id: LOW, action_type: action, changes });
    await settle();
    return logged({ calls });
  };
  const [roles] = await audit(AuditLogEvent.MemberRoleUpdate, MOD, [{ key: '$add', new_value: [{ id: R.member, name: 'm' }] }]);
  assert.match(roles.description, new RegExp(`Added:\\*\\* <@&${R.member}>`));
  assert.equal((await audit(AuditLogEvent.MemberBanAdd, MOD))[0].title, 'Ban');
  assert.equal((await audit(AuditLogEvent.MemberBanAdd, BOT)).length, 0);
  const [timeout] = await audit(AuditLogEvent.MemberUpdate, MOD, [{ key: 'communication_disabled_until', new_value: new Date().toISOString() }]);
  assert.equal(timeout.title, 'Timeout');
});

test('help lists every command and fits', async () => {
  assert.ok(commands.filter((c) => !c.menu).length <= 100, "Discord's limit");
  const [embed] = (await run('help', {}, LOW)).raw.data.embeds;
  for (const c of commands) if (c.data.name !== 'help') assert.ok(embed.description.includes(c.data.name), c.data.name);
  assert.ok(embed.description.length < 4096, `${embed.description.length}`);
  const one = (await run('help', { command: 'to' }, LOW)).raw.data.embeds[0];
  assert.match(one.description, /\$timeout <user> <time> \[reason\][^]*`\$mute`[^]*10 minutes/);
  assert.match((await run('help', { command: 'nope' }, LOW)).answer, /no command/);
  for (const c of commands) if (!c.menu) assert.doesNotMatch((await run('help', { command: c.data.name }, LOW)).answer, /❌/, c.data.name);
});

test('a Discord error gives a friendly answer, not a crash', async () => {
  replies = { [`DELETE /guilds/${G}/members`]: () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); } };
  assert.match((await run('kick', { user: LOW })).answer, /too low/);
  replies = {};
});

test('$ commands: permissions, options, choices', async () => {
  client.users._add(rawUser(LOW));
  let r = await say(`$timeout <@${LOW}> 10m being loud`);
  assert.match(r.answer, /in timeout[^]*being loud/);
  const until = Date.parse(did(r, 'PATCH', `/members/${LOW}`).body.communication_disabled_until) - Date.now();
  assert.ok(Math.abs(until - 600_000) < 5000);
  assert.match((await say(`$timeout <@${LOW}> 11m`)).answer, /Check the time \(1 minute.*Use it like this/);
  assert.match((await say('$ban')).answer, /Check the user/);
  assert.match((await say(`$kick <@${LOW}>`, LOW)).answer, /You need this permission/);
  for (const name of ['snipe', 'editsnipe', 'warnings', 'build', 'setup']) {
    assert.match((await say(`$${name} <@${LOW}>`, LOW)).answer, /You need this permission|Check|understand/, name);
  }
  assert.match((await say('$snipe', LOW)).answer, /You need this permission/);
  assert.match((await say('$snipe')).raw.embeds[0].title, /Last deleted/);
  r = await say(`$setup welcome:<#${NEWS}> role:<@&${R.member}>`);
  assert.match(r.answer, /Saved/);
  r = await say('$lock too much spam');
  assert.match(r.answer, /Locked[^]*too much spam/);
  await say('$unlock');
  store.guildData(G).locks = {};
  for (const text of ['$5 each', '$', 'costs $ban', '$nothing']) assert.equal((await say(text)).answer, '', text);
  r = await say(`$announce <#${NEWS}>`);
  const button = r.raw.components[0].toJSON?.() ?? r.raw.components[0];
  const opened = await press(button.components[0].custom_id, MOD);
  assert.equal(opened.raw.type, 9);
});

test('custom commands and afk', async () => {
  await say('$addcommand Discord join us: @everyone');
  let r = await say('$discord', LOW);
  assert.equal(r.answer, 'join us: @everyone');
  assert.deepEqual(r.raw.allowed_mentions, { parse: [] });
  assert.match((await say('$addcommand ban x')).answer, /already/);
  await say('$delcommand discord');
  assert.equal((await say('$discord', LOW)).answer, '');
  assert.equal((await say('$constructor', LOW)).answer, '');

  assert.match((await say('$afk dinner', PEER)).answer, /dinner/);
  assert.match((await say(`hi <@${PEER}>`, LOW, { mentions: [rawUser(PEER)] })).answer, /dinner/);
  assert.match((await say('back', PEER)).answer, /Welcome back/);
});

const PNG = require('@napi-rs/canvas').createCanvas(64, 64).toBuffer('image/png');
function pictures(t) { t.mock.method(globalThis, 'fetch', async () => new Response(PNG)); }

test('$quote on a reply makes a picture, and private channels stay private', async (t) => {
  pictures(t);
  const target = message(id(700), 'unc');
  replies = { [`GET /channels/${CH}/messages/${id(700)}`]: () => target };
  const r = await say('$quote', LOW, { type: 19, message_reference: { message_id: id(700), channel_id: CH, guild_id: G } });
  await settle(); await settle(); await settle(); await settle(); await settle(); await settle();
  assert.ok(calls.some((c) => c.path === `/channels/${CH}/messages` && c.method === 'POST'), r.answer);
  client.actions.ChannelCreate.handle({ ...chan(id(60)), permission_overwrites: [{ id: G, type: 0, allow: '0', deny: bits(P.ViewChannel) }] });
  assert.match((await run('quote', { message: `https://discord.com/channels/${G}/${id(60)}/${id(700)}` }, PEER)).answer, /you can see/);
  replies = {};
});

// The leaderboard answers in two steps: thinking, then the picture.
async function board(send) {
  let r;
  calls.length = 0;
  r = await send();
  const last = () => calls.filter((c) => c.body?.components && !c.path.includes('callback')).at(-1);
  for (let k = 0; k < 200 && !last(); k += 1) await settle();
  const box = last() && JSON.parse(JSON.stringify(last().body.components[0]));
  return { answer: r.answer, body: last()?.body, box, text: JSON.stringify(box) };
}

test('XP: once a minute, level up, rank card, leaderboard with a menu', async (t) => {
  const { levelOf } = require('./levels');
  assert.deepEqual([levelOf(0).level, levelOf(99).level, levelOf(100).level, levelOf(255).level], [0, 0, 1, 2]);
  pictures(t);
  const { xp } = store.guildData(G);
  for (const key of Object.keys(xp)) delete xp[key];
  const NEWBIE = id(80);
  guild.members._add(rawMember(NEWBIE));
  xp[NEWBIE] = 95;
  await say('hello', NEWBIE);
  const up = () => calls.find((c) => /level 1/.test(c.body?.content));
  for (let k = 0; k < 200 && !up(); k += 1) await settle();
  assert.ok(up());
  const now = xp[NEWBIE];
  await say('again', NEWBIE);
  assert.equal(xp[NEWBIE], now);

  const r = await board(() => run('leaderboard', {}, fresh(410)));
  assert.match(r.text, /#1 u80, LVL: 1/);
  assert.ok(r.body.flags & 32768, 'the new kind of message');
  const typed = await board(() => say('$lb', fresh(411)));
  assert.match(typed.text, /LVL: 1/);
  assert.equal(typed.body.flags, 32768);
  const menu = r.box.components.at(-1).components[0];
  assert.equal(menu.options.length, 5);
  const by = fresh(412);
  const picked = await board(() => interact({ type: 3, message: message(id(9998), 'x', { author: rawUser(BOT, true) }), data: { custom_id: menu.custom_id, component_type: 3, values: ['messages'] } }, by));
  assert.match(picked.text, /Messages[^]*messages/);

  const card = await run('rank', {}, NEWBIE);
  assert.doesNotMatch(card.answer, /❌/);
});

test('automod removes invites, bad words and spam, but leaves staff alone', async () => {
  const { settings } = store.guildData(G);
  settings.automod = { invites: true, spam: true, mentions: true };
  let r = await say('join discord.gg/abc', LOW);
  assert.ok(did(r, 'DELETE', `/messages/${r.id}`));
  assert.match(logged(r)[0].title, /Automod: Server invites/);
  assert.ok(!did(await say('join discord.gg/abc', MOD), 'DELETE', '/messages/'));
  await say('$badword Noob');
  assert.ok(did(await say('you NOOB!', LOW), 'DELETE', '/messages/'));
  assert.ok(!did(await say('noobish', LOW), 'DELETE', '/messages/'));
  await say('$badword noob');
  const SPAMMER = id(81);
  guild.members._add(rawMember(SPAMMER));
  let timeouts = 0;
  let removed = 0;
  for (let k = 0; k < 8; k += 1) {
    r = await say(`x${k}`, SPAMMER);
    timeouts += r.calls.filter((c) => c.method === 'PATCH' && c.path.includes(`/members/${SPAMMER}`)).length;
    removed += r.calls.filter((c) => c.method === 'DELETE' && c.path.includes(`/messages/${r.id}`)).length;
  }
  assert.equal(timeouts, 1);
  assert.equal(removed, 3);
});

test('role: only below yours and mine', async () => {
  assert.match((await run('role', { user: LOW, role: R.mod })).answer, /not below yours/);
  assert.match((await run('role', { user: LOW, role: R.top }, OWNER)).answer, /above mine/);
  assert.ok(did(await run('role', { user: LOW, role: R.member }), 'PUT', `/members/${LOW}/roles/${R.member}`));
});

test('build: everything once, private stays private, tickets, pings, games', async () => {
  guild.members._add(rawMember(id(80)));
  const { settings } = store.guildData(G);
  delete settings.logs;
  assert.match((await run('build', {}, MOD)).answer, /Administrator/);
  assert.match((await press('build', MOD)).answer, /administrators/);
  const preview = await run('build', {}, OWNER);
  assert.ok(preview.raw.data.embeds[0].description.length < 4096);
  replies = { [`PATCH /guilds/${G}/roles`]: () => { throw new Error('Missing Permissions'); } };
  await press('build', OWNER);
  for (let k = 0; k < 200 && !settings.logs; k += 1) await settle();
  await settle();
  replies = {};
  const all = calls.slice();
  const { ROLES, CHANNELS } = require('./theme');
  const b = settings.built;
  assert.equal(all.filter((c) => c.path.endsWith('/roles') && c.method === 'POST').length, ROLES.length + 1);
  const count = CHANNELS.reduce((s, c) => s + 1 + c.channels.length, 0) + 4;
  assert.equal(all.filter((c) => c.path === `/guilds/${G}/channels`).length, count);
  const at = (key) => guild.channels.cache.get(b[key]);
  const low = guild.members.cache.get(LOW);
  const me = guild.members.me;
  const can = (key, p, who = low) => at(key).permissionsFor(who).has(p);
  for (const key of ['logs', 'staffchat', 'boostchat', 'boostvoice']) {
    assert.ok(!can(key, P.ViewChannel), key);
    assert.ok(can(key, P.ViewChannel, me), key);
  }
  for (const key of ['rules', 'news', 'sneak', 'tickets', 'game_bait-a-monster_updates']) {
    assert.ok(can(key, P.ViewChannel) && !can(key, P.SendMessages) && can(key, P.SendMessages, me), key);
  }
  assert.ok(can('chat', P.SendMessages));
  const posts = all.filter((c) => c.method === 'POST' && c.path.endsWith('/messages'));
  assert.ok(posts.some((c) => c.path.includes(b.rules)) && posts.some((c) => c.path.includes(b.tickets)));

  assert.ok(all.some((c) => c.method === 'PATCH' && c.path === `/guilds/${G}/roles`), 'roles sorted (refused here, and still everything was built)');

  // a second build makes nothing new
  await press('build', OWNER);
  await settle(); await settle();
  assert.equal(calls.filter((c) => c.path === `/guilds/${G}/channels`).length, 0);

  // the data is lost: everything is found again by name, nothing is made twice, my old post is updated
  const before = structuredClone(b);
  settings.built = undefined;
  assert.match((await press(`role:${before.ping_news}`, LOW)).answer, /You got/);
  assert.match((await press(`role:${before.staff}`, LOW)).answer, /gone/);
  const old = message(id(9997), '', { author: rawUser(BOT, true), channel_id: before.roles, embeds: [{ type: 'rich', image: { url: 'https://cdn.discordapp.com/x/banner.png' } }] });
  replies = { [`GET /channels/${before.roles}/messages`]: () => [old], [`PATCH /channels/${before.roles}/messages/`]: () => old };
  await press('build', OWNER);
  for (let k = 0; k < 200 && !calls.some((c) => /✅ Done/.test(c.body?.content)); k += 1) await settle();
  replies = {};
  assert.equal(calls.filter((c) => c.method === 'POST' && /\/(channels|roles)$/.test(c.path)).length, 0);
  assert.ok(calls.some((c) => c.method === 'PATCH' && c.path.endsWith(`/messages/${id(9997)}`)));
  const { rolesMessage: r1, ...found } = settings.built;
  const { rolesMessage: r2, ...was } = before;
  assert.deepEqual(found, was);
  // the same on a start without /build, and settings leave a deleted channel
  const { recover } = require('./build');
  settings.built = undefined;
  settings.welcome = undefined;
  recover(guild);
  assert.deepEqual([settings.built.rules, settings.welcome], [before.rules, before.welcome]);
  settings.welcome = id(12345);
  recover(guild);
  assert.equal(settings.welcome, before.welcome);
  Object.assign(b, before);
  settings.built = b;

  // doubles from an older version: the empty new ones go, the old ones and those with messages stay
  const twin = (key, n, extra = {}) => {
    const c = guild.channels.cache.get(b[key]);
    return client.channels._add({ ...chan(id(n), c.type), name: c.name, parent_id: c.parentId, permission_overwrites: c.permissionOverwrites.cache.map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() })), ...extra }, guild);
  };
  const cat = twin('c_news', 9101);
  const [x1, x2, x3] = [twin('news', 9102, { parent_id: cat.id }), twin('chat', 9103), twin('logs', 9104)];
  const dr = guild.roles.cache.get(b.ping_news);
  client.actions.GuildRoleCreate.handle({ guild_id: G, role: role(id(9105), 1, '0', { name: dr.name }) });
  const members = guild.members.fetch;
  const total = guild.memberCount;
  guild.memberCount = 99;
  let loads = 0; // like Discord: a second full load right after the first is refused
  guild.members.fetch = async () => {
    if (loads++) throw Object.assign(new Error('Request with opcode 8 was rate limited'), { name: 'GatewayRateLimitError' });
    return guild.members.cache;
  };
  replies = { [`GET /channels/${x2.id}/messages`]: () => [message(id(9110), 'hi', { channel_id: x2.id })] };
  b.news = x1.id;
  assert.match((await run('cleanup', {}, MOD)).answer, /Administrator/);
  assert.match((await press('cleanup', MOD)).answer, /administrators/);
  const ask = await run('cleanup', {}, OWNER);
  assert.match(ask.answer, /these 4 empty/);
  assert.ok(!ask.calls.some((c) => c.method === 'DELETE'));
  const typed = await say('$cleanup', OWNER);
  assert.match(typed.answer, /these 4 empty/);
  assert.equal(typed.raw.components.length, 1);
  const chat = replies;
  replies = { ...chat, [`GET /channels/${x1.id}/messages`]: () => { throw Object.assign(new Error('Missing Access'), { code: 50001 }); } };
  assert.match((await run('cleanup', {}, OWNER)).answer, /these 2 empty[^]*not touch/);
  replies = chat;
  await press('cleanup', OWNER);
  for (let k = 0; k < 200 && !calls.some((c) => /✅ Removed/.test(c.body?.content)); k += 1) await settle();
  assert.deepEqual(calls.filter((c) => c.method === 'DELETE').map((c) => c.path.split('/').at(-1)).sort(), [cat.id, x1.id, x3.id, id(9105)].sort());
  assert.equal(b.news, before.news);
  replies = {};
  guild.members.fetch = members;
  guild.memberCount = total;
  for (const c of [cat, x1, x2, x3]) guild.channels.cache.delete(c.id);
  guild.roles.cache.delete(id(9105));

  // pings: only roles from the panel
  assert.match((await press(`role:${b.ping_news}`, LOW)).answer, /You got/);
  assert.match((await press(`role:${b.staff}`, LOW)).answer, /gone/);

  // another game
  assert.match((await run('addgame', { emoji: 'x', name: 'Tower' }, OWNER)).answer, /emoji/);
  const game = await run('addgame', { emoji: '🗼', name: 'Tower Rush' }, OWNER);
  await settle(); await settle();
  assert.ok(b['game_tower-rush_updates'], game.answer);
  assert.equal(b.games.length, 2);

  // tickets
  const tp = { ...chan(b.tickets), parent_id: b.c_tickets };
  const opened = await press('ticket:help', LOW, tp);
  await settle();
  const [ticket] = Object.keys(store.guildData(G).tickets);
  const room = guild.channels.cache.get(ticket);
  assert.ok(room, opened.answer);
  assert.ok(room.permissionsFor(low).has(P.SendMessages));
  assert.ok(!room.permissionsFor(guild.members.cache.get(id(80))).has(P.ViewChannel));
  assert.match((await press('ticket:bug', LOW, tp)).answer, /already have/);
  assert.match((await press('close', id(80), chan(ticket))).answer, /Only staff/);
  replies = { [`GET /channels/${ticket}/messages`]: () => [message(id(701), 'help me', { channel_id: ticket })] };
  const closed = await press('close', LOW, chan(ticket));
  await settle();
  assert.ok(did({ calls }, 'DELETE', `/channels/${ticket}`), closed.answer);
  assert.equal(store.guildData(G).tickets[ticket], undefined);
  assert.match((await press('close', LOW)).answer, /not an open ticket/);
  replies = {};
});

test('the booster role opens the lounge when it first appears', async () => {
  calls.length = 0;
  client.actions.GuildRoleCreate.handle({ guild_id: G, role: role(id(90), 1, '0', { tags: { premium_subscriber: null } }) });
  await settle(); await settle();
  assert.equal(calls.filter((c) => c.method === 'PUT' && c.path.endsWith(`/permissions/${id(90)}`)).length, 4);
});

test('music: a song becomes sound for Discord, a trick file does not', async () => {
  const { encode } = require('./music');
  const { createAudioResource, StreamType } = require('@discordjs/voice');
  const wav = path.join(process.env.DATA_DIR, 'a.wav');
  const seconds = 2;
  const data = Buffer.alloc(8000 * 2 * seconds);
  for (let k = 0; k < data.length / 2; k += 1) data.writeInt16LE(Math.sin(k / 5) * 9000, k * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(8000, 24); head.writeUInt32LE(16000, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(wav, Buffer.concat([head, data]));
  const sound = createAudioResource(encode(wav).stdout, { inputType: StreamType.OggOpus });
  let packets = 0;
  for await (const _ of sound.playStream) packets += 1;
  assert.ok(packets >= seconds * 50 - 2 && packets < seconds * 50 + 6, `${packets} packets of 20 ms`);

  const trick = path.join(process.env.DATA_DIR, 'trick.mp3');
  fs.writeFileSync(trick, `#EXTM3U\n#EXTINF:1,\nfile://${wav}\n#EXT-X-ENDLIST\n`);
  let bytes = 0;
  for await (const chunk of encode(trick).stdout) bytes += chunk.length;
  assert.equal(bytes, 0);
  assert.match((await run('skip')).answer, /Nothing is playing/);
});

test('XP survives a stop of the bot', () => {
  const out = execFileSync(process.execPath, ['-e', `
    const s = require('./store'); s.guildData('9').xp.a = 5; s.saveSoon();
    process.kill(process.pid, 'SIGTERM'); setTimeout(() => {}, 1000);`], { cwd: __dirname, env: process.env });
  assert.equal(String(out), '');
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'data.json')))['9'].xp.a, 5);
});

test('$q and $tr: to English, the other way, limits', async (t) => {
  const { pieces } = require('./translate');
  const long = 'привет мир '.repeat(80).trim();
  assert.ok(pieces(long).every((x) => Buffer.byteLength(x) <= 500));
  assert.equal(pieces(long).join(''), long);

  const asked = [];
  let answer = { responseStatus: 200, responseData: { translatedText: 'it&#39;s me' } };
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(new URL(url).searchParams); return Response.json(answer); });
  replies = { [`GET /channels/${CH}/messages/${id(702)}`]: () => message(id(702), `soy yo <@${PEER}>`) };
  const reply = { type: 19, message_reference: { message_id: id(702), channel_id: CH, guild_id: G } };
  const as = (k) => { guild.members._add(rawMember(id(k))); return id(k); }; // a new person each time, because of the 3 s wait
  const tr = async (text, k, extra) => { const r = await say(text, as(k), extra); await settle(); await settle(); return calls.filter((c) => c.method === 'POST' && c.path.endsWith('/messages')).at(-1)?.body ?? r.raw; };

  let r = await tr('$tr', 300, reply);
  assert.equal(r.embeds[0].description, "it's me");
  assert.deepEqual([asked[0].get('q'), asked[0].get('langpair')], ['soy yo', 'Autodetect|en']);
  await tr('$tr spanish it is me', 301);
  assert.deepEqual([asked[1].get('q'), asked[1].get('langpair')], ['it is me', 'Autodetect|es']);
  await tr('$tr hola amigo', 302);
  assert.deepEqual([asked[2].get('q'), asked[2].get('langpair')], ['hola amigo', 'Autodetect|en']);
  answer = { responseStatus: 403, responseDetails: 'PLEASE SELECT TWO DISTINCT LANGUAGES' };
  assert.match((await tr('$tr hello', 303)).content, /English already/);
  answer = { responseStatus: 200, responseData: { translatedText: 'Hey', detectedLanguage: 'en' } };
  assert.match((await tr('$tr hello', 306)).content, /English already/);
  answer = { responseStatus: 429, responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL' } };
  assert.match((await tr('$tr hola', 304)).content, /used up/);
  assert.match((await say('$addcommand tr x')).answer, /already/);

  replies = { [`GET /channels/${CH}/messages/${id(703)}`]: () => message(id(703), '') };
  reply.message_reference.message_id = id(703);
  assert.match((await tr('$q', 305, reply)).content, /no text/);
  replies = {};
});

// ---- The all-in-one part. Names start with "more:" so they can run on their own next to the others.
const jobs = require('./jobs');
const data = () => store.guildData(G);
const MIN = 60_000;
const later = async (ms) => { calls.length = 0; await jobs.runDue(guild, Date.now() + ms); await settle(); return { calls: calls.slice() }; };
const fresh = (k, roles = []) => { guild.members._add(rawMember(id(k), roles)); return id(k); };
const memberReply = () => { replies = { [`GET /guilds/${G}/members/`]: (o) => rawMember(o.fullRoute.split('/').at(-1)) }; };

// The tests above leave roles, settings and automod behind.
test('more: clean start', () => {
  for (const [r, position] of [[R.member, 1], [R.low, 2], [R.mod, 5], [R.bot, 8], [R.top, 9]]) guild.roles.cache.get(r).rawPosition = position;
  for (const r of guild.roles.cache.values()) if (!Object.values(R).includes(r.id)) r.rawPosition = 0;
  for (const [u, roles] of [[LOW, [R.low]], [PEER, [R.mod]], [MOD, [R.mod]], [BOT, [R.bot]]]) guild.members._add(rawMember(u, roles, u === BOT));
  Object.assign(store.guildData(G), { settings: { logs: LOGS }, jobs: [], cases: [], locks: {} });
});

test('more: times', () => {
  assert.deepEqual(['10m', '2h', '1d12h', '1 week', '3 days'].map((t) => jobs.duration(t) / MIN), [10, 120, 2160, 10080, 4320]);
  for (const bad of ['', '5', 'soon', '0m', '10y', '400d', '-1h']) assert.throws(() => jobs.duration(bad), /time|Write/, bad);
});

test('more: members are refused on every new staff command', async () => {
  const o = {
    softban: { user: PEER }, tempban: { user: PEER, time: '1d' }, temprole: { user: PEER, role: R.member, time: '1d' }, note: { user: PEER, text: 'x' },
    notes: { user: PEER }, delnote: { user: PEER, number: 1 }, case: { number: 1 }, reason: { number: 1, text: 'x' }, modlogs: { user: PEER },
    lockdown: { mode: 'on' }, vmute: { user: PEER }, vunmute: { user: PEER }, deafen: { user: PEER }, undeafen: { user: PEER }, vkick: { user: PEER },
    giveaway: { time: '1d', winners: 1, prize: 'x' }, gend: {}, greroll: {}, starboard: { stars: 3 }, embed: {}, autoreply: { word: 'x', reply: 'x' },
    delautoreply: { word: 'x' }, autodelete: { after: 1 }, repeat: { every: 1, text: 'x' }, repeats: {}, addform: { name: 'x' }, delform: { name: 'x' }, formpanel: {},
  };
  for (const [name, options] of Object.entries(o)) {
    const r = await run(name, options, LOW);
    assert.match(r.answer, /You need this permission/, name);
    // apart from an automod notice of an earlier test that deletes itself after some seconds
    assert.equal(r.calls.filter((c) => !(c.method === 'DELETE' && c.path.endsWith(`/messages/${id(9999)}`))).length, 1, name);
  }
});

test('more: tempban ends once, also after a retry, and an unban or real ban cancels it', async () => {
  assert.match((await run('tempban', { user: PEER, time: '1d' })).answer, /same as yours/);
  let r = await run('tempban', { user: LOW, time: '1d', reason: 'spam' });
  assert.ok(did(r, 'PUT', `/bans/${LOW}`));
  assert.ok(!did(await later(23 * 60 * MIN), 'DELETE', '/bans/'));
  replies = { [`DELETE /guilds/${G}/bans/`]: () => { throw new Error('Discord is down'); } };
  await later(25 * 60 * MIN);
  assert.equal(data().jobs.length, 1, 'kept for another try');
  replies = {};
  assert.ok(did(await later(26 * 60 * MIN), 'DELETE', `/bans/${LOW}`));
  assert.equal(data().jobs.length, 0);

  await run('tempban', { user: LOW, time: '1d' });
  await run('ban', { user: LOW });
  assert.equal(data().jobs.length, 0, 'a real ban stays');
  await run('tempban', { user: LOW, time: '1d' });
  client.actions.GuildBanRemove.handle({ guild_id: G, user: rawUser(LOW) });
  await settle();
  assert.equal(data().jobs.length, 0, 'unbanned by hand');
});

test('more: softban, temporary role', async () => {
  let r = await run('softban', { user: LOW });
  assert.equal(did(r, 'PUT', `/bans/${LOW}`).body.delete_message_seconds, 86400);
  assert.ok(did(r, 'DELETE', `/bans/${LOW}`));
  assert.match((await run('temprole', { user: LOW, role: R.mod, time: '1h' })).answer, /not below yours/);
  r = await run('temprole', { user: LOW, role: R.member, time: '1h' });
  assert.ok(did(r, 'PUT', `/members/${LOW}/roles/${R.member}`));
  replies = { [`GET /guilds/${G}/members/`]: () => rawMember(LOW, [R.low, R.member]) };
  guild.members._add(rawMember(LOW, [R.low, R.member]));
  assert.ok(did(await later(61 * MIN), 'DELETE', `/members/${LOW}/roles/${R.member}`));
  guild.members._add(rawMember(LOW, [R.low]));
  replies = {};
});

test('more: cases and private notes', async () => {
  let r = await run('warn', { user: LOW, reason: 'first' });
  const { id: number, message: logId } = data().cases.at(-1);
  assert.equal(logged(r)[0].footer.text, `Case #${number}`);
  assert.match((await run('reason', { number, text: 'better' }, OWNER)).answer, /updated/);
  assert.equal(data().cases.at(-1).reason, 'better');
  assert.ok(logId);
  assert.match((await run('case', { number })).raw.data.embeds[0].description, /better/);
  assert.match((await run('modlogs', { user: LOW })).raw.data.embeds[0].description, /Warning/);
  assert.match((await run('case', { number: 9999 })).answer, /no case/);

  await run('note', { user: LOW, text: 'watch them' });
  r = await run('notes', { user: LOW });
  assert.match(r.raw.data.embeds[0].description, /watch them/);
  assert.equal(r.raw.data.flags, 64);
  assert.match((await say(`$notes <@${LOW}>`)).answer, /Use `\/notes`/);
  assert.match((await run('delnote', { user: LOW, number: 1 })).answer, /deleted/);
});

test('more: lock keeps the bot talking, lockdown covers only open channels and goes back', async () => {
  let r = await run('lock');
  const puts = r.calls.filter((c) => c.path.includes(`/channels/${CH}/permissions/`)).map((c) => c.path.split('/').at(-1));
  assert.deepEqual(puts, [BOT, G], 'the bot first, then everyone');
  data().locks = {};
  r = await run('lockdown', { mode: 'on' });
  assert.match(r.answer, /Locked/);
  assert.ok(data().lockdown.length >= 3);
  // Discord would now tell us about the change
  for (const c of data().lockdown) client.actions.ChannelUpdate.handle({ ...chan(c), permission_overwrites: [{ id: G, type: 0, allow: '0', deny: bits(P.SendMessages, P.SendMessagesInThreads) }, { id: BOT, type: 1, allow: bits(P.SendMessages), deny: '0' }] });
  assert.match((await run('lockdown', { mode: 'on' })).answer, /already/);
  assert.match((await say('$unlock')).answer, /Unlocked/);
  client.actions.ChannelUpdate.handle(chan(CH));
  r = await run('lockdown', { mode: 'off' });
  assert.match(r.answer, /Opened/);
  assert.equal(data().lockdown.length, 0);
  for (const c of [CH, LOGS, NEWS]) client.actions.ChannelUpdate.handle(chan(c));
});

const VOICE = id(40);
const inVoice = (u, channel = VOICE) => guild.voiceStates._add({ user_id: u, channel_id: channel, guild_id: G, session_id: 'x' });

test('more: voice commands and voice time', async () => {
  assert.match((await run('vmute', { user: LOW })).answer, /not in a voice/);
  guild.channels.cache.has(VOICE) || client.actions.ChannelCreate.handle({ ...chan(VOICE, 2), bitrate: 64000 });
  inVoice(LOW);
  assert.equal(did(await run('vmute', { user: LOW }), 'PATCH', `/members/${LOW}`).body.mute, true);
  assert.equal(did(await run('undeafen', { user: LOW }), 'PATCH', `/members/${LOW}`).body.deaf, false);
  assert.equal(did(await run('vkick', { user: LOW }), 'PATCH', `/members/${LOW}`).body.channel_id, null);
  data().voice = {};
  const minute = async () => { for (const work of jobs.minutely) await work(guild); };
  await minute();
  assert.deepEqual(data().voice, {}, 'alone does not count');
  inVoice(PEER);
  await minute(); await minute();
  assert.deepEqual(data().voice, { [LOW]: 2, [PEER]: 2 });
  assert.match((await board(() => run('leaderboard', { type: 'voice', time: 'week' }, fresh(423)))).text, /2 min/);
  inVoice(LOW, null); inVoice(PEER, null);
});

test('more: message leaderboard, all time and this week', async (t) => {
  Object.assign(data(), { msgs: {}, week: { of: 0, msgs: {}, voice: {} } });
  await say('one', LOW); await say('two', LOW); await say('three', PEER);
  pictures(t);
  const e = await board(() => run('leaderboard', { type: 'messages' }, fresh(420)));
  assert.match(e.text, /#1 u\d+, 2 messages\. #2 u\d+, 1 messages/);
  assert.match((await board(() => say('$lb messages week', fresh(421)))).text, /this week/);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 8 * 24 * 60 * MIN);
  assert.match((await board(() => run('leaderboard', { type: 'messages', time: 'week' }, fresh(422)))).text, /Nobody/);
  assert.equal(data().msgs[LOW], 2);
});

test('more: giveaway from start to reroll', async () => {
  assert.match((await say('$giveaway 1d 1 Rainbow fish')).raw ? 'ok' : '', /ok/);
  const [gid] = Object.keys(data().giveaways);
  const g = data().giveaways[gid];
  assert.equal(g.prize, 'Rainbow fish');
  const join = async (u) => interact({ type: 3, message: message(gid, '', { author: rawUser(BOT, true) }), data: { custom_id: 'enter', component_type: 2 } }, u);
  await join(LOW); await join(PEER); await join(LOW);
  assert.deepEqual(g.entries, [PEER], 'a second tap leaves');
  await join(LOW);
  memberReply();
  const r = await later(25 * 60 * MIN);
  assert.equal(g.won.length, 1);
  assert.match(r.calls.filter((c) => c.method === 'POST').at(-1).body.content, new RegExp(`<@${g.won[0]}> won`));
  assert.match((await join(OWNER)).answer, /over/);
  await run('greroll');
  assert.deepEqual([...g.won].sort(), [LOW, PEER].sort(), 'the reroll takes somebody else');
  assert.match((await run('greroll')).answer, /Nobody else/);
  replies = {};
});

test('more: poll, reminders', async () => {
  const r = await run('poll', { text: 'Best fish? | Koi | Shark' });
  const { poll } = r.raw.data;
  assert.deepEqual([poll.question.text, poll.answers.length, poll.duration], ['Best fish?', 2, 24]);
  assert.match((await run('poll', { text: 'Why? | One' })).answer, /2 to 10/);

  assert.match((await say('$remind 10m feed the koi', LOW)).answer, /I will remind you/);
  const job = data().jobs.find((j) => j.type === 'remind');
  assert.match((await run('delreminder', { number: job.id }, PEER)).answer, /no reminder/);
  assert.match((await run('reminders', {}, LOW)).answer, /feed the koi/);
  const sent = did(await later(11 * MIN), 'POST', `/channels/${CH}/messages`).body;
  assert.match(sent.content, /feed the koi/);
  assert.deepEqual(sent.allowed_mentions.users, [LOW]);
});

test('more: starboard posts once, counts, and never leaks private channels', async () => {
  await run('starboard', { stars: 2, channel: NEWS });
  const star = async (channel, m, count) => {
    calls.length = 0;
    const c = guild.channels.cache.get(channel);
    const target = c.messages._add(message(m, 'what a catch', { channel_id: channel }));
    const reaction = target.reactions._add({ emoji: { name: '⭐', id: null }, count, me: false, burst_colors: [], count_details: { burst: 0, normal: count } });
    reaction.count = count;
    client.emit('messageReactionAdd', reaction, client.users.cache.get(LOW), {});
    await settle();
    return { calls: calls.slice() };
  };
  assert.ok(!did(await star(CH, id(720), 1), 'POST', NEWS));
  assert.match(did(await star(CH, id(720), 2), 'POST', NEWS).body.embeds[0].description, /what a catch/);
  assert.ok(!did(await star(CH, id(720), 3), 'POST', NEWS), 'only one post');
  client.actions.ChannelCreate.handle({ ...chan(id(61)), permission_overwrites: [{ id: G, type: 0, allow: '0', deny: bits(P.ViewChannel) }] });
  assert.ok(!did(await star(id(61), id(721), 9), 'POST', NEWS));
  await run('starboard', { stars: 0 });
});

test('more: auto-replies, auto-delete, repeating messages', async () => {
  await say('$autoreply codes Look in the news channel');
  assert.match((await say('any CODES?', LOW)).answer, /news channel/);
  assert.equal((await say('codes', LOW)).answer, '', 'quiet for 10 seconds');
  assert.equal((await say('decodes it', LOW)).answer, '');
  await say('$delautoreply codes');

  await run('autodelete', { after: 1, channel: NEWS });
  const snow = (ms) => String((BigInt(Date.now() - ms) - 1420070400000n) << 22n);
  const old = [2 * 60 * MIN, 3 * 60 * MIN, 20 * 24 * 60 * MIN].map((ms, k) => message(snow(ms), 'old', { channel_id: NEWS, pinned: k === 1 }));
  replies = { [`GET /channels/${NEWS}/messages`]: () => old };
  calls.length = 0;
  await require('./auto').clean(guild);
  replies = {};
  const gone = calls.filter((c) => c.method !== 'GET');
  assert.equal(gone.length, 1);
  assert.match(gone[0].path, new RegExp(old[0].id), 'not the pinned one and not the one from 20 days ago');
  await run('autodelete', { after: 0, channel: NEWS });
  assert.deepEqual(data().autodelete, {});

  await run('repeat', { every: 1, text: 'Join the group!' });
  const job = data().jobs.find((j) => j.type === 'repeat');
  job.at = Date.now() - 5 * 60 * MIN; // the bot was off for five hours
  assert.equal((await later(0)).calls.filter((c) => c.method === 'POST').length, 1, 'once, not five times');
  const next = data().jobs.find((j) => j.type === 'repeat');
  assert.ok(next.at > Date.now() && next.at <= Date.now() + 60 * MIN);
  await run('repeats', { delete: next.id });
  assert.equal(data().jobs.length, 0);
});

test('more: embed maker and application forms', async () => {
  const submit = (custom_id, values, by) => interact({
    type: 5, data: { custom_id, components: Object.entries(values).map(([k, value], n) => ({ type: 18, id: n * 2 + 1, component: { type: 4, id: n * 2 + 2, custom_id: k, value } })) },
  }, by);
  const fields = { title: 'Hi', text: 'Hello', color: '#ffd45a', image: '', footer: '' };
  assert.equal((await run('embed', { channel: NEWS })).raw.type, 9);
  assert.equal(did(await submit(`embed:${NEWS}`, fields, MOD), 'POST', NEWS).body.embeds[0].color, 0xffd45a);
  assert.match((await submit(`embed:${NEWS}`, { ...fields, color: 'gold' }, MOD)).answer, /color/);
  assert.match((await submit(`embed:${NEWS}`, fields, LOW)).answer, /You need this permission/);

  await run('addform', { name: 'Moderator', questions: `Why you? | ${'How would you help the players of our games'.padEnd(80, '?')}` });
  assert.match((await press('form:moderator', LOW)).answer, /not picked a channel/);
  await run('setup', { applications: LOGS });
  assert.ok(did(await run('formpanel'), 'POST', `/channels/${CH}/messages`));
  assert.equal((await press('form:moderator', LOW)).raw.type, 9);
  const sent = did(await submit('form:moderator', { q0: 'I am kind', q1: 'Daily' }, LOW), 'POST', LOGS).body;
  assert.equal(sent.embeds[0].fields[0].value, 'I am kind');
  assert.match((await press('form:moderator', LOW)).answer, /still looking/);
  const buttons = JSON.parse(JSON.stringify(sent.components[0])).components;
  const judge = (by) => interact({ type: 3, message: message(id(9997), '', { author: rawUser(BOT, true), embeds: JSON.parse(JSON.stringify(sent.embeds)) }), data: { custom_id: buttons[0].custom_id, component_type: 2 } }, by);
  assert.match((await judge(LOW)).answer, /Manage Roles/);
  replies = { 'POST /users/@me/channels': () => ({ id: id(95), type: 1, recipients: [rawUser(LOW)] }) };
  const r = await judge(MOD);
  await settle();
  assert.match(calls.find((c) => c.path === `/channels/${id(95)}/messages`)?.body.content ?? r.answer, /accepted/);
  assert.match((await judge(MOD)).answer, /already answered/);
  replies = {};
});

test('more: data from an older version gets the new parts', () => {
  const out = execFileSync(process.execPath, ['-e', `
    const s = require('./store'); s.guildData('8').warnings.a = [1]; for (const k of ['jobs', 'cases', 'week']) delete s.guildData('8')[k];
    const g = s.guildData('8'); console.log(JSON.stringify([g.warnings.a, g.jobs, g.cases, g.week.msgs])); process.exit()`], { cwd: __dirname, env: { ...process.env, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'bot-')) } });
  assert.equal(String(out).trim(), '[[1],[],[],{}]');
});

test('more: on start the new commands are saved and old ones on the server are cleared', async (t) => {
  t.mock.method(jobs, 'start', () => {});
  client.application = new (require('discord.js').ClientApplication)(client, { id: BOT });
  calls.length = 0;
  replies = { 'PUT /applications/': () => [] };
  client.emit('clientReady', client);
  await settle(); await settle();
  replies = {};
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.deepEqual(puts.map((c) => [c.path, c.body.length]), [[`/applications/${BOT}/commands`, commands.length], [`/applications/${BOT}/guilds/${G}/commands`, 0]]);
});

test('more: members are refused on the new staff commands', async () => {
  const o = {
    purgebots: {}, purgeimages: {}, purgeuser: { user: PEER }, purgeall: {}, hide: {}, unhide: {}, giverole: { user: PEER, role: R.member }, takerole: { user: PEER, role: R.member },
    createrole: { name: 'x' }, clearsnipe: {}, say: { text: 'x' }, autoreact: { emoji: '🔥' }, prefix: { sign: '!' }, alias: { name: 'x' },
  };
  for (const [name, options] of Object.entries(o)) {
    const r = await run(name, options, LOW);
    assert.match(r.answer, /You need this permission/, name);
    // apart from an automod notice of an earlier test that deletes itself after some seconds
    assert.equal(r.calls.filter((c) => !(c.method === 'DELETE' && c.path.endsWith(`/messages/${id(9999)}`))).length, 1, name);
  }
});

test('more: short names, own names, another prefix', async () => {
  guild.members._add(rawMember(PEER, [R.mod]));
  assert.match((await say(`$mute <@${LOW}> 10m loud`)).answer, /in timeout/);
  assert.match((await say(`$b <@${PEER}>`)).answer, /same as yours/);
  // Discord fails while I look the person up: no ban without the role order check
  guild.members.cache.delete(PEER);
  replies = { [`GET /guilds/${G}/members/`]: () => { throw new Error('Discord is down'); } };
  const r = await say(`$b <@${PEER}>`);
  assert.match(r.answer, /went wrong/);
  assert.ok(!did(r, 'PUT', '/bans/'));
  replies = {};
  guild.members._add(rawMember(PEER, [R.mod]));
  assert.match((await say('$alias gag to')).answer, /now runs/);
  assert.match((await say(`$gag <@${LOW}> 5m`)).answer, /in timeout/);
  assert.match((await say(`$gag <@${LOW}> 5m`, LOW)).answer, /You need this permission/);
  assert.match((await say('$alias ban kick')).answer, /taken/);
  assert.match((await say('$addcommand gag hi')).answer, /already/);
  await say('$prefix !');
  assert.equal((await say('$ping')).answer, '');
  assert.match((await say('!ping')).answer, /Pong/);
  assert.match((await say('!ban')).answer, /`!ban <user>/);
  assert.match((await say('!prefix abc')).answer, /Use signs/);
  await say('!prefix $');
  assert.match((await say('$alias gag')).answer, /Removed/);
  assert.equal((await say('$gag')).answer, '');
});

test('more: purge kinds pick the right messages, purgeall asks first', async () => {
  const snow = (ms) => String((BigInt(Date.now() - ms) - 1420070400000n) << 22n);
  const list = [message(snow(1000), 'a'), message(snow(2000), 'b', { author: rawUser(BOT, true) }), message(snow(3000), 'c', { author: rawUser(PEER) }),
    message(snow(4000), 'd', { attachments: [{ id: '1', filename: 'x.png', size: 1, url: 'x', proxy_url: 'x' }] })];
  const [a, b, c, d] = list.map((m) => m.id);
  replies = { [`GET /channels/${CH}/messages`]: () => list };
  const gone = (r) => r.calls.filter((x) => (x.method === 'DELETE' && x.path.includes(`/channels/${CH}/messages/`)) || x.path.endsWith('bulk-delete')).flatMap((x) => x.body?.messages ?? [x.path.split('/').at(-1)]);
  assert.deepEqual(gone(await run('purgebots')), [b]);
  assert.deepEqual(gone(await run('purgeimages')), [d]);
  assert.deepEqual(gone(await run('purgeuser', { user: PEER })), [c]);
  const asked = await run('purgeall');
  assert.deepEqual(gone(asked), []);
  const button = JSON.parse(JSON.stringify(asked.raw.data.components[0])).components[0].custom_id;
  assert.match((await press(button, PEER)).answer, /Only the person/);
  let round = 0;
  replies = { [`GET /channels/${CH}/messages`]: () => (round++ ? [] : list) };
  await press(button, MOD);
  await settle();
  assert.deepEqual(gone({ calls }), [a, b, c, d]);
  replies = {};
});

test('more: hide and unhide go back, and never open a private channel', async () => {
  let r = await run('hide', { channel: NEWS });
  assert.equal(JSON.parse(JSON.stringify(did(r, 'PUT', `/channels/${NEWS}/permissions/${G}`).body)).deny, bits(P.ViewChannel));
  assert.ok(did(r, 'PUT', `/channels/${NEWS}/permissions/${BOT}`));
  r = await run('unhide', { channel: NEWS });
  assert.match(r.answer, /can see/);
  assert.match((await run('unhide', { channel: NEWS })).answer, /did not hide/);
});

test('more: roles, say, info', async () => {
  guild.members._add(rawMember(LOW, [R.low]));
  assert.ok(did(await run('giverole', { user: LOW, role: R.member }), 'PUT', `/members/${LOW}/roles/${R.member}`));
  assert.match((await run('giverole', { user: LOW, role: R.mod })).answer, /not below yours/);
  guild.members._add(rawMember(LOW, [R.low]));
  assert.match((await run('takerole', { user: LOW, role: R.member })).answer, /don't have/);
  const created = did(await say('$createrole Big Fan color:gold'), 'POST', '/roles').body;
  assert.deepEqual([created.name, JSON.parse(JSON.stringify(created.permissions))], ['Big Fan', '0']);
  const r = await say('$say hello @everyone');
  assert.equal(did(r, 'POST', `/channels/${CH}/messages`).body.content, 'hello @everyone');
  assert.deepEqual(did(r, 'POST', `/channels/${CH}/messages`).body.allowed_mentions.parse, []);
  assert.ok(did(r, 'DELETE', `/messages/${r.id}`));
  guild.memberCount = guild.members.cache.size;
  assert.match((await run('inrole', { role: R.mod })).raw.data.embeds[0].description, new RegExp(PEER));
  const ri = await run('roleinfo', { role: R.mod });
  assert.ok(ri.raw.data.embeds, ri.answer);
  assert.match(ri.raw.data.embeds[0].description, /Members:\*\* 2/);
  for (const name of ['ping', 'botinfo', 'membercount', 'channelinfo']) assert.doesNotMatch((await run(name, {}, LOW)).answer, /❌/, name);
  replies = { 'GET /users/': () => ({ ...rawUser(LOW), banner: 'abc' }) };
  const b = await run('banner', { user: LOW }, PEER);
  assert.ok(b.raw.data.embeds, b.answer);
  assert.match(b.raw.data.embeds[0].image.url, /banners/);
  replies = { [`GET /channels/${CH}/messages`]: () => [message(id(750), 'first!')] };
  assert.match((await run('firstmessage', {}, PEER)).raw.data.embeds[0].description, /first!/);
  replies = {};
  assert.match((await run('invites', {}, LOW)).answer, /I need this permission.*Manage Guild/);
});

test('more: auto-react', async () => {
  assert.match((await say('$ar 🔥 koi')).answer, /I will react/);
  assert.ok(did(await say('nice KOI!', LOW), 'PUT', '/reactions/'));
  assert.ok(!did(await say('nice', LOW), 'PUT', '/reactions/'));
  assert.match((await say('$ar nope')).answer, /normal emoji/);
  await say('$ar 🔥 koi');
  assert.deepEqual(data().autoreact, []);
});

test('more: caption and gif', async (t) => {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const c = createCanvas(500, 250);
  c.getContext('2d').fillRect(0, 0, 90, 90);
  const png = c.toBuffer('image/png');
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(String(url)); return new Response(png); });
  const r = await run('caption', { text: 'when the koi finally bites and you drop the phone', file: '5' }, fresh(401));
  assert.doesNotMatch(r.answer, /❌/);
  await settle();
  assert.match(asked[0], /ex=1&width=1000&height=500/);
  const out = await loadImage(await require('./art').caption({ image: png, text: 'a long text '.repeat(10) }));
  assert.ok(out.width === 500 && out.height > 250);
  const { toGif } = require('./media');
  assert.equal((await toGif(png)).subarray(0, 4).toString(), 'GIF8');
  const clip = execFileSync(require('ffmpeg-static'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=2', '-f', 'webm', '-c:v', 'libvpx', 'pipe:1'], { maxBuffer: 1e8 });
  assert.equal((await toGif(clip)).subarray(0, 4).toString(), 'GIF8');
  await assert.rejects(toGif(Buffer.from('#EXTM3U\nfile:///etc/passwd')), /could not make/);
  assert.match((await run('gif', {}, fresh(402))).answer, /Reply to a picture/);
});

test('more: the backup channel saves the data and gives it back', async (t) => {
  const { restore, backup, state, FILE } = require('./backup');
  const room = guild.channels.cache.find((c) => c.name === '💾┃backup') ?? client.channels._add({ ...chan(id(860)), name: '💾┃backup', permission_overwrites: [{ id: G, type: 0, allow: '0', deny: bits(P.ViewChannel) }] }, guild);
  const mine = data();
  const keep = structuredClone(mine);
  mine.settings.built = { games: [] };
  mine.warnings = { [LOW]: [{ reason: 'spam' }] };
  const text = JSON.stringify(mine);
  const where = `/channels/${room.id}/messages`;
  const copy = message(id(861), '', { author: rawUser(BOT, true), channel_id: room.id, attachments: [{ id: '1', filename: FILE, size: 9, url: 'https://cdn.discordapp.com/b', proxy_url: 'x' }] });
  t.mock.method(globalThis, 'fetch', async () => new Response(text));

  // cannot read the old copy: nothing is overwritten
  state.clear();
  calls.length = 0;
  replies = { [`GET ${where}`]: () => { throw new Error('Discord is down'); } };
  await assert.rejects(backup(guild));
  assert.ok(!calls.some((c) => c.method !== 'GET'));

  replies = { [`GET ${where}`]: () => [copy], [`PATCH ${where}`]: () => copy };
  mine.settings = {};
  mine.warnings = {};
  await restore(guild);
  assert.equal(data().warnings[LOW][0].reason, 'spam');
  calls.length = 0;
  await backup(guild);
  await backup(guild);
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 1);
  replies = {};
  Object.assign(mine, keep);
});

test('more: message logs have their own channel after a build', async () => {
  const { log } = require('./log');
  const { settings } = data();
  const keep = { ...settings };
  const where = async () => { calls.length = 0; await log(guild, 'x', 'x', 0, 'msglogs'); return calls.map((c) => c.path); };
  Object.assign(settings, { logs: LOGS, built: undefined });
  assert.deepEqual(await where(), [`/channels/${LOGS}/messages`]);
  settings.built = { msglogs: NEWS };
  assert.deepEqual(await where(), [`/channels/${NEWS}/messages`]);
  delete settings.logs; // logs turned off
  assert.deepEqual(await where(), []);
  Object.assign(settings, keep);
});

test('more: testwelcome says what is wrong, or posts', async (t) => {
  pictures(t);
  const { settings } = data();
  const keep = settings.welcome;
  delete settings.welcome;
  assert.match((await run('testwelcome', {}, LOW)).answer, /You need this permission/);
  assert.match((await run('testwelcome', {}, OWNER)).answer, /Welcome is off/);
  settings.welcome = id(12345);
  assert.match((await run('testwelcome', {}, PEER)).answer, /deleted/);
  settings.welcome = NEWS;
  calls.length = 0;
  await run('testwelcome', {}, MOD);
  const sent = () => calls.find((c) => c.method === 'POST' && c.path === `/channels/${NEWS}/messages`);
  for (let k = 0; k < 200 && !sent(); k += 1) await settle();
  const post = sent();
  assert.ok(post, JSON.stringify(calls.map((c) => c.body?.content ?? c.path)));
  assert.match(post.body.embeds[0].title, /Welcome to/);
  settings.welcome = keep;
});
