const {
  PermissionFlagsBits: P, MessageFlags, EmbedBuilder, ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const store = require('./store');
const jobs = require('./jobs');
const { cut, who, modLog } = require('./log');
const { BLUE } = require('./theme');
const {
  Oops, TEXT, POST, RISKY, needPerms, needRank, memberOption, why, audit, because, cmd, user, reason, channelOption, choices,
} = require('./lib');

const SNIPE_MS = 5 * 60_000;
const deleted = new Map();
const edited = new Map();

function remember(map, channelId, entry) {
  map.set(channelId, entry);
  setTimeout(() => map.get(channelId) === entry && map.delete(channelId), SNIPE_MS).unref();
}

function snipeReply(i, map, title) {
  const hit = map.get(i.channelId);
  if (!hit) throw new Oops('Nothing to show here from the last 5 minutes.');
  const embed = new EmbedBuilder().setTitle(title).setColor(0xfee75c).setTimestamp(hit.at)
    .setAuthor({ name: hit.name, iconURL: hit.avatar }).setDescription(hit.text);
  return i.reply({ embeds: [embed] });
}

async function lockChannel(channel, locked, auditReason) {
  const { guild } = channel;
  const { everyone } = guild.roles;
  const { locks, settings } = store.guildData(guild.id);
  const now = channel.permissionOverwrites.cache.get(everyone.id);
  const state = (flag) => (now?.allow.has(flag) ? true : now?.deny.has(flag) ? false : null);
  if (locked === (state(P.SendMessages) === false)) throw new Oops(`${channel} is already ${locked ? 'locked' : 'open'}.`);

  const before = { SendMessages: state(P.SendMessages), SendMessagesInThreads: state(P.SendMessagesInThreads) };
  const next = locked
    ? { SendMessages: false, SendMessagesInThreads: false }
    : locks[channel.id] ?? { SendMessages: null, SendMessagesInThreads: null };
  // Locking @everyone also silences the bot and the staff, who then could not unlock it from there.
  const staff = guild.roles.cache.get(settings.built?.staff);
  if (locked) for (const keep of [guild.members.me, staff]) if (keep) await channel.permissionOverwrites.edit(keep, { SendMessages: true }, { reason: auditReason });
  await channel.permissionOverwrites.edit(everyone, next, { reason: auditReason });
  if (locked) locks[channel.id] = before;
  else delete locks[channel.id];
  store.save();
}

async function setLock(i, locked) {
  const channel = i.options.getChannel('channel') ?? i.channel;
  if (!TEXT.includes(channel.type)) throw new Oops('Use this on a normal text channel.');
  await i.deferReply();
  await lockChannel(channel, locked, audit(i));
  await i.editReply(`${locked ? '🔒 Locked' : '🔓 Unlocked'} ${channel}.${because(why(i))}`);
  await modLog(i.guild, locked ? 'Channel locked' : 'Channel unlocked', { target: `${channel}`, mod: who(i.user), reason: why(i) });
}

async function purge(i, target, test) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const recent = await i.channel.messages.fetch({ limit: 100, before: i.message?.id });
  const pick = recent.filter((m) => !m.pinned && test(m)).first(i.options.getInteger('count') ?? 100);
  const gone = await i.channel.bulkDelete(pick, true);
  await i.editReply(`🧹 Deleted ${gone.size} message(s). Pinned messages and ones older than 14 days stay.`);
  await modLog(i.guild, 'Purge', { target, mod: who(i.user), details: `**Deleted:** ${gone.size} in ${i.channel}` });
}

const settingsText = (s) => [
  `**Logs:** ${s.logs ? `<#${s.logs}>` : 'off'}`,
  `**Welcome:** ${s.welcome ? `<#${s.welcome}>` : 'off'}`,
  `**Leave:** ${s.leave ? `<#${s.leave}>` : 'off'}`,
  `**Applications:** ${s.apps ? `<#${s.apps}>` : 'off'}`,
  `**Role for new members:** ${s.role ? `<@&${s.role}>` : 'off'}`,
  !store.lasts && '⚠️ No volume is attached on Railway, so settings and warnings are lost on every restart.',
].filter(Boolean).join('\n');

