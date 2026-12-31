const {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits: P,
} = require('discord.js');
const store = require('./store');
const art = require('./art');
const tickets = require('./tickets');
const { who, modLog } = require('./log');
const { Oops, INVITE, emojiOf, cmd, names } = require('./lib');
const { STUDIO, BLUE, GOLD, LEVELS, ROLES, CHANNELS, FIRST_GAME, RULES } = require('./theme');

const MOD = [P.KickMembers, P.ModerateMembers, P.ManageMessages, P.MuteMembers, P.DeafenMembers, P.MoveMembers];
const SEE = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.Connect, P.Speak];
const MUTE = [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads];
const MAX_PINGS = 25; // buttons on one message

function overwrites(guild, spec, built) {
  if (!spec.read && !spec.private && !spec.booster) return [];
  const booster = guild.roles.premiumSubscriberRole;
  return [
    { id: guild.id, deny: spec.read ? MUTE : [P.ViewChannel] },
    { id: guild.client.user.id, allow: SEE },
    { id: built.staff, allow: SEE },
    ...(spec.booster && booster ? [{ id: booster.id, allow: SEE }] : []),
  ];
}

const withBanner = (title, embed, more = {}) => ({
  files: [new AttachmentBuilder(art.banner(title), { name: 'banner.png' })],
  embeds: [embed.setImage('attachment://banner.png')],
  ...more,
});

function pingPanel(guild) {
  const { built } = store.guildData(guild.id).settings;
  const pings = [
    ...ROLES.filter((r) => r.ping).map((r) => ({ id: built[r.key], label: r.ping, emoji: r.name.split(' ')[0] })),
    ...built.games.map((g) => ({ id: g.role, label: g.name, emoji: g.emoji })),
  ].filter((p) => guild.roles.cache.has(p.id));
  const rows = [];
  for (let n = 0; n < pings.length; n += 5) {
    rows.push(new ActionRowBuilder().addComponents(pings.slice(n, n + 5).map((p) => (
      new ButtonBuilder().setCustomId(`role:${p.id}`).setLabel(p.label).setEmoji(p.emoji).setStyle(ButtonStyle.Primary)))));
  }
  return rows;
}

const POSTS = {
  rules: () => withBanner('Rules', new EmbedBuilder().setColor(BLUE)
    .setDescription(RULES.map(([title, text], n) => `**${n + 1}. ${title}**\n${text}`).join('\n\n'))),
  roles: (guild) => withBanner('Pick your pings', new EmbedBuilder().setColor(BLUE)
    .setDescription('Tap a button to get a role, tap again to remove it.\nYou only get pinged for what you pick.'), { components: pingPanel(guild) }),
  tickets: () => tickets.panel(),
  levels: (guild, built) => withBanner('Levels', new EmbedBuilder().setColor(GOLD)
    .setDescription(`Chat to earn XP. Boosters earn 1.5x.\n\n${LEVELS.map(([at]) => `<@&${built[`level${at}`]}> level **${at}**`).join('\n')}\n\nType \`$rank\` to see your card.`)),
  boostchat: () => withBanner('Thank you, boosters!', new EmbedBuilder().setColor(0xff9ee0)
    .setDescription('**What you get**\n💎 This lounge, booster media and booster voice\n📈 1.5x XP')),
};

async function makeRole(guild, built, key, options) {
  if (guild.roles.cache.has(built[key])) return false;
  built[key] = (await guild.roles.create({ permissions: [], ...options, reason: 'Server build' })).id;
  store.save();
  return true;
}

