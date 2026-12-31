const {
  ApplicationCommandType, AttachmentBuilder, ContextMenuCommandBuilder, EmbedBuilder, InteractionContextType, PermissionFlagsBits: P,
} = require('discord.js');
const store = require('./store');
const art = require('./art');
const { who, modLog } = require('./log');
const { Oops, cmd, user, memberOption, needRank, needRole, audit } = require('./lib');
const { BLUE } = require('./theme');

const someone = (o) => o.setName('user').setDescription('Who (you if left empty)');
const time = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;

async function sendQuote(i, m) {
  // Custom emoji come as <:name:id>, the picture shows :name:
  const text = m.cleanContent.replace(/<a?(:\w+:)\d+>/g, '$1').trim();
  if (!text) throw new Oops('That message has no text.');
  await i.deferReply();
  const image = await art.quote({
    text, name: m.member?.displayName ?? m.author.displayName, handle: m.author.username, avatar: m.author.displayAvatarURL({ extension: 'png', size: 1024 }),
  });
  await i.editReply({ files: [new AttachmentBuilder(image, { name: 'quote.png' })] });
}

const LINK = /channels\/\d+\/(\d+)\/(\d+)/;
async function findMessage(i) {
  const link = i.options.getString('message');
  if (!link) {
    const { reference } = i.message ?? {};
    if (reference) return i.channel.messages.fetch(reference.messageId);
    const recent = await i.channel.messages.fetch({ limit: 20, before: i.message?.id });
    return recent.find((m) => !m.author.bot && m.author.id !== i.user.id && m.content);
  }
  const [, channelId, messageId] = link.match(LINK) ?? [];
  const channel = i.guild.channels.cache.get(channelId);
  // Without this, anyone could read private channels through the bot.
  if (!channel?.isTextBased() || !channel.permissionsFor(i.member)?.has([P.ViewChannel, P.ReadMessageHistory])) throw new Oops('I need a link to a message you can see.');
  return channel.messages.fetch(messageId);
}

