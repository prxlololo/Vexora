const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits: P,
} = require('discord.js');
const store = require('./store');
const jobs = require('./jobs');
const { cut, who, modLog, caseEmbed } = require('./log');
const { lockChannel, purge, deleted, edited } = require('./commands');
const { Oops, TEXT, needPerms, needRank, needRole, changeRole, memberOption, why, audit, because, cmd, user, reason, channelOption, choices } = require('./lib');
const { BLUE } = require('./theme');

const time = (o) => o.setName('time').setDescription('Like 10m, 2h, 3d or 1w').setMaxLength(20).setRequired(true);
const day = (at) => `<t:${Math.floor(at / 1000)}:d>`;
const hush = { flags: MessageFlags.Ephemeral };

jobs.kinds.unban = async (guild, job) => {
  await guild.bans.remove(job.user, 'Temporary ban is over').catch((e) => { if (e.code !== 10026) throw e; }); // 10026: not banned any more
  await modLog(guild, 'Temporary ban over', { target: `<@${job.user}>`, mod: who(guild.client.user), reason: 'The time is up' });
};
jobs.kinds.unrole = async (guild, job) => {
  const member = await guild.members.fetch(job.user).catch((e) => { if (e.code !== 10007) throw e; }); // 10007: they left
  if (member?.roles.cache.has(job.role)) await member.roles.remove(job.role, 'Temporary role is over');
};

// name, what it says, permission, what it does
const VOICE = [
  ['vmute', 'Mute someone in voice', P.MuteMembers, '🔇 Voice muted', (v, r) => v.setMute(true, r)],
  ['vunmute', 'Unmute someone in voice', P.MuteMembers, '🔊 Voice unmuted', (v, r) => v.setMute(false, r)],
  ['deafen', 'Deafen someone in voice', P.DeafenMembers, '🙉 Deafened', (v, r) => v.setDeaf(true, r)],
  ['undeafen', 'Undeafen someone in voice', P.DeafenMembers, '👂 Undeafened', (v, r) => v.setDeaf(false, r)],
  ['vkick', 'Throw someone out of voice', P.MoveMembers, '👢 Kicked from voice', (v, r) => v.disconnect(r)],
].map(([name, text, perm, said, act]) => ({
  data: cmd(name, text, perm).addUserOption(user).addStringOption(reason),
  member: perm, bot: [],
  async run(i) {
    const target = memberOption(i);
    needRank(i.member, target);
    const { channel } = target.voice;
    if (!channel) throw new Oops('That person is not in a voice channel.');
    needPerms(channel, i.member, i.guild.members.me, perm, [P.ViewChannel, perm]);
    await act(target.voice, audit(i));
    await i.reply(`${said}: <@${target.id}>.${because(why(i))}`);
    await modLog(i.guild, said.replace(/^\S+ /, ''), { target: who(target.user), mod: who(i.user), reason: why(i) });
  },
}));

function findCase(i) {
  const hit = store.guildData(i.guildId).cases.find((c) => c.id === i.options.getInteger('number'));
  if (!hit) throw new Oops('There is no case with that number.');
  return hit;
}
const caseNumber = (o) => o.setName('number').setDescription('Case number').setMinValue(1).setRequired(true);

const count = (o) => o.setName('count').setDescription('How many (1 to 100)').setMinValue(1).setMaxValue(100);
const CLEAN = [P.ViewChannel, P.ManageMessages, P.ReadMessageHistory];
const PURGES = [
  ['purgebots', 'Delete messages from bots', 'Bots', (m) => m.author.bot],
  ['purgeimages', 'Delete messages with pictures or files', 'Pictures and files', (m) => m.attachments.size > 0],
].map(([name, text, target, test]) => ({
  data: cmd(name, text, P.ManageMessages).addIntegerOption(count), member: P.ManageMessages, bot: CLEAN, run: (i) => purge(i, target, test),
}));

async function purgeAll(i, [by, channelId]) {
  if (i.user.id !== by || i.channelId !== channelId) throw new Oops('Only the person who asked can do this.');
  needPerms(i.channel, i.member, i.guild.members.me, [P.ManageMessages, P.ManageChannels], CLEAN);
  await i.update({ content: '🧹 Deleting…', components: [] });
  let gone = 0;
  // shortcut: stops at 1000 messages, run it again for more
  for (let round = 0; round < 10; round += 1) {
    const recent = (await i.channel.messages.fetch({ limit: 100, cache: false })).filter((m) => !m.pinned && m.id !== i.message.id);
    const { size } = recent.size ? await i.channel.bulkDelete(recent, true) : recent;
    gone += size;
    if (!size) break;
  }
  await i.editReply(`🧹 Deleted ${gone} message(s). Pinned messages and ones older than 14 days stay.`);
  await modLog(i.guild, 'Purge all', { target: 'Everyone', mod: who(i.user), details: `**Deleted:** ${gone} in ${i.channel}` });
}

