const { randomInt } = require('node:crypto');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits: P,
  TextInputBuilder, TextInputStyle,
} = require('discord.js');
const store = require('./store');
const jobs = require('./jobs');
const { cut, who, modLog } = require('./log');
const { Oops, POST, needPerms, cmd, channelOption, choices } = require('./lib');
const { BLUE, GOLD } = require('./theme');

const hush = { flags: MessageFlags.Ephemeral };
const time = (o) => o.setName('time').setDescription('Like 10m, 2h, 3d or 1w').setMaxLength(20).setRequired(true);

// ---- Giveaways
const enterButton = (g) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('enter').setEmoji('🎉')
  .setLabel(g.done ? `Over (${g.entries.length} joined)` : `Join (${g.entries.length})`).setStyle(ButtonStyle.Success).setDisabled(!!g.done));
const giveawayEmbed = (g) => new EmbedBuilder().setColor(g.done ? 0x99aab5 : GOLD).setTitle(`🎁 ${g.prize}`)
  .setDescription([`${g.done ? 'Ended' : 'Ends'} ${jobs.when(g.at)}`, `**Winners:** ${g.done ? g.won.map((w) => `<@${w}>`).join(' ') || 'nobody' : g.winners}`, `**By:** <@${g.by}>`].join('\n'));

async function pick(guild, g) {
  const pool = g.entries.filter((e) => !g.won.includes(e));
  const won = [];
  while (pool.length && won.length < g.winners) {
    const [id] = pool.splice(randomInt(pool.length), 1);
    const here = await guild.members.fetch({ user: id, force: true }).catch((e) => { if (e.code !== 10007) throw e; });
    if (here) won.push(id);
  }
  return won;
}

async function finish(guild, id) {
  const g = store.guildData(guild.id).giveaways[id];
  if (!g || g.done) return;
  g.won = await pick(guild, g);
  g.done = true;
  g.at = Date.now();
  store.save();
  const channel = guild.channels.cache.get(g.channel);
  const message = await channel?.messages.fetch(id).catch(() => null);
  await message?.edit({ embeds: [giveawayEmbed(g)], components: [enterButton(g)] });
  await shout(channel, g, g.won);
}
const shout = (channel, g, won) => channel?.send({
  content: won.length ? `🎉 ${won.map((w) => `<@${w}>`).join(' ')} won **${g.prize}**!` : `Nobody joined the giveaway for **${g.prize}**.`,
  allowedMentions: { users: won },
});
jobs.kinds.giveaway = (guild, job) => finish(guild, job.message);

async function enter(i) {
  const g = store.guildData(i.guildId).giveaways[i.message.id];
  if (!g || g.done) throw new Oops('This giveaway is over.');
  const joined = !g.entries.includes(i.user.id);
  g.entries = joined ? [...g.entries, i.user.id] : g.entries.filter((e) => e !== i.user.id);
  store.saveSoon();
  await i.update({ components: [enterButton(g)] });
  await i.followUp({ content: joined ? "🎉 You're in! Tap again to leave." : 'You left the giveaway.', ...hush });
}

const which = (o) => o.setName('message').setDescription('Link or ID of the giveaway (the newest one here if left empty)');
function findGiveaway(i, done) {
  const { giveaways } = store.guildData(i.guildId);
  const id = i.options.getString('message')?.match(/(\d{17,20})\D*$/)?.[1]
    ?? Object.keys(giveaways).findLast((k) => giveaways[k].channel === i.channelId && !!giveaways[k].done === done);
  const g = giveaways[id];
  if (!g || !!g.done !== done) throw new Oops(done ? 'I found no giveaway that is over.' : 'I found no running giveaway.');
  return [id, g];
}

// ---- Reminders
jobs.kinds.remind = async (guild, job) => {
  const text = { content: `⏰ <@${job.user}>, you asked me to remind you: ${job.text}`, allowedMentions: { users: [job.user] } };
  const channel = guild.channels.cache.get(job.channel);
  if (channel) await channel.send(text);
  else await guild.client.users.send(job.user, text);
};
const mine = (i) => store.guildData(i.guildId).jobs.filter((j) => j.type === 'remind' && j.user === i.user.id);

