const { PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const store = require('./store');
const { cut, who, modLog } = require('./log');
const { cmd, choices, hidden } = require('./lib');

const RULES = { invites: 'Server invites', links: 'All links', spam: 'Spam', mentions: 'Too many pings' };
const INVITE = /(?:discord(?:app)?\.com\/invite|discord\.gg)\/\S+/i;
const LINK = /https?:\/\/\S+/i;
const [SPAM, WINDOW, PINGS, MINUTES] = [6, 5000, 5, 5];

const counts = new Map();
setInterval(() => counts.clear(), WINDOW).unref();

function broken(m, edited) {
  const { automod = {}, words = [] } = store.guildData(m.guild.id).settings;
  if (automod.invites && INVITE.test(m.content)) return 'invites';
  if (automod.links && LINK.test(m.content)) return 'links';
  if (automod.mentions && m.mentions.users.size + m.mentions.roles.size >= PINGS) return 'mentions';
  const said = m.content.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  if (words.some((w) => said.includes(w))) return 'words';
  if (!automod.spam || edited) return null;
  const key = `${m.guild.id}:${m.author.id}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts.get(key) >= SPAM ? 'spam' : null;
}

// Gives true when the message was removed.
async function check(m, edited = false) {
  if (!m.member || m.member.permissions.has(P.ManageMessages)) return false;
  const rule = broken(m, edited);
  if (!rule) return false;
  hidden.add(m.id);
  await m.delete().catch((e) => { hidden.delete(m.id); console.error('Automod:', e.message); });
  const spam = rule === 'spam';
  if (spam && counts.get(`${m.guild.id}:${m.author.id}`) > SPAM) return true; // already dealt with
  if (spam && m.member.moderatable) await m.member.timeout(MINUTES * 60_000, 'Automod: spam');
  const note = await m.channel.send({
    content: `<@${m.author.id}>, that is not allowed here (${(RULES[rule] ?? 'blocked word').toLowerCase()}).`, allowedMentions: { users: [m.author.id] },
  });
  setTimeout(() => note.delete().catch(() => {}), 6000).unref();
  await modLog(m.guild, `Automod: ${RULES[rule] ?? 'Blocked word'}`, {
    target: who(m.author), mod: 'Automod', reason: `In <#${m.channelId}>`, details: `${spam ? `**Timeout:** ${MINUTES} minutes\n` : ''}\n${cut(m.content, 1000)}`,
  });
  return true;
}

const commands = [
  {
    data: cmd('automod', 'Turn an automatic rule on or off', P.ManageGuild)
      .addStringOption((o) => choices(o.setName('rule').setDescription('Which rule').setRequired(true), Object.entries(RULES).map(([k, v]) => [v, k]))),
    member: P.ManageGuild, bot: P.ManageMessages,
    async run(i) {
      const { settings } = store.guildData(i.guildId);
      const rule = i.options.getString('rule');
      const rules = (settings.automod ??= {});
      rules[rule] = !rules[rule];
      store.save();
      await i.reply(`🤖 ${Object.entries(RULES).map(([k, v]) => `${rules[k] ? '✅' : '⬜'} ${v}`).join('\n')}`);
      await modLog(i.guild, 'Automod changed', { mod: who(i.user), reason: `${RULES[rule]}: ${rules[rule] ? 'on' : 'off'}` });
    },
  },
  {
    data: cmd('badword', 'Block a word, or allow it again', P.ManageGuild)
      .addStringOption((o) => o.setName('word').setDescription('One word').setMaxLength(40).setRequired(true)),
    member: P.ManageGuild, bot: P.ManageMessages,
    async run(i) {
      const { settings } = store.guildData(i.guildId);
      const word = i.options.getString('word').toLowerCase().trim();
      const words = (settings.words ??= []);
      const had = words.includes(word);
      settings.words = had ? words.filter((w) => w !== word) : [...words, word];
      store.save();
      await i.reply({ content: had ? `Allowed again. Blocked words: ${settings.words.length}` : `Blocked. Blocked words: ${settings.words.length}`, flags: MessageFlags.Ephemeral });
      await modLog(i.guild, 'Blocked words changed', { mod: who(i.user), reason: `||${word}|| ${had ? 'allowed' : 'blocked'}` });
    },
  },
];

module.exports = { title: 'Automod', commands, check };
