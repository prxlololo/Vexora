const { AttachmentBuilder, EmbedBuilder } = require('discord.js');
const store = require('./store');
const jobs = require('./jobs');
const art = require('./art');
const { Oops, cmd, choices } = require('./lib');
const { LEVELS, GOLD } = require('./theme');

const cost = (level) => 5 * level ** 2 + 50 * level + 100;
function levelOf(xp) {
  let level = 0;
  let have = xp;
  while (have >= cost(level)) { have -= cost(level); level += 1; }
  return { level, have, need: cost(level) };
}
const rarityOf = (level) => LEVELS.findLast(([at]) => level >= at);
const board = (guildId) => Object.entries(store.guildData(guildId).xp).sort((a, b) => b[1] - a[1]);

const resting = new Set();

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
  levels: ['🏆 Levels', (g) => store.guildData(g).xp, (n) => `level **${levelOf(n).level}** (${n} XP)`],
  messages: ['💬 Messages', (g, now) => (now ? week(g) : store.guildData(g)).msgs, (n) => `**${n}** messages`],
  voice: ['🎙️ Voice time', (g, now) => (now ? week(g) : store.guildData(g)).voice, (n) => `**${span(n)}**`],
};

async function onMessage(m) {
  count(m.guild.id, 'msgs', m.author.id);
  const key = `${m.guild.id}:${m.author.id}`;
  if (resting.has(key)) return;
  resting.add(key);
  setTimeout(() => resting.delete(key), 60_000).unref();
  const { xp, settings } = store.guildData(m.guild.id);
  const before = levelOf(xp[m.author.id] ?? 0).level;
  const gain = 15 + Math.floor(Math.random() * 11);
  xp[m.author.id] = (xp[m.author.id] ?? 0) + (m.member.premiumSince ? Math.round(gain * 1.5) : gain);
  store.saveSoon();
  const { level } = levelOf(xp[m.author.id]);
  if (level === before) return;

  const rarity = rarityOf(level);
  const role = settings.built?.[`level${rarity[0]}`];
  if (role && !m.member.roles.cache.has(role)) {
    const old = LEVELS.map(([at]) => settings.built[`level${at}`]).filter((id) => id && id !== role && m.member.roles.cache.has(id));
    await m.member.roles.add(role, `Level ${level}`).catch((e) => console.error('Level role:', e.message));
    if (old.length) await m.member.roles.remove(old, `Level ${level}`).catch((e) => console.error('Level role:', e.message));
  }
  const channel = m.guild.channels.cache.get(settings.built?.levels) ?? m.channel;
  const embed = new EmbedBuilder().setColor(rarity[2]).setDescription(`🎉 <@${m.author.id}> reached **level ${level}** (${rarity[1]})!`);
  await channel.send({ content: `<@${m.author.id}>`, embeds: [embed], allowedMentions: { users: [m.author.id] } });
}

const commands = [
  {
    data: cmd('rank', 'Show your level').addUserOption((o) => o.setName('user').setDescription('Someone else')),
    member: [], bot: [], heavy: true,
    async run(i) {
      const user = i.options.getUser('user') ?? i.user;
      const list = board(i.guildId);
      const place = list.findIndex(([id]) => id === user.id) + 1;
      if (!place) throw new Oops('No XP yet. Chat a little first!');
      await i.deferReply();
      const now = levelOf(list[place - 1][1]);
      const [, rarity, color] = rarityOf(now.level) ?? [0, 'New', '#ffffff'];
      const image = await art.rank({ name: user.displayName, avatar: user.displayAvatarURL({ extension: 'png', size: 256 }), place, rarity, color, ...now });
      await i.editReply({ files: [new AttachmentBuilder(image, { name: 'rank.png' })] });
    },
  },
  {
    data: cmd('leaderboard', 'Show the top 10')
      .addStringOption((o) => choices(o.setName('type').setDescription('Which one (levels if left empty)'), [['Levels', 'levels'], ['Messages', 'messages'], ['Voice', 'voice']]))
      .addStringOption((o) => choices(o.setName('time').setDescription('All time if left empty'), [['All time', 'all'], ['This week', 'week']])),
    member: [], bot: [],
    async run(i) {
      const type = i.options.getString('type') ?? 'levels';
      const now = i.options.getString('time') === 'week';
      if (now && type === 'levels') throw new Oops('Levels are for all time. Pick messages or voice for this week.');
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

module.exports = { title: 'Levels', commands, onMessage, levelOf };