// ---- Starboard
const posting = new Set();
async function onStar(reaction) {
  if (reaction.emoji.name !== '⭐' || !reaction.message.guildId) return;
  const { guild } = reaction.message;
  const { settings, stars } = store.guildData(guild.id);
  const board = guild.channels.cache.get(settings.starboard);
  const from = reaction.message.channel;
  if (!board || !from || from.id === board.id) return;
  // Only what everyone can see: a star must not carry staff or booster chat into a public channel.
  if (from.type === ChannelType.PrivateThread || !from.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel) || (from.nsfw && !board.nsfw)) return;
  const id = reaction.message.id;
  if (posting.has(id)) return;
  posting.add(id);
  try {
    const m = reaction.message.partial ? await reaction.message.fetch() : reaction.message;
    // shortcut: a star on your own message counts too, look up who reacted if people abuse it
    const count = (reaction.partial ? await reaction.fetch().catch(() => null) : reaction)?.count ?? 0;
    const content = `⭐ **${count}** in ${from}`;
    if (stars[id]) {
      const old = await board.messages.fetch(stars[id]).catch(() => null);
      await old?.edit({ content });
      return;
    }
    if (count < (settings.stars ?? 3)) return;
    const image = m.attachments.find((a) => a.contentType?.startsWith('image/'))?.url ?? m.embeds[0]?.image?.url;
    const embed = new EmbedBuilder().setColor(GOLD).setTimestamp(m.createdTimestamp)
      .setAuthor({ name: m.author.displayName, iconURL: m.author.displayAvatarURL() })
      .setDescription(`${cut(m.content || m.embeds[0]?.description || '', 3900)}\n\n[Open the message](${m.url})`);
    if (image) embed.setImage(image);
    stars[id] = (await board.send({ content, embeds: [embed] })).id;
    store.save();
  } finally {
    posting.delete(id);
  }
}

const field = (id, label, style, max, required = false) => new LabelBuilder().setLabel(label).setTextInputComponent(
  new TextInputBuilder().setCustomId(id).setStyle(style).setMaxLength(max).setRequired(required));

