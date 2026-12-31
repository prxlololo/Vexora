const {
  ApplicationCommandType, AttachmentBuilder, ContextMenuCommandBuilder, EmbedBuilder, InteractionContextType, PermissionFlagsBits: P,
} = require('discord.js');
const store = require('./store');
const art = require('./art');
const { who, modLog } = require('./log');
const { Oops, cmd, user, memberOption, needRank, changeRole, audit } = require('./lib');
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
    run: (i) => changeRole(i),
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
      if (require('./handler').byName.has(name) || Object.hasOwn(store.guildData(i.guildId).aliases, name)) throw new Oops('I already have a command with that name.');
      store.guildData(i.guildId).replies[name] = i.options.getString('reply');
      store.save();
      await i.reply(`✅ Try it: \`$${name}\``);
      await modLog(i.guild, 'Custom command saved', { target: `$${name}`, mod: who(i.user), reason: i.options.getString('reply') });
    },
  },
  {
    data: cmd('prefix', 'Change the sign before commands, or see it', P.ManageGuild)
      .addStringOption((o) => o.setName('sign').setDescription('1 to 3 signs, like $ or !').setMaxLength(3)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const { settings } = store.guildData(i.guildId);
      const sign = i.options.getString('sign');
      if (!sign) return i.reply(`My sign is \`${settings.prefix ?? '$'}\`. Slash commands always work.`);
      if (!/^[!-.:-@[-_{-~]+$/.test(sign) || /[<@#`*_]/.test(sign)) throw new Oops('Use signs like $ ! ? . or -');
      settings.prefix = sign;
      store.save();
      await i.reply(`✅ From now on: \`${sign}help\``);
      return modLog(i.guild, 'Prefix changed', { mod: who(i.user), reason: `\`${sign}\`` });
    },
  },
  {
    data: cmd('alias', 'Give a command your own short name', P.ManageGuild)
      .addStringOption((o) => o.setName('name').setDescription('The new name (shows all of them if left empty)').setMaxLength(30))
      .addStringOption((o) => o.setName('command').setDescription('The command it runs (deletes the name if left empty)').setMaxLength(30)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const { byName } = require('./handler');
      const { aliases, replies } = store.guildData(i.guildId);
      const name = i.options.getString('name')?.toLowerCase();
      const command = byName.get(i.options.getString('command')?.toLowerCase());
      if (!name) return i.reply(Object.entries(aliases).map(([a, c]) => `\`${a}\` → \`${c}\``).join('\n').slice(0, 1900) || 'There are none yet. Try: `$alias gag timeout`');
      if (!i.options.getString('command')) {
        if (!Object.hasOwn(aliases, name)) throw new Oops('There is no such name.');
        delete aliases[name];
      } else {
        if (!command || command.menu) throw new Oops('I have no command with that name.');
        if (!/^[a-z][a-z0-9_-]*$/.test(name)) throw new Oops('Use one word: letters, numbers, - and _.');
        if (byName.has(name) || Object.hasOwn(replies, name)) throw new Oops('That name is taken.');
        if (Object.keys(aliases).length >= 50) throw new Oops('There are 50 already. Delete one first.');
        aliases[name] = command.data.name;
      }
      store.save();
      await i.reply(command ? `✅ \`$${name}\` now runs \`$${command.data.name}\`.` : `🗑️ Removed \`$${name}\`.`);
      return modLog(i.guild, 'Short names changed', { target: name, mod: who(i.user), reason: command?.data.name ?? 'Removed' });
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
  if (afk[m.author.id] && !/^\S{1,3}\s?(afk|away)\b/i.test(m.content)) {
    delete afk[m.author.id];
    store.save();
    await say('👋 Welcome back! You are no longer away.');
  }
  const away = m.mentions.users.find((u) => afk[u.id]);
  if (away) await say(`💤 ${away.displayName} is away (${time(afk[away.id].at, 'R')}): ${afk[away.id].reason}`);
}

module.exports = { title: 'Fun and info', commands, onMessage, findMessage };