const commands = [
  {
    data: cmd('ban', 'Ban someone', P.BanMembers).addUserOption(user).addStringOption(reason)
      .addIntegerOption((o) => choices(o.setName('delete_messages').setDescription('Also delete their messages from the last…'),
        [['Hour', 3600], ['Day', 86400], ['Week', 604800]])),
    member: P.BanMembers, bot: P.BanMembers,
    async run(i) {
      const target = i.options.getUser('user');
      const member = i.options.getMember('user');
      if (member) needRank(i.member, member);
      await i.deferReply();
      await i.guild.bans.create(target.id, { reason: audit(i), deleteMessageSeconds: i.options.getInteger('delete_messages') ?? 0 });
      jobs.drop(i.guildId, (j) => j.type === 'unban' && j.user === target.id); // from now on it is for good
      await i.editReply(`🔨 Banned <@${target.id}>.${because(why(i))}`);
      await modLog(i.guild, 'Ban', { target: who(target), mod: who(i.user), reason: why(i) });
    },
  },
  {
    data: cmd('unban', 'Remove a ban', P.BanMembers)
      .addStringOption((o) => o.setName('user').setDescription('Pick from the list, or paste a user ID').setRequired(true).setAutocomplete(true))
      .addStringOption(reason),
    member: P.BanMembers, bot: P.BanMembers,
    async complete(i) {
      const typed = i.options.getFocused().toLowerCase();
      const bans = await i.guild.bans.fetch({ limit: 1000 });
      return bans.filter((b) => b.user.username.toLowerCase().includes(typed) || b.user.id.startsWith(typed))
        .first(25).map((b) => ({ name: b.user.username, value: b.user.id }));
    },
    async run(i) {
      const id = i.options.getString('user').trim();
      if (!/^\d{17,20}$/.test(id)) throw new Oops('Pick a name from the list, or paste a user ID.');
      const ban = await i.guild.bans.fetch({ user: id, force: true }).catch((e) => {
        if (e.code === 10026) throw new Oops('That person is not banned.');
        throw e;
      });
      await i.guild.bans.remove(id, audit(i));
      await i.reply(`✅ Unbanned <@${id}>.${because(why(i))}`);
      await modLog(i.guild, 'Unban', { target: who(ban.user), mod: who(i.user), reason: why(i) });
    },
  },
  {
    data: cmd('kick', 'Kick someone', P.KickMembers).addUserOption(user).addStringOption(reason),
    member: P.KickMembers, bot: P.KickMembers,
    async run(i) {
      const target = memberOption(i);
      needRank(i.member, target);
      await target.kick(audit(i));
      await i.reply(`👢 Kicked <@${target.id}>.${because(why(i))}`);
      await modLog(i.guild, 'Kick', { target: who(target.user), mod: who(i.user), reason: why(i) });
    },
  },
  {
    data: cmd('timeout', 'Stop someone from talking for a while', P.ModerateMembers).addUserOption(user)
      .addIntegerOption((o) => choices(o.setName('time').setDescription('How long').setRequired(true),
        [['1 minute', 1], ['5 minutes', 5], ['10 minutes', 10], ['30 minutes', 30], ['1 hour', 60], ['6 hours', 360],
          ['12 hours', 720], ['1 day', 1440], ['3 days', 4320], ['1 week', 10080], ['2 weeks', 20160]]))
      .addStringOption(reason),
    member: P.ModerateMembers, bot: P.ModerateMembers,
    async run(i) {
      const target = memberOption(i);
      needRank(i.member, target);
      if (target.permissions.has(P.Administrator)) throw new Oops('Discord does not allow a timeout on administrators.');
      const until = Date.now() + i.options.getInteger('time') * 60_000;
      await target.disableCommunicationUntil(until, audit(i));
      const ends = `<t:${Math.floor(until / 1000)}:R>`;
      await i.reply(`🔇 <@${target.id}> is in timeout. It ends ${ends}.${because(why(i))}`);
      await modLog(i.guild, 'Timeout', { target: who(target.user), mod: who(i.user), reason: why(i), details: `**Ends:** ${ends}` });
    },
  },
  {
    data: cmd('untimeout', 'End a timeout', P.ModerateMembers).addUserOption(user).addStringOption(reason),
    member: P.ModerateMembers, bot: P.ModerateMembers,
    async run(i) {
      const target = memberOption(i);
      needRank(i.member, target);
      if (!target.isCommunicationDisabled()) throw new Oops('That person is not in timeout.');
      await target.timeout(null, audit(i));
      await i.reply(`🔊 Timeout ended for <@${target.id}>.`);
      await modLog(i.guild, 'Timeout ended', { target: who(target.user), mod: who(i.user), reason: why(i) });
    },
  },
  {
    data: cmd('warn', 'Warn someone', P.ModerateMembers).addUserOption(user).addStringOption((o) => reason(o).setRequired(true)),
    member: P.ModerateMembers, bot: [],
    async run(i) {
      const target = memberOption(i);
      needRank(i.member, target, false);
      if (target.user.bot) throw new Oops("Bots can't be warned.");
      const list = (store.guildData(i.guildId).warnings[target.id] ??= []);
      list.push({ id: (list.at(-1)?.id ?? 0) + 1, by: i.user.id, reason: why(i), at: Date.now() });
      store.save();
      await i.reply({
        content: `⚠️ <@${target.id}>, you got a warning (${list.length} in total).${because(why(i))}`,
        allowedMentions: { users: [target.id] },
      });
      await modLog(i.guild, 'Warning', { target: who(target.user), mod: who(i.user), reason: why(i), details: `**Total:** ${list.length}` });
    },
  },
  {
    data: cmd('warnings', "Show someone's warnings", P.ModerateMembers).addUserOption(user),
    member: P.ModerateMembers, bot: [],
    async run(i) {
      const target = i.options.getUser('user');
      const list = store.guildData(i.guildId).warnings[target.id] ?? [];
      const lines = list.slice(-10).map((w) => `**#${w.id}** <t:${Math.floor(w.at / 1000)}:d> by <@${w.by}>: ${w.reason}`);
      const embed = new EmbedBuilder().setTitle(`${list.length} warning(s)`).setColor(0xfee75c)
        .setDescription(`<@${target.id}>\n${lines.join('\n') || 'Clean.'}`);
      if (list.length > 10) embed.setFooter({ text: 'Showing the newest 10' });
      await i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },
  },
  {
    data: cmd('clearwarnings', "Clear someone's warnings", P.ModerateMembers).addUserOption(user)
      .addIntegerOption((o) => o.setName('number').setDescription('Only this warning number (all if left empty)').setMinValue(1)),
    member: P.ModerateMembers, bot: [],
    async run(i) {
      const target = i.options.getUser('user');
      const number = i.options.getInteger('number');
      const member = i.options.getMember('user');
      if (member) needRank(i.member, member, false);
      const { warnings } = store.guildData(i.guildId);
      const list = warnings[target.id] ?? [];
      const keep = number ? list.filter((w) => w.id !== number) : [];
      if (keep.length === list.length) throw new Oops('No such warning.');
      if (keep.length) warnings[target.id] = keep;
      else delete warnings[target.id];
      store.save();
      const what = number ? `warning #${number}` : `${list.length} warning(s)`;
      await i.reply(`🧹 Cleared ${what} for <@${target.id}>.`);
      await modLog(i.guild, 'Warnings cleared', { target: who(target), mod: who(i.user), details: `**Cleared:** ${what}` });
    },
  },
  {
    data: cmd('purge', 'Delete many messages at once', P.ManageMessages)
      .addIntegerOption((o) => o.setName('count').setDescription('How many (1 to 100)').setMinValue(1).setMaxValue(100).setRequired(true))
      .addUserOption((o) => o.setName('user').setDescription('Only messages from this person')),
    member: P.ManageMessages, bot: [P.ViewChannel, P.ManageMessages, P.ReadMessageHistory],
    async run(i) {
      const from = i.options.getUser('user');
      await purge(i, from ? who(from) : 'Everyone', (m) => !from || m.author.id === from.id);
    },
  },
  {
    data: cmd('slowmode', 'Set the wait time between messages', P.ManageChannels)
      .addIntegerOption((o) => o.setName('seconds').setDescription('0 turns it off').setMinValue(0).setMaxValue(21600).setRequired(true))
      .addChannelOption(channelOption),
    member: P.ManageChannels, bot: [P.ViewChannel, P.ManageChannels],
    async run(i) {
      const channel = i.options.getChannel('channel') ?? i.channel;
      const seconds = i.options.getInteger('seconds');
      await channel.setRateLimitPerUser(seconds, audit(i));
      await i.reply(seconds ? `🐌 Slowmode in ${channel}: ${seconds} seconds.` : `Slowmode is off in ${channel}.`);
      await modLog(i.guild, 'Slowmode', { target: `${channel}`, mod: who(i.user), details: `**Wait:** ${seconds} seconds` });
    },
  },
  {
    data: cmd('lock', 'Stop members from writing in a channel', P.ManageChannels).addChannelOption(channelOption).addStringOption(reason),
    member: P.ManageChannels, bot: [P.ViewChannel, P.ManageChannels, P.ManageRoles],
    run: (i) => setLock(i, true),
  },
  {
    data: cmd('unlock', 'Let members write in a channel again', P.ManageChannels).addChannelOption(channelOption).addStringOption(reason),
    member: P.ManageChannels, bot: [P.ViewChannel, P.ManageChannels, P.ManageRoles],
    run: (i) => setLock(i, false),
  },
  {
    data: cmd('announce', 'Post an announcement', P.ManageGuild)
      .addChannelOption((o) => channelOption(o).setDescription('Where to post it').setRequired(true))
      .addRoleOption((o) => o.setName('ping').setDescription('Role to ping, or @everyone (nobody if left empty)')),
    member: [P.ManageGuild, P.ViewChannel, P.SendMessages], bot: POST,
    async run(i) {
      const channel = i.options.getChannel('channel');
      const role = i.options.getRole('ping');
      checkPing(i, channel, role);
      await i.showModal(this.modal([channel.id, role?.id ?? '']), `announce:${channel.id}:${role?.id ?? ''}`);
    },
    modal: ([channelId, roleId]) => new ModalBuilder().setCustomId(`announce:${channelId}:${roleId}`).setTitle('Announcement')
      .addLabelComponents(
        new LabelBuilder().setLabel('Title').setTextInputComponent(
          new TextInputBuilder().setCustomId('title').setStyle(TextInputStyle.Short).setMaxLength(200)),
        new LabelBuilder().setLabel('Message').setTextInputComponent(
          new TextInputBuilder().setCustomId('text').setStyle(TextInputStyle.Paragraph).setMaxLength(4000)),
      ),
    async submit(i, [channelId, roleId]) {
      const channel = i.guild.channels.cache.get(channelId);
      const role = roleId ? i.guild.roles.cache.get(roleId) : null;
      if (!channel || (roleId && !role)) throw new Oops('That channel or role is gone.');
      needPerms(channel, i.member, i.guild.members.me, this.member, this.bot);
      checkPing(i, channel, role);
      const everyone = role?.id === i.guildId;
      const embed = new EmbedBuilder().setTitle(i.fields.getTextInputValue('title')).setColor(BLUE).setTimestamp()
        .setDescription(i.fields.getTextInputValue('text'))
        .setFooter({ text: i.guild.name, iconURL: i.guild.iconURL() ?? undefined });
      await channel.send({
        content: role ? (everyone ? '@everyone' : `<@&${role.id}>`) : undefined,
        embeds: [embed],
        allowedMentions: everyone ? { parse: ['everyone'] } : { roles: role ? [role.id] : [] },
      });
      await i.reply({ content: `📢 Posted in ${channel}.`, flags: MessageFlags.Ephemeral });
      await modLog(i.guild, 'Announcement', { target: `${channel}`, mod: who(i.user), reason: embed.data.title });
    },
  },
  {
    // No own permission check, so the owner can open these two to everyone in Server Settings > Integrations.
    data: cmd('snipe', 'Show the last deleted message here', P.ManageMessages),
    member: [], bot: [],
    run: (i) => snipeReply(i, deleted, 'Last deleted message'),
  },
  {
    data: cmd('editsnipe', 'Show the last edited message here, before the edit', P.ManageMessages),
    member: [], bot: [],
    run: (i) => snipeReply(i, edited, 'Before the last edit'),
  },
  {
    data: cmd('setup', 'Pick channels and roles, or see what is set', P.ManageGuild)
      .addChannelOption((o) => o.setName('logs').setDescription('Staff-only channel for moderation logs').addChannelTypes(...TEXT))
      .addChannelOption((o) => o.setName('welcome').setDescription('Channel for welcome messages').addChannelTypes(...TEXT))
      .addChannelOption((o) => o.setName('leave').setDescription('Channel for leave messages').addChannelTypes(...TEXT))
      .addChannelOption((o) => o.setName('applications').setDescription('Staff-only channel for applications').addChannelTypes(...TEXT))
      .addRoleOption((o) => o.setName('role').setDescription('Role every new member gets'))
      .addStringOption((o) => choices(o.setName('turn_off').setDescription('Turn one of them off'),
        [['Logs', 'logs'], ['Welcome', 'welcome'], ['Leave', 'leave'], ['Applications', 'apps'], ['Role for new members', 'role']])),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const { settings } = store.guildData(i.guildId);
      const { me } = i.guild.members;
      const next = {};
      for (const name of ['logs', 'welcome', 'leave', 'applications']) {
        const channel = i.options.getChannel(name);
        if (!channel) continue;
        needPerms(channel, i.member, me, P.ViewChannel, POST);
        next[name === 'applications' ? 'apps' : name] = channel.id;
      }
      const role = i.options.getRole('role');
      if (role) {
        if (!i.memberPermissions.has(P.ManageRoles)) throw new Oops('You need this permission: Manage Roles.');
        if (!me.permissions.has(P.ManageRoles)) throw new Oops('I need this permission: Manage Roles.');
        if (role.id === i.guildId || role.managed) throw new Oops("That role can't be given to people.");
        if (role.permissions.any(RISKY)) throw new Oops('That role has staff permissions, so I will not give it to every new member.');
        if (me.roles.highest.comparePositionTo(role) <= 0) throw new Oops('That role is above mine. Move my role higher in Server Settings > Roles.');
        if (i.user.id !== i.guild.ownerId && i.member.roles.highest.comparePositionTo(role) <= 0) throw new Oops('That role is not below yours.');
        next.role = role.id;
      }
      Object.assign(settings, next);
      const off = i.options.getString('turn_off');
      if (off) delete settings[off];
      if (off || Object.keys(next).length) {
        store.save();
        await i.reply({ content: `✅ Saved.\n${settingsText(settings)}`, flags: MessageFlags.Ephemeral });
        await modLog(i.guild, 'Settings changed', { mod: who(i.user), reason: 'Setup', details: settingsText(settings) });
      } else {
        await i.reply({ content: settingsText(settings), flags: MessageFlags.Ephemeral });
      }
    },
  },
];

function checkPing(i, channel, role) {
  if (!role || (role.mentionable && role.id !== i.guildId)) return;
  needPerms(channel, i.member, i.guild.members.me, P.MentionEveryone, P.MentionEveryone);
}

module.exports = { title: 'Moderation', commands, lockChannel, purge, remember, deleted, edited };