const commands = [
  {
    data: cmd('giveaway', 'Start a giveaway', P.ManageGuild).addStringOption(time)
      .addIntegerOption((o) => o.setName('winners').setDescription('How many winners').setMinValue(1).setMaxValue(20).setRequired(true))
      .addStringOption((o) => o.setName('prize').setDescription('What they win').setMaxLength(200).setRequired(true))
      .addChannelOption(channelOption),
    member: P.ManageGuild, bot: [...POST, P.ReadMessageHistory],
    async run(i) {
      const { giveaways } = store.guildData(i.guildId);
      const channel = i.options.getChannel('channel') ?? i.channel;
      const g = {
        channel: channel.id, prize: i.options.getString('prize'), winners: i.options.getInteger('winners'),
        at: Date.now() + jobs.duration(i.options.getString('time'), 60), by: i.user.id, entries: [], won: [],
      };
      for (const [id, old] of Object.entries(giveaways)) if (old.done && Date.now() - old.at > 30 * 86_400_000) delete giveaways[id];
      const message = await channel.send({ embeds: [giveawayEmbed(g)], components: [enterButton(g)] });
      giveaways[message.id] = g;
      jobs.add(i.guildId, { type: 'giveaway', at: g.at, message: message.id });
      await i.reply({ content: `🎉 Started in ${channel}.`, ...hush });
      await modLog(i.guild, 'Giveaway started', { target: `${channel}`, mod: who(i.user), reason: g.prize });
    },
  },
  {
    data: cmd('gend', 'End a giveaway now', P.ManageGuild).addStringOption(which),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const [id] = findGiveaway(i, false);
      await i.deferReply(hush);
      await finish(i.guild, id);
      jobs.drop(i.guildId, (j) => j.message === id);
      await i.editReply('🎉 It is over.');
    },
  },
  {
    data: cmd('greroll', 'Pick new winners for a giveaway', P.ManageGuild).addStringOption(which),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const [, g] = findGiveaway(i, true);
      await i.deferReply(hush);
      const won = await pick(i.guild, g);
      if (!won.length) throw new Oops('Nobody else joined.');
      g.won.push(...won);
      store.save();
      await shout(i.guild.channels.cache.get(g.channel), g, won);
      await i.editReply('🎲 Picked again.');
    },
  },
  {
    data: cmd('poll', 'Ask everyone a question')
      .addStringOption((o) => o.setName('text').setDescription('Question | Answer | Answer (Yes and No if left out)').setMaxLength(900).setRequired(true))
      .addIntegerOption((o) => choices(o.setName('length').setDescription('How long (1 day if left empty)'), [['1 hour', 1], ['8 hours', 8], ['1 day', 24], ['3 days', 72], ['1 week', 168]])),
    member: P.SendPolls, bot: P.SendPolls,
    async run(i) {
      const [question, ...answers] = i.options.getString('text').split('|').map((s) => s.trim()).filter(Boolean);
      if (!question || question.length > 300) throw new Oops('The question must be 1 to 300 letters.');
      if (!answers.length) answers.push('Yes', 'No');
      if (answers.length < 2 || answers.length > 10) throw new Oops('Give 2 to 10 answers, with | between them.');
      if (answers.some((a) => a.length > 55)) throw new Oops('An answer can be 55 letters at most.');
      await i.reply({ poll: { question: { text: question }, answers: answers.map((text) => ({ text })), duration: i.options.getInteger('length') ?? 24, allowMultiselect: false } });
    },
  },
  {
    data: cmd('remind', 'Remind yourself of something').addStringOption(time)
      .addStringOption((o) => o.setName('text').setDescription('What about').setMaxLength(500).setRequired(true)),
    member: [], bot: POST,
    async run(i) {
      const at = Date.now() + jobs.duration(i.options.getString('time'));
      if (mine(i).length >= 10) throw new Oops('You have 10 reminders already.');
      const id = jobs.add(i.guildId, { type: 'remind', at, user: i.user.id, channel: i.channelId, text: i.options.getString('text') });
      await i.reply(`⏰ I will remind you ${jobs.when(at)}. (#${id})`);
    },
  },
  {
    data: cmd('reminders', 'Show your reminders'),
    member: [], bot: [],
    run: (i) => i.reply({ content: mine(i).map((j) => `**#${j.id}** ${jobs.when(j.at)}: ${cut(j.text, 150)}`).join('\n') || 'You have no reminders.', ...hush }),
  },
  {
    data: cmd('delreminder', 'Delete one of your reminders').addIntegerOption((o) => o.setName('number').setDescription('Its number').setMinValue(1).setRequired(true)),
    member: [], bot: [],
    async run(i) {
      const id = i.options.getInteger('number');
      if (!jobs.drop(i.guildId, (j) => j.type === 'remind' && j.user === i.user.id && j.id === id)) throw new Oops('You have no reminder with that number.');
      await i.reply({ content: '🗑️ Deleted.', ...hush });
    },
  },
  {
    data: cmd('starboard', 'Save messages with many ⭐ in one channel', P.ManageGuild)
      .addIntegerOption((o) => o.setName('stars').setDescription('How many stars it takes (0 turns it off)').setMinValue(0).setMaxValue(50).setRequired(true))
      .addChannelOption(channelOption),
    member: P.ManageGuild, bot: [...POST, P.ReadMessageHistory],
    async run(i) {
      const { settings } = store.guildData(i.guildId);
      const stars = i.options.getInteger('stars');
      const channel = i.options.getChannel('channel') ?? i.channel;
      if (stars) Object.assign(settings, { stars, starboard: channel.id });
      else delete settings.starboard;
      store.save();
      await i.reply(stars ? `⭐ Messages with ${stars} stars go to ${channel}.` : 'The starboard is off.');
      await modLog(i.guild, 'Starboard changed', { mod: who(i.user), reason: stars ? `${stars} stars, ${channel}` : 'Off' });
    },
  },
  {
    data: cmd('say', 'Let me say something', P.ManageMessages)
      .addStringOption((o) => o.setName('text').setDescription('What to say').setMaxLength(1900).setRequired(true)).addChannelOption(channelOption),
    member: [P.ManageMessages, P.SendMessages], bot: POST,
    async run(i) {
      const channel = i.options.getChannel('channel') ?? i.channel;
      const text = i.options.getString('text');
      await channel.send(text);
      if (i.message) await i.message.delete().catch(() => {});
      else await i.reply({ content: `✅ Said it in ${channel}.`, ...hush });
      await modLog(i.guild, 'Said by the bot', { target: `${channel}`, mod: who(i.user), reason: text });
    },
  },
  {
    data: cmd('embed', 'Make your own nice looking message', P.ManageMessages).addChannelOption(channelOption),
    member: P.ManageMessages, bot: POST,
    run(i) {
      const { id } = i.options.getChannel('channel') ?? i.channel;
      return i.showModal(this.modal([id]), `embed:${id}`);
    },
    modal: ([channelId]) => new ModalBuilder().setCustomId(`embed:${channelId}`).setTitle('Your message').addLabelComponents(
      field('title', 'Title', TextInputStyle.Short, 200),
      field('text', 'Text', TextInputStyle.Paragraph, 4000, true),
      field('color', 'Color, like #ffd45a', TextInputStyle.Short, 7),
      field('image', 'Link to a picture', TextInputStyle.Short, 500),
      field('footer', 'Small text at the bottom', TextInputStyle.Short, 200),
    ),
    async submit(i, [channelId]) {
      const channel = i.guild.channels.cache.get(channelId);
      if (!channel) throw new Oops('That channel is gone.');
      needPerms(channel, i.member, i.guild.members.me, [this.member, P.SendMessages], this.bot);
      const [title, text, color, image, footer] = ['title', 'text', 'color', 'image', 'footer'].map((f) => i.fields.getTextInputValue(f).trim());
      if (color && !/^#?[0-9a-f]{6}$/i.test(color)) throw new Oops('The color must look like #ffd45a.');
      if (image && !/^https:\/\/\S+$/.test(image)) throw new Oops('The picture must be a link that starts with https://');
      if (!text) throw new Oops('Write some text.');
      const embed = new EmbedBuilder().setDescription(text).setColor(color ? parseInt(color.replace('#', ''), 16) : BLUE);
      if (title) embed.setTitle(title);
      if (image) embed.setImage(image);
      if (footer) embed.setFooter({ text: footer });
      await channel.send({ embeds: [embed] });
      await i.reply({ content: `✅ Posted in ${channel}.`, ...hush });
      await modLog(i.guild, 'Embed posted', { target: `${channel}`, mod: who(i.user), reason: title || cut(text, 100) });
    },
  },
];

module.exports = { title: 'Giveaways, polls and more', commands, buttons: { enter }, onStar };
