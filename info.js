const { EmbedBuilder, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const store = require('./store');
const { Oops, names, cmd, channelOption } = require('./lib');
const { STUDIO, BLUE } = require('./theme');

const hush = { flags: MessageFlags.Ephemeral };
const time = (ms, style = 'D') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const card = (title, lines) => new EmbedBuilder().setTitle(title).setColor(BLUE).setDescription(lines.filter(Boolean).join('\n'));
const role = (o) => o.setName('role').setDescription('Which role').setRequired(true);
const someone = (o) => o.setName('user').setDescription('Who (you if left empty)');

// shortcut: loads the whole member list, fine up to some ten thousand members
async function everyone(guild) {
  if (guild.members.cache.size < guild.memberCount) await guild.members.fetch();
  return guild.members.cache;
}

const commands = [
  {
    data: cmd('ping', 'Check if I am awake'),
    member: [], bot: [],
    run: (i) => i.reply(`🏓 Pong! ${i.client.ws.ping >= 0 ? `${Math.round(i.client.ws.ping)} ms` : ''}`),
  },
  {
    data: cmd('botinfo', 'Show info about me'),
    member: [], bot: [],
    run: (i) => i.reply({ embeds: [card(`${STUDIO} bot`, [
      `**Awake since:** ${time(Date.now() - process.uptime() * 1000, 'R')}`, `**Commands:** ${require('./handler').commands.length}`,
      `**Memory:** ${Math.round(process.memoryUsage().rss / 1e6)} MB`]).setThumbnail(i.client.user.displayAvatarURL())] }),
  },
  {
    data: cmd('membercount', 'Show how many members we have'),
    member: [], bot: [],
    run: (i) => i.reply(`👥 **${i.guild.memberCount}** members`),
  },
  {
    data: cmd('banner', "Show someone's profile banner").addUserOption(someone),
    member: [], bot: [],
    async run(i) {
      const u = await (i.options.getUser('user') ?? i.user).fetch(true);
      if (!u.banner) throw new Oops(`${u.displayName} has no banner.`);
      await i.reply({ embeds: [new EmbedBuilder().setTitle(u.displayName).setColor(BLUE).setImage(u.bannerURL({ size: 1024 }))] });
    },
  },
  {
    data: cmd('roleinfo', 'Show info about a role').addRoleOption(role),
    member: [], bot: [],
    async run(i) {
      const r = i.options.getRole('role');
      const count = (await everyone(i.guild)).filter((m) => m.roles.cache.has(r.id)).size;
      const can = r.permissions.has(P.Administrator) ? 'Administrator' : names(r.permissions.toArray());
      await i.reply({ embeds: [card(`@${r.name}`.replace('@@', '@'), [`**ID:** ${r.id}`, `**Color:** ${r.hexColor}`, `**Members:** ${count}`, `**Made:** ${time(r.createdTimestamp)}`,
        `**Can be pinged:** ${r.mentionable ? 'yes' : 'no'}`, can && `**Can do:** ${can.slice(0, 1500)}`]).setColor(r.color || BLUE)] });
    },
  },
  {
    data: cmd('inrole', 'Show who has a role').addRoleOption(role),
    member: [], bot: [], heavy: true,
    async run(i) {
      const r = i.options.getRole('role');
      const list = (await everyone(i.guild)).filter((m) => m.roles.cache.has(r.id));
      await i.reply({ embeds: [card(`${list.size} with ${r.name}`, [list.first(60).map((m) => `<@${m.id}>`).join(' ') || 'Nobody.', list.size > 60 && `…and ${list.size - 60} more`])] });
    },
  },
  {
    data: cmd('channelinfo', 'Show info about a channel').addChannelOption(channelOption),
    member: P.ViewChannel, bot: [],
    run(i) {
      const c = i.options.getChannel('channel') ?? i.channel;
      return i.reply({ embeds: [card(`#${c.name}`, [`**ID:** ${c.id}`, `**Made:** ${time(c.createdTimestamp)}`, c.parent && `**In:** ${c.parent.name}`,
        `**Slowmode:** ${c.rateLimitPerUser ? `${c.rateLimitPerUser} seconds` : 'off'}`, c.topic && `**About:** ${c.topic}`])] });
    },
  },
  {
    data: cmd('firstmessage', 'Jump to the first message of a channel').addChannelOption(channelOption),
    member: [P.ViewChannel, P.ReadMessageHistory], bot: [P.ViewChannel, P.ReadMessageHistory],
    async run(i) {
      const c = i.options.getChannel('channel') ?? i.channel;
      const m = (await c.messages.fetch({ after: '0', limit: 1 })).first();
      if (!m) throw new Oops('This channel is empty.');
      await i.reply({ embeds: [card('First message', [`By <@${m.author.id}>, ${time(m.createdTimestamp)}`, m.content.slice(0, 1000), `\n[Go there](${m.url})`])] });
    },
  },
  {
    // Discord shows how often an invite was used only to those with Manage Server. It is not in the invite link, because nothing else needs it.
    data: cmd('invites', 'Show how many people someone invited').addUserOption(someone),
    member: [], bot: P.ManageGuild,
    async run(i) {
      const u = i.options.getUser('user') ?? i.user;
      const mine = (await i.guild.invites.fetch()).filter((v) => v.inviterId === u.id);
      await i.reply(`📨 <@${u.id}>: **${mine.reduce((n, v) => n + v.uses, 0)}** joins with ${mine.size} invite link(s) that still work.`);
    },
  },
  {
    data: cmd('pings', 'Pick what you want to be pinged for'),
    member: [], bot: [],
    run(i) {
      if (!store.guildData(i.guildId).settings.built) throw new Oops('Staff need to run /build first.');
      return i.reply({ content: '🔔 Tap to get a ping role, tap again to remove it.', components: require('./build').pingPanel(i.guild), ...hush });
    },
  },
];

module.exports = { title: 'Info', commands };