async function setHidden(i, hide) {
  const channel = i.options.getChannel('channel') ?? i.channel;
  if (!TEXT.includes(channel.type)) throw new Oops('Use this on a normal text channel.');
  const { everyone } = i.guild.roles;
  const { hides, settings } = store.guildData(i.guildId);
  if (hide && !channel.permissionsFor(everyone).has(P.ViewChannel)) throw new Oops(`${channel} is hidden already.`);
  // Opening one I did not hide could show a private staff channel to everybody.
  if (!hide && !Object.hasOwn(hides, channel.id)) throw new Oops(`I did not hide ${channel}. Change it in the channel settings.`);
  await i.deferReply();
  if (hide) {
    const before = channel.permissionOverwrites.cache.get(everyone.id)?.allow.has(P.ViewChannel) ? true : null;
    for (const keep of [i.guild.members.me, i.guild.roles.cache.get(settings.built?.staff)]) {
      if (keep) await channel.permissionOverwrites.edit(keep, { ViewChannel: true, SendMessages: true }, { reason: audit(i) });
    }
    await channel.permissionOverwrites.edit(everyone, { ViewChannel: false }, { reason: audit(i) });
    hides[channel.id] = before;
  } else {
    await channel.permissionOverwrites.edit(everyone, { ViewChannel: hides[channel.id] }, { reason: audit(i) });
    delete hides[channel.id];
  }
  store.save();
  await i.editReply(`${hide ? '🙈 Hid' : '👀 Everyone can see'} ${channel}${hide ? '' : ' again'}.${because(why(i))}`);
  await modLog(i.guild, hide ? 'Channel hidden' : 'Channel shown', { target: `${channel}`, mod: who(i.user), reason: why(i) });
}
const COLORS = { Gold: 0xffd45a, Orange: 0xff9f4d, Red: 0xff6f8a, Pink: 0xff9ee0, Purple: 0xc88aff, Blue: 0x62ccff, Teal: 0x4dffe6, Green: 0x6cff8e, White: 0xffffff, Gray: 0x9aa4c0 };

