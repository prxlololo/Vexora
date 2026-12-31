const { EmbedBuilder, escapeMarkdown } = require('discord.js');
const { guildData, save } = require('./store');

const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const who = (user) => `<@${user.id}> (${escapeMarkdown(user.username ?? 'unknown')}, ${user.id})`;

const SPLIT = ['msglogs', 'joinlogs', 'ticketlogs'];
async function sendTo(guild, setting, payload) {
  const { settings } = guildData(guild.id);
  // The split logs only exist after /build. Without them, or with logs turned off, the one log channel decides.
  const own = settings.logs && guild.channels.cache.get(settings.built?.[setting]);
  const channel = (SPLIT.includes(setting) && own) || guild.channels.cache.get(settings[SPLIT.includes(setting) ? 'logs' : setting]);
  if (!channel) return;
  return channel.send(payload).catch((e) => console.error(`Could not post in the ${setting} channel:`, e.message));
}

function log(guild, title, text, color = 0x5865f2, where = 'logs') {
  const embed = new EmbedBuilder().setTitle(title).setDescription(cut(text, 4000)).setColor(color).setTimestamp();
  return sendTo(guild, where, { embeds: [embed] });
}

// These get a case number, the rest of the log does not.
const CASES = new Set([
  'Ban', 'Unban', 'Kick', 'Timeout', 'Timeout ended', 'Warning', 'Softban', 'Temporary ban', 'Temporary ban over', 'Automod: Spam',
  'Voice muted', 'Voice unmuted', 'Deafened', 'Undeafened', 'Kicked from voice',
]);

function caseEmbed({ id, action, target, mod, reason, details, at }) {
  const lines = [target && `**Who:** ${target}`, `**By:** ${mod}`, `**Why:** ${reason || 'No reason given'}`, details];
  const embed = new EmbedBuilder().setTitle(action).setDescription(cut(lines.filter(Boolean).join('\n'), 4000)).setColor(0xed4245).setTimestamp(at);
  return id ? embed.setFooter({ text: `Case #${id}` }) : embed;
}

async function modLog(guild, action, info) {
  const entry = { action, ...info, at: Date.now() };
  if (!CASES.has(action)) return sendTo(guild, info.where ?? 'logs', { embeds: [caseEmbed(entry)] });
  const { cases } = guildData(guild.id);
  entry.id = (cases.at(-1)?.id ?? 0) + 1;
  entry.user = info.target.match(/\d{17,20}/)[0];
  cases.push(entry);
  save();
  const message = await sendTo(guild, 'logs', { embeds: [caseEmbed(entry)] });
  if (message) { entry.channel = message.channelId; entry.message = message.id; save(); }
}

module.exports = { cut, who, sendTo, log, modLog, caseEmbed };
