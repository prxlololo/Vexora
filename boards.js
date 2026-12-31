const { EmbedBuilder } = require('discord.js');
const store = require('./store');
const jobs = require('./jobs');
const { Oops, cmd, choices } = require('./lib');
const { GOLD } = require('./theme');

// Discord's week starts on Sunday, this one on Monday 00:00 UTC.
function week(guildId) {
  const data = store.guildData(guildId);
  const of = Math.floor((Date.now() / 86_400_000 + 3) / 7);
  if (data.week.of !== of) data.week = { of, msgs: {}, voice: {} };
  return data.week;
}
function count(guildId, kind, userId, by = 1) {
  for (const list of [store.guildData(guildId)[kind], week(guildId)[kind]]) list[userId] = (list[userId] ?? 0) + by;
  store.saveSoon();
}

// Voice time: everyone who is in voice with somebody else gets a minute, every minute.
jobs.minutely.push(async (guild) => {
  for (const channel of guild.channels.cache.filter((c) => c.isVoiceBased() && c.id !== guild.afkChannelId).values()) {
    const people = channel.members.filter((m) => !m.user.bot);
    if (people.size > 1) people.forEach((m) => count(guild.id, 'voice', m.id));
  }
});

const span = (minutes) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);
const BOARDS = {
  messages: ['💬 Messages', (g, now) => (now ? week(g) : store.guildData(g)).msgs, (n) => `**${n}** messages`],
  voice: ['🎙️ Voice time', (g, now) => (now ? week(g) : store.guildData(g)).voice, (n) => `**${span(n)}**`],
};

const onMessage = (m) => count(m.guild.id, 'msgs', m.author.id);

const commands = [
  {
    data: cmd('leaderboard', 'Show the top 10')
      .addStringOption((o) => choices(o.setName('type').setDescription('Which one (messages if left empty)'), [['Messages', 'messages'], ['Voice', 'voice']]))
      .addStringOption((o) => choices(o.setName('time').setDescription('All time if left empty'), [['All time', 'all'], ['This week', 'week']])),
    member: [], bot: [],
    async run(i) {
      const type = i.options.getString('type') ?? 'messages';
      const now = i.options.getString('time') === 'week';
      const [title, of, show] = BOARDS[type];
      const list = Object.entries(of(i.guildId, now)).sort((a, b) => b[1] - a[1]);
      if (!list.length) throw new Oops('Nobody is on this list yet.');
      const lines = list.slice(0, 10).map(([id, n], at) => `${['🥇', '🥈', '🥉'][at] ?? `**${at + 1}.**`} <@${id}> ${show(n)}`);
      const mine = list.findIndex(([id]) => id === i.user.id);
      const embed = new EmbedBuilder().setTitle(`${title}${now ? ', this week' : ''}`).setColor(GOLD).setDescription(lines.join('\n'));
      if (mine >= 0) embed.setFooter({ text: `You are #${mine + 1} of ${list.length}` });
      await i.reply({ embeds: [embed] });
    },
  },
];

module.exports = { title: 'Leaderboards', commands, onMessage };