const commands = [
  ...PURGES,
  {
    data: cmd('purgeuser', "Delete one person's messages", P.ManageMessages).addUserOption(user).addIntegerOption(count),
    member: P.ManageMessages, bot: CLEAN,
    run(i) {
      const from = i.options.getUser('user');
      return purge(i, who(from), (m) => m.author.id === from.id);
    },
  },
  {
    data: cmd('purgeall', 'Empty this channel (asks first)', P.ManageChannels),
    member: [P.ManageMessages, P.ManageChannels], bot: CLEAN,
    run: (i) => i.reply({
      content: `⚠️ Delete everything in ${i.channel}? Nobody can bring it back.`,
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`purgeall:${i.user.id}:${i.channelId}`).setLabel('Delete everything').setStyle(ButtonStyle.Danger))],
      ...hush,
    }),
  },
  {
    data: cmd('hide', 'Hide a channel from members', P.ManageChannels).addChannelOption(channelOption).addStringOption(reason),
    member: P.ManageChannels, bot: [P.ViewChannel, P.ManageChannels, P.ManageRoles],
    run: (i) => setHidden(i, true),
  },
  {
    data: cmd('unhide', 'Show a hidden channel again', P.ManageChannels).addChannelOption(channelOption).addStringOption(reason),
    member: P.ManageChannels, bot: [P.ViewChannel, P.ManageChannels, P.ManageRoles],
    run: (i) => setHidden(i, false),
  },
  ...[['giverole', 'Give someone a role', true], ['takerole', 'Take a role from someone', false]].map(([name, text, give]) => ({
    data: cmd(name, text, P.ManageRoles).addUserOption(user).addRoleOption((o) => o.setName('role').setDescription('Which role').setRequired(true)),
    member: P.ManageRoles, bot: P.ManageRoles, run: (i) => changeRole(i, give),
  })),
  {
    data: cmd('createrole', 'Make a new role without any permissions', P.ManageRoles)
      .addStringOption((o) => o.setName('name').setDescription('Its name').setMaxLength(100).setRequired(true))
      .addStringOption((o) => choices(o.setName('color').setDescription('Its color'), Object.keys(COLORS).map((c) => [c, c]))),
    member: P.ManageRoles, bot: P.ManageRoles,
    async run(i) {
      const color = COLORS[i.options.getString('color')];
      const role = await i.guild.roles.create({ name: i.options.getString('name'), permissions: [], colors: color ? { primaryColor: color } : undefined, reason: audit(i) });
      await i.reply(`✨ Made ${role}.`);
      await modLog(i.guild, 'Role made', { target: `${role}`, mod: who(i.user) });
    },
  },
  {
    data: cmd('clearsnipe', 'Forget the last deleted and edited message here', P.ManageMessages),
    member: P.ManageMessages, bot: [],
    run(i) {
      deleted.delete(i.channelId);
      edited.delete(i.channelId);
      return i.reply({ content: '🧽 Cleared.', ...hush });
    },
  },
  {
    data: cmd('softban', 'Kick someone and delete their messages from the last day', P.BanMembers).addUserOption(user).addStringOption(reason),
    member: P.BanMembers, bot: P.BanMembers,
    async run(i) {
      const target = memberOption(i);
      needRank(i.member, target);
      await i.deferReply();
      await i.guild.bans.create(target.id, { reason: audit(i), deleteMessageSeconds: 86_400 });
      await i.guild.bans.remove(target.id, audit(i));
      await i.editReply(`🧹 Softbanned <@${target.id}>. They can join again.${because(why(i))}`);
      await modLog(i.guild, 'Softban', { target: who(target.user), mod: who(i.user), reason: why(i) });
    },
  },
  {
    data: cmd('tempban', 'Ban someone for a while', P.BanMembers).addUserOption(user).addStringOption(time).addStringOption(reason),
    member: P.BanMembers, bot: P.BanMembers,
    async run(i) {
      const target = i.options.getUser('user');
      const member = i.options.getMember('user');
      const at = Date.now() + jobs.duration(i.options.getString('time'));
      if (member) needRank(i.member, member);
      await i.deferReply();
      await i.guild.bans.create(target.id, { reason: audit(i) });
      jobs.drop(i.guildId, (j) => j.type === 'unban' && j.user === target.id);
      jobs.add(i.guildId, { type: 'unban', at, user: target.id });
      await i.editReply(`🔨 Banned <@${target.id}>. It ends ${jobs.when(at)}.${because(why(i))}`);
      await modLog(i.guild, 'Temporary ban', { target: who(target), mod: who(i.user), reason: why(i), details: `**Ends:** ${jobs.when(at)}` });
    },
  },
  {
    data: cmd('temprole', 'Give someone a role for a while', P.ManageRoles).addUserOption(user)
      .addRoleOption((o) => o.setName('role').setDescription('Which role').setRequired(true)).addStringOption(time),
    member: P.ManageRoles, bot: P.ManageRoles,
    async run(i) {
      const target = memberOption(i);
      const role = i.options.getRole('role');
      const at = Date.now() + jobs.duration(i.options.getString('time'));
      needRole(i, role);
      const again = (j) => j.type === 'unrole' && j.user === target.id && j.role === role.id;
      if (target.roles.cache.has(role.id) && !store.guildData(i.guildId).jobs.some(again)) throw new Oops('They already have that role for good.');
      await target.roles.add(role, audit(i)); // the role change log picks this up
      jobs.drop(i.guildId, again);
      jobs.add(i.guildId, { type: 'unrole', at, user: target.id, role: role.id });
      await i.reply(`➕ Gave ${role} to <@${target.id}>. It ends ${jobs.when(at)}.`);
    },
  },
  {
    data: cmd('note', 'Save a private staff note about someone', P.ModerateMembers).addUserOption(user)
      .addStringOption((o) => o.setName('text').setDescription('The note').setMaxLength(300).setRequired(true)),
    member: P.ModerateMembers, bot: [], quiet: true,
    async run(i) {
      const target = i.options.getUser('user');
      const list = (store.guildData(i.guildId).notes[target.id] ??= []);
      list.push({ id: (list.at(-1)?.id ?? 0) + 1, by: i.user.id, text: i.options.getString('text'), at: Date.now() });
      store.save();
      await i.reply({ content: `📝 Saved note #${list.at(-1).id} about <@${target.id}>.`, ...hush });
    },
  },
  {
    data: cmd('notes', 'Show the staff notes about someone', P.ModerateMembers).addUserOption(user),
    member: P.ModerateMembers, bot: [], quiet: true,
    async run(i) {
      const target = i.options.getUser('user');
      const list = store.guildData(i.guildId).notes[target.id] ?? [];
      const lines = list.slice(-10).map((n) => `**#${n.id}** ${day(n.at)} by <@${n.by}>: ${n.text}`);
      await i.reply({ embeds: [new EmbedBuilder().setTitle(`📝 ${list.length} note(s)`).setColor(BLUE).setDescription(`<@${target.id}>\n${lines.join('\n') || 'Nothing yet.'}`)], ...hush });
    },
  },
  {
    data: cmd('delnote', 'Delete a staff note', P.ModerateMembers).addUserOption(user)
      .addIntegerOption((o) => o.setName('number').setDescription('Note number').setMinValue(1).setRequired(true)),
    member: P.ModerateMembers, bot: [], quiet: true,
    async run(i) {
      const target = i.options.getUser('user');
      const { notes } = store.guildData(i.guildId);
      const list = notes[target.id] ?? [];
      const keep = list.filter((n) => n.id !== i.options.getInteger('number'));
      if (keep.length === list.length) throw new Oops('There is no note with that number.');
      if (keep.length) notes[target.id] = keep;
      else delete notes[target.id];
      store.save();
      await i.reply({ content: '🗑️ Note deleted.', ...hush });
    },
  },
  {
    data: cmd('case', 'Show one moderation case', P.ModerateMembers).addIntegerOption(caseNumber),
    member: P.ModerateMembers, bot: [],
    run: (i) => i.reply({ embeds: [caseEmbed(findCase(i))], ...hush }),
  },
  {
    data: cmd('reason', 'Change the reason of a case', P.ModerateMembers).addIntegerOption(caseNumber)
      .addStringOption((o) => o.setName('text').setDescription('The new reason').setMaxLength(300).setRequired(true)),
    member: P.ModerateMembers, bot: [],
    async run(i) {
      const hit = findCase(i);
      const mine = hit.mod.includes(`<@${i.user.id}>`);
      if (!mine && !i.memberPermissions.has(P.ManageGuild)) throw new Oops('You can only change your own cases.');
      hit.reason = i.options.getString('text');
      store.save();
      const old = await i.guild.channels.cache.get(hit.channel)?.messages.fetch(hit.message).catch(() => null);
      await old?.edit({ embeds: [caseEmbed(hit)] });
      await i.reply({ content: `✏️ Case #${hit.id} is updated.`, ...hush });
    },
  },
  {
    data: cmd('modlogs', "Show someone's cases", P.ModerateMembers).addUserOption(user),
    member: P.ModerateMembers, bot: [],
    async run(i) {
      const target = i.options.getUser('user');
      const list = store.guildData(i.guildId).cases.filter((c) => c.user === target.id);
      const lines = list.slice(-15).reverse().map((c) => `**#${c.id}** ${day(c.at)} **${c.action}**: ${cut(c.reason || 'No reason given', 100)}`);
      await i.reply({ embeds: [new EmbedBuilder().setTitle(`📋 ${list.length} case(s)`).setColor(BLUE).setDescription(`<@${target.id}>\n${lines.join('\n') || 'Clean.'}`)], ...hush });
    },
  },
  {
    data: cmd('lockdown', 'Lock every public channel at once, or open them again', P.ManageGuild)
      .addStringOption((o) => choices(o.setName('mode').setDescription('On or off').setRequired(true), [['On', 'on'], ['Off', 'off']]))
      .addStringOption(reason),
    member: [P.ManageGuild, P.ManageChannels], bot: [P.ManageChannels, P.ManageRoles],
    async run(i) {
      const data = store.guildData(i.guildId);
      const on = i.options.getString('mode') === 'on';
      const everyone = i.guild.roles.everyone;
      const list = on
        ? [...i.guild.channels.cache.filter((c) => TEXT.includes(c.type) && c.permissionsFor(everyone).has([P.ViewChannel, P.SendMessages])).values()]
        : data.lockdown.map((id) => i.guild.channels.cache.get(id)).filter(Boolean);
      if (!list.length) throw new Oops(on ? 'Every public channel is locked already.' : 'There is no lockdown.');
      await i.deferReply();
      const failed = [];
      for (const channel of list) {
        try {
          await lockChannel(channel, on, audit(i));
          data.lockdown = data.lockdown.filter((id) => id !== channel.id);
          if (on) data.lockdown.push(channel.id);
        } catch (e) {
          // One that somebody opened by hand is fine
          if (!on && e instanceof Oops) data.lockdown = data.lockdown.filter((id) => id !== channel.id);
          else failed.push(channel);
        }
      }
      store.save();
      const done = list.length - failed.length;
      await i.editReply(`${on ? '🔒 Locked' : '🔓 Opened'} ${done} channel(s).${failed.length ? ` I could not change ${failed.join(' ')}.` : ''}${because(why(i))}`);
      await modLog(i.guild, on ? 'Lockdown' : 'Lockdown over', { mod: who(i.user), reason: why(i), details: `**Channels:** ${done}` });
    },
  },
  ...VOICE,
];

module.exports = { title: 'More moderation', commands, buttons: { purgeall: purgeAll } };
