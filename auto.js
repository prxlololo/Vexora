const { EmbedBuilder, MessageFlags, PermissionFlagsBits: P, SnowflakeUtil } = require('discord.js');
const store = require('./store');
const jobs = require('./jobs');
const { cut, who, modLog } = require('./log');
const { Oops, POST, silent, emojiOf, cmd, channelOption, choices } = require('./lib');
const { BLUE } = require('./theme');

const HOUR = 3_600_000;
const words = (text) => ` ${text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;

const resting = new Set();
async function onMessage(m) {
  const { autoreplies, autoreact } = store.guildData(m.guild.id);
  const said = words(m.content);
  const fits = autoreact.filter((r) => (r.word ? said.includes(r.word) : r.channel === m.channelId)).slice(0, 3);
  for (const { emoji } of fits) await m.react(emoji).catch((e) => console.error('Auto-react:', e.message));
  const hit = Object.keys(autoreplies).find((t) => said.includes(t));
  const key = `${m.channelId}:${hit}`;
  if (!hit || resting.has(key)) return;
  resting.add(key);
  setTimeout(() => resting.delete(key), 10_000).unref();
  await m.reply({ content: autoreplies[hit], allowedMentions: { parse: [], repliedUser: false } });
}

jobs.kinds.repeat = async (guild, job) => {
  const channel = guild.channels.cache.get(job.channel);
  if (!channel) return; // the channel is gone, so this one stops
  // Time missed while the bot was off is skipped, not caught up
  const late = Math.floor((Date.now() - job.at) / job.every) + 1;
  await channel.send(job.text).catch((e) => console.error('Repeat:', e.message));
  store.guildData(guild.id).jobs.push({ ...job, at: job.at + late * job.every });
};
const repeats = (guildId) => store.guildData(guildId).jobs.filter((j) => j.type === 'repeat');

// shortcut: at most 100 messages per channel each minute, Discord does not bulk delete ones older than 14 days
async function clean(guild) {
  const { autodelete } = store.guildData(guild.id);
  for (const [id, hours] of Object.entries(autodelete)) {
    const channel = guild.channels.cache.get(id);
    if (!channel?.permissionsFor(guild.members.me).has([P.ViewChannel, P.ManageMessages, P.ReadMessageHistory])) continue;
    const before = String(SnowflakeUtil.generate({ timestamp: Date.now() - hours * HOUR }));
    const old = (await channel.messages.fetch({ limit: 100, before, cache: false }))
      .filter((m) => !m.pinned && Date.now() - m.createdTimestamp < 13.9 * 24 * HOUR);
    if (!old.size) continue;
    old.forEach((m) => silent.add(m.id));
    await channel.bulkDelete([...old.keys()]);
  }
}
jobs.minutely.push(clean);

const commands = [
  {
    data: cmd('autoreply', 'Answer by myself when someone says a word', P.ManageGuild)
      .addStringOption((o) => o.setName('word').setDescription('Word to look for').setMaxLength(60).setRequired(true))
      .addStringOption((o) => o.setName('reply').setDescription('What I should say').setMaxLength(1800).setRequired(true)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const { autoreplies } = store.guildData(i.guildId);
      const word = words(i.options.getString('word'));
      if (!word.trim()) throw new Oops('Use letters or numbers.');
      if (!autoreplies[word] && Object.keys(autoreplies).length >= 50) throw new Oops('There are 50 already. Delete one first.');
      autoreplies[word] = i.options.getString('reply');
      store.save();
      await i.reply(`✅ I will answer when someone says **${word.trim()}**.`);
      await modLog(i.guild, 'Auto-reply saved', { target: word.trim(), mod: who(i.user), reason: autoreplies[word] });
    },
  },
  {
    data: cmd('delautoreply', 'Remove an auto-reply', P.ManageGuild).addStringOption((o) => o.setName('word').setDescription('Its word').setRequired(true)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const { autoreplies } = store.guildData(i.guildId);
      const word = words(i.options.getString('word'));
      if (!Object.hasOwn(autoreplies, word)) throw new Oops(`I have no auto-reply for that. I have: ${Object.keys(autoreplies).map((w) => w.trim()).join(', ') || 'none'}`);
      delete autoreplies[word];
      store.save();
      await i.reply(`🗑️ Removed **${word.trim()}**.`);
      await modLog(i.guild, 'Auto-reply removed', { target: word.trim(), mod: who(i.user) });
    },
  },
  {
    data: cmd('autoreact', 'React to messages by myself, or see where I do', P.ManageGuild)
      .addStringOption((o) => o.setName('emoji').setDescription('Which emoji (again removes it)').setMaxLength(100))
      .addStringOption((o) => o.setName('word').setDescription('Only messages with this word (every message in this channel if left empty)').setMaxLength(60)),
    member: P.ManageGuild, bot: [P.AddReactions, P.ReadMessageHistory],
    async run(i) {
      const data = store.guildData(i.guildId);
      const say = (r) => `${r.emoji} ${r.word ? `on **${r.word.trim()}**` : `in <#${r.channel}>`}`;
      if (!i.options.getString('emoji')) return i.reply(data.autoreact.map(say).join('\n') || 'Nowhere yet. Try: `$autoreact 🔥`');
      const emoji = emojiOf(i.guild, i.options.getString('emoji'));
      if (!emoji) throw new Oops('Use one normal emoji, or one from this server.');
      const word = i.options.getString('word') ? words(i.options.getString('word')) : null;
      if (word && !word.trim()) throw new Oops('Use letters or numbers in the word.');
      const next = { emoji, ...(word ? { word } : { channel: i.channelId }) };
      const keep = data.autoreact.filter((r) => say(r) !== say(next));
      const off = keep.length < data.autoreact.length;
      if (!off && keep.length >= 25) throw new Oops('There are 25 already. Remove one first.');
      data.autoreact = off ? keep : [...keep, next];
      store.save();
      await i.reply(`${off ? '🗑️ I stopped:' : '✅ I will react with'} ${say(next)}`);
      return modLog(i.guild, 'Auto-react changed', { target: say(next), mod: who(i.user), reason: off ? 'Off' : 'On' });
    },
  },
  {
    data: cmd('autodelete', 'Delete old messages in a channel by myself', P.ManageGuild)
      .addIntegerOption((o) => choices(o.setName('after').setDescription('Delete messages older than').setRequired(true),
        [['Off', 0], ['1 hour', 1], ['6 hours', 6], ['12 hours', 12], ['1 day', 24], ['3 days', 72], ['1 week', 168]]))
      .addChannelOption(channelOption),
    member: [P.ManageGuild, P.ManageMessages], bot: [P.ViewChannel, P.ManageMessages, P.ReadMessageHistory],
    async run(i) {
      const { autodelete } = store.guildData(i.guildId);
      const channel = i.options.getChannel('channel') ?? i.channel;
      const hours = i.options.getInteger('after');
      if (hours) autodelete[channel.id] = hours;
      else delete autodelete[channel.id];
      store.save();
      await i.reply(hours ? `🧹 Messages in ${channel} are deleted after ${hours} hour(s), old ones there too. Pinned messages stay.` : `Auto-delete is off in ${channel}.`);
      await modLog(i.guild, 'Auto-delete changed', { target: `${channel}`, mod: who(i.user), reason: hours ? `After ${hours} hour(s)` : 'Off' });
    },
  },
  {
    data: cmd('repeat', 'Post a message again and again', P.ManageGuild)
      .addIntegerOption((o) => choices(o.setName('every').setDescription('How often').setRequired(true),
        [['1 hour', 1], ['3 hours', 3], ['6 hours', 6], ['12 hours', 12], ['1 day', 24], ['1 week', 168]]))
      .addStringOption((o) => o.setName('text').setDescription('The message').setMaxLength(1800).setRequired(true))
      .addChannelOption(channelOption),
    member: P.ManageGuild, bot: POST,
    async run(i) {
      if (repeats(i.guildId).length >= 10) throw new Oops('There are 10 already. Delete one first.');
      const channel = i.options.getChannel('channel') ?? i.channel;
      const text = i.options.getString('text');
      const every = i.options.getInteger('every') * HOUR;
      await channel.send(text);
      const id = jobs.add(i.guildId, { type: 'repeat', at: Date.now() + every, every, channel: channel.id, text });
      await i.reply({ content: `🔁 Posted in ${channel}, and again every ${every / HOUR} hour(s). (#${id})`, flags: MessageFlags.Ephemeral });
      await modLog(i.guild, 'Repeating message', { target: `${channel}`, mod: who(i.user), reason: text });
    },
  },
  {
    data: cmd('repeats', 'Show or delete repeating messages', P.ManageGuild)
      .addIntegerOption((o) => o.setName('delete').setDescription('Number of the one to delete').setMinValue(1)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const id = i.options.getInteger('delete');
      if (id && !jobs.drop(i.guildId, (j) => j.type === 'repeat' && j.id === id)) throw new Oops('There is no repeating message with that number.');
      const lines = repeats(i.guildId).map((j) => `**#${j.id}** <#${j.channel}> every ${j.every / HOUR}h, next ${jobs.when(j.at)}: ${cut(j.text, 100)}`);
      await i.reply({ embeds: [new EmbedBuilder().setTitle('🔁 Repeating messages').setColor(BLUE).setDescription(lines.join('\n') || 'None.')], flags: MessageFlags.Ephemeral });
      if (id) await modLog(i.guild, 'Repeating message deleted', { target: `#${id}`, mod: who(i.user) });
    },
  },
];

module.exports = { title: 'Automatic', commands, onMessage, clean };