const commands = [
  {
    data: cmd('quote', 'Turn a message into a picture')
      .addStringOption((o) => o.setName('message').setDescription('Link to the message (the last one here if left empty)')),
    member: [], bot: [P.ViewChannel, P.ReadMessageHistory, P.AttachFiles], heavy: true,
    async run(i) {
      const m = await findMessage(i).catch((e) => { if (e instanceof Oops) throw e; return null; });
      if (!m) throw new Oops('I could not find that message. Reply to it with $quote.');
      await sendQuote(i, m);
    },
  },
  {
    data: new ContextMenuCommandBuilder().setName('Make a quote').setType(ApplicationCommandType.Message).setContexts(InteractionContextType.Guild),
    member: [], bot: [P.AttachFiles], heavy: true, menu: true,
    run: (i) => sendQuote(i, i.targetMessage),
  },
  {
    data: cmd('avatar', "Show someone's picture").addUserOption(someone),
    member: [], bot: [],
    run(i) {
      const u = i.options.getUser('user') ?? i.user;
      return i.reply({ embeds: [new EmbedBuilder().setTitle(u.displayName).setColor(BLUE).setImage(u.displayAvatarURL({ size: 1024 }))] });
    },
  },
  {
    data: cmd('userinfo', 'Show info about someone').addUserOption(someone),
    member: [], bot: [],
    run(i) {
      const u = i.options.getUser('user') ?? i.user;
      const m = i.options.getUser('user') ? i.options.getMember('user') : i.member;
      const roles = m?.roles.cache.filter((r) => r.id !== i.guildId).sort((a, b) => b.comparePositionTo(a)).first(15).join(' ');
      return i.reply({ embeds: [new EmbedBuilder().setTitle(u.displayName).setColor(m?.displayColor || BLUE).setThumbnail(u.displayAvatarURL())
        .setDescription([`**Name:** ${u.username}`, `**ID:** ${u.id}`, `**Account made:** ${time(u.createdTimestamp, 'D')}`,
          m && `**Joined:** ${time(m.joinedTimestamp, 'D')}`, m?.premiumSince && '💎 Booster', roles && `**Roles:** ${roles}`].filter(Boolean).join('\n'))] });
    },
  },
  {
    data: cmd('serverinfo', 'Show info about this server'),
    member: [], bot: [],
    run(i) {
      const { guild } = i;
      return i.reply({ embeds: [new EmbedBuilder().setTitle(guild.name).setColor(BLUE).setThumbnail(guild.iconURL())
        .setDescription([`**Members:** ${guild.memberCount}`, `**Owner:** <@${guild.ownerId}>`, `**Made:** ${time(guild.createdTimestamp, 'D')}`,
          `**Boosts:** ${guild.premiumSubscriptionCount ?? 0} (level ${guild.premiumTier})`, `**Channels:** ${guild.channels.cache.size}`,
          `**Roles:** ${guild.roles.cache.size}`].join('\n'))] });
    },
  },
  {
    data: cmd('afk', 'Tell people you are away').addStringOption((o) => o.setName('reason').setDescription('Why').setMaxLength(200)),
    member: [], bot: [],
    async run(i) {
      const reason = i.options.getString('reason') ?? 'AFK';
      store.guildData(i.guildId).afk[i.user.id] = { reason, at: Date.now() };
      store.save();
      await i.reply(`💤 You are away: ${reason}`);
    },
  },
  {
    data: cmd('role', 'Give someone a role, or take it away', P.ManageRoles).addUserOption(user)
      .addRoleOption((o) => o.setName('role').setDescription('Which role').setRequired(true)),
    member: P.ManageRoles, bot: P.ManageRoles,
    async run(i) {
      const target = memberOption(i);
      const role = i.options.getRole('role');
      needRole(i, role);
      const has = target.roles.cache.has(role.id);
      await target.roles[has ? 'remove' : 'add'](role, audit(i)); // the role change log picks this up
      await i.reply(has ? `➖ Took ${role} from <@${target.id}>.` : `➕ Gave ${role} to <@${target.id}>.`);
    },
  },
  {
    data: cmd('nick', "Change someone's nickname", P.ManageNicknames).addUserOption(user)
      .addStringOption((o) => o.setName('name').setDescription('New name (removes it if left empty)').setMaxLength(32)),
    member: P.ManageNicknames, bot: P.ManageNicknames,
    async run(i) {
      const target = memberOption(i);
      needRank(i.member, target);
      const name = i.options.getString('name');
      await target.setNickname(name, audit(i));
      await i.reply(`✏️ Nickname of <@${target.id}>: ${name ?? 'removed'}`);
      await modLog(i.guild, 'Nickname', { target: who(target.user), mod: who(i.user), reason: name ?? 'Removed' });
    },
  },
  {
    data: cmd('addcommand', 'Make your own $command', P.ManageGuild)
      .addStringOption((o) => o.setName('name').setDescription('One word, without $').setMaxLength(30).setRequired(true))
      .addStringOption((o) => o.setName('reply').setDescription('What I should say').setMaxLength(1800).setRequired(true)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const name = i.options.getString('name').toLowerCase().replace(/^\$/, '');
      if (!/^[a-z][a-z0-9_-]*$/.test(name)) throw new Oops('Use one word: letters, numbers, - and _.');
      if (require('./handler').byName.has(name)) throw new Oops('I already have a command with that name.');
      store.guildData(i.guildId).replies[name] = i.options.getString('reply');
      store.save();
      await i.reply(`✅ Try it: \`$${name}\``);
      await modLog(i.guild, 'Custom command saved', { target: `$${name}`, mod: who(i.user), reason: i.options.getString('reply') });
    },
  },
  {
    data: cmd('delcommand', 'Remove one of your own $commands', P.ManageGuild)
      .addStringOption((o) => o.setName('name').setDescription('Its name').setRequired(true)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const name = i.options.getString('name').toLowerCase().replace(/^\$/, '');
      const { replies } = store.guildData(i.guildId);
      if (!Object.hasOwn(replies, name)) throw new Oops('There is no such command.');
      delete replies[name];
      store.save();
      await i.reply(`🗑️ Removed \`$${name}\`.`);
      await modLog(i.guild, 'Custom command removed', { target: `$${name}`, mod: who(i.user) });
    },
  },
];

async function onMessage(m) {
  const { afk } = store.guildData(m.guild.id);
  const say = async (content) => {
    const note = await m.reply({ content, allowedMentions: { parse: [], repliedUser: false } });
    setTimeout(() => note.delete().catch(() => {}), 10_000).unref();
  };
  if (afk[m.author.id] && !m.content.toLowerCase().startsWith('$afk')) {
    delete afk[m.author.id];
    store.save();
    await say('👋 Welcome back! You are no longer away.');
  }
  const away = m.mentions.users.find((u) => afk[u.id]);
  if (away) await say(`💤 ${away.displayName} is away (${time(afk[away.id].at, 'R')}): ${afk[away.id].reason}`);
}

module.exports = { title: 'Fun and info', commands, onMessage, findMessage };