async function makeCategory(guild, built, category) {
  let made = 0;
  if (!guild.channels.cache.has(built[category.key])) {
    built[category.key] = (await guild.channels.create({
      name: category.name, type: ChannelType.GuildCategory, permissionOverwrites: overwrites(guild, category, built),
    })).id;
    store.save();
  }
  for (const spec of category.channels) {
    if (guild.channels.cache.has(built[spec.key])) continue;
    const channel = await guild.channels.create({
      name: spec.name, type: spec.voice ? ChannelType.GuildVoice : ChannelType.GuildText, parent: built[category.key],
      topic: spec.voice ? undefined : spec.topic, permissionOverwrites: overwrites(guild, spec, built),
    });
    built[spec.key] = channel.id;
    store.save();
    made += 1;
    if (POSTS[spec.key]) {
      const post = await channel.send(await POSTS[spec.key](guild, built));
      if (spec.key === 'roles') { built.rolesMessage = post.id; store.save(); }
    }
  }
  return made;
}

async function addGame(guild, { name, emoji }) {
  const { built } = store.guildData(guild.id).settings;
  const key = `game_${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}`;
  if (built.games.some((g) => g.key === key)) return 0;
  await makeRole(guild, built, `${key}_role`, { name: `${emoji} ${name} Ping` });
  const made = await makeCategory(guild, built, {
    key, name: `${emoji} ${name.toUpperCase()}`, channels: [
      { key: `${key}_updates`, name: `${emoji}┃updates`, read: true },
      { key: `${key}_chat`, name: '💬┃game-chat' },
      { key: `${key}_ideas`, name: '💡┃ideas' },
    ],
  });
  built.games.push({ key, name, emoji, role: built[`${key}_role`] });
  store.save();
  const panel = await guild.channels.cache.get(built.roles)?.messages.fetch(built.rolesMessage).catch(() => null);
  if (panel) await panel.edit({ components: pingPanel(guild) });
  return made;
}

// New roles start at the bottom in the order Discord likes. Puts them in our order, below every role that was there before.
async function sortRoles(guild, built, fresh) {
  const top = guild.members.me.roles.highest;
  const old = guild.roles.cache.filter((r) => r.id !== guild.id && !fresh.includes(r.id) && r.comparePositionTo(top) < 0)
    .sort((a, b) => a.comparePositionTo(b)).map((r) => r.id);
  await guild.roles.setPositions([...fresh.toReversed(), ...old].map((role, n) => ({ role, position: n + 1 })));
}

const busy = new Set();
async function alone(guild, work) {
  if (busy.has(guild.id)) throw new Oops('I am already building. Give me a minute.');
  busy.add(guild.id);
  try { return await work(); } finally { busy.delete(guild.id); }
}

function needAll(guild) {
  const missing = guild.members.me.permissions.missing(INVITE);
  if (missing.length) throw new Oops(`I need these permissions first: ${names(missing)}. Use the invite link from my log again.`);
}

async function go(i) {
  if (!i.memberPermissions.has(P.Administrator)) throw new Oops('Only administrators can do this.');
  needAll(i.guild);
  await alone(i.guild, async () => {
    await i.update({ content: '🔨 Building… this takes about a minute.', embeds: [], components: [] });
    const { guild } = i;
    const { settings } = store.guildData(guild.id);
    const built = (settings.built ??= { games: [] });
    const fresh = [];
    for (const r of ROLES) {
      const options = { name: r.name, colors: r.color ? { primaryColor: r.color } : undefined, hoist: !!r.hoist, permissions: r.mod ? MOD : [] };
      if (await makeRole(guild, built, r.key, options)) fresh.push(built[r.key]);
    }
    // Only the order in the list: if Discord says no, the rest must still be built
    let sorted = true;
    if (fresh.length) await sortRoles(guild, built, fresh).catch((e) => { sorted = false; console.error('Role order:', e.message); });
    let made = 0;
    for (const category of CHANNELS) {
      made += await makeCategory(guild, built, category);
      if (category.key === 'c_news' && !built.games.length) made += await addGame(guild, FIRST_GAME);
    }
    settings.logs ??= built.logs;
    settings.apps ??= built.apps;
    settings.starboard ??= built.starboard;
    settings.welcome ??= built.welcome;
    settings.leave ??= built.welcome;
    settings.role ??= built.member;
    settings.automod ??= { invites: true, spam: true, mentions: true };
    store.save();
    await i.editReply(`✅ Done: ${fresh.length} roles and ${made} channels.\nGive yourself <@&${built.owner}> and your team <@&${built.staff}>. To add a game: \`/addgame\`${sorted ? '' : '\nI could not sort the roles. Drag them into order in Server Settings > Roles.'}`);
    await modLog(guild, 'Server built', { mod: who(i.user), reason: 'Build', details: `${fresh.length} roles, ${made} channels` });
  });
}

async function toggle(i, [id]) {
  const { built } = store.guildData(i.guildId).settings;
  const allowed = [...ROLES.filter((r) => r.ping).map((r) => built?.[r.key]), ...(built?.games ?? []).map((g) => g.role)];
  if (!allowed.includes(id) || !i.guild.roles.cache.has(id)) throw new Oops('That role is gone.');
  const has = i.member.roles.cache.has(id);
  await i.member.roles[has ? 'remove' : 'add'](id, 'Picked in the roles channel');
  await i.reply({ content: has ? `Removed <@&${id}>.` : `You got <@&${id}>!`, flags: MessageFlags.Ephemeral });
}

// The booster role only exists after the first boost, so the lounge opens for it then.
async function onRole(role) {
  if (!role.tags?.premiumSubscriberRole) return;
  const { built } = store.guildData(role.guild.id).settings;
  const keys = CHANNELS.flatMap((c) => [c, ...c.channels]).filter((c) => c.booster).map((c) => c.key);
  for (const key of keys) {
    const channel = role.guild.channels.cache.get(built?.[key]);
    await channel?.permissionOverwrites.edit(role, { ViewChannel: true, Connect: true, Speak: true, SendMessages: true, AttachFiles: true, ReadMessageHistory: true });
  }
}

const commands = [
  {
    data: cmd('build', 'Set up the whole server: roles, channels, tickets, levels', P.Administrator),
    member: P.Administrator, bot: [],
    async run(i) {
      needAll(i.guild);
      const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Build the ${STUDIO} server?`).setDescription([
        `**Roles:** ${ROLES.map((r) => r.name).join(', ')}`,
        ...CHANNELS.map((c) => `**${c.name}**\n${c.channels.map((x) => x.name).join('  ')}`),
        `**${FIRST_GAME.emoji} ${FIRST_GAME.name.toUpperCase()}**\nupdates, game-chat, ideas`,
        'Your own channels and roles stay as they are. Nothing is deleted.',
      ].join('\n\n'));
      await i.reply({
        embeds: [embed], flags: MessageFlags.Ephemeral,
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('build').setLabel('Build it').setEmoji('🔨').setStyle(ButtonStyle.Success))],
      });
    },
  },
  {
    data: cmd('addgame', 'Add channels and a ping role for another game', P.Administrator)
      .addStringOption((o) => o.setName('emoji').setDescription('One emoji for the game').setMaxLength(8).setRequired(true))
      .addStringOption((o) => o.setName('name').setDescription('Name of the game').setMaxLength(40).setRequired(true)),
    member: P.Administrator, bot: [],
    async run(i) {
      const { built } = store.guildData(i.guildId).settings;
      if (!built?.staff) throw new Oops('Run /build first.');
      const emoji = i.options.getString('emoji');
      const name = i.options.getString('name');
      if (emojiOf(i.guild, emoji) !== emoji || emoji.startsWith('<')) throw new Oops('The first part must be one normal emoji, like 🎣.');
      if (ROLES.filter((r) => r.ping).length + built.games.length >= MAX_PINGS) throw new Oops('No room for more games on the roles panel.');
      needAll(i.guild);
      await alone(i.guild, async () => {
        await i.deferReply();
        const made = await addGame(i.guild, { name, emoji });
        await i.editReply(made ? `${emoji} **${name}** is in!` : 'That game is already here.');
        if (made) await modLog(i.guild, 'Game added', { target: name, mod: who(i.user), reason: 'New game' });
      });
    },
  },
];

module.exports = { title: 'Server', commands, buttons: { build: go, role: toggle }, onRole, pingPanel };
