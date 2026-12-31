const fs = require('node:fs');
const { execFile } = require('node:child_process');
const {
  Client, GatewayIntentBits: I, Partials, Events, OAuth2Scopes, EmbedBuilder, AttachmentBuilder, AuditLogEvent, MessageType, escapeMarkdown,
} = require('discord.js');
const store = require('./store');
const art = require('./art');
const automod = require('./automod');
const extra = require('./extra');
const levels = require('./levels');
const { onRole } = require('./build');
const auto = require('./auto');
const jobs = require('./jobs');
const { restore } = require('./backup');
const { onStar } = require('./fun');
const { onVoice } = require('./music');
const { remember, deleted, edited } = require('./commands');
const { commands, handle, onText } = require('./handler');
const { INVITE, hidden, silent } = require('./lib');
const { BLUE } = require('./theme');
const { cut, who, sendTo, log, modLog } = require('./log');

const client = new Client({
  intents: [I.Guilds, I.GuildMembers, I.GuildMessages, I.MessageContent, I.GuildModeration, I.GuildVoiceStates, I.GuildMessageReactions],
  partials: [Partials.Message, Partials.GuildMember, Partials.Reaction, Partials.User],
  allowedMentions: { parse: [] },
});

const on = (event, fn) => client.on(event, (...args) => Promise.resolve(fn(...args)).catch((e) => console.error(event, e)));

on(Events.ClientReady, async () => {
  for (const guild of client.guilds.cache.values()) await restore(guild).catch((e) => console.error('Backup:', e.message));
  await client.application.commands.set(commands.map((c) => c.data));
  // Commands an older bot saved on a server itself would stay in the list and do nothing.
  for (const guild of client.guilds.cache.values()) await guild.commands.set([]).catch((e) => console.error('Old commands:', e.message));
  console.log(`Online as ${client.user.tag}. Invite link:\n${client.generateInvite({ scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands], permissions: INVITE })}`);
  jobs.start(client);
  if (!store.lasts) console.warn('WARNING: no volume attached. Settings and warnings are lost on every restart.');
});

on(Events.InteractionCreate, handle);
on(Events.Error, async (e) => console.error(e));
on(Events.GuildRoleCreate, onRole);
on(Events.MessageReactionAdd, onStar);
on(Events.MessageReactionRemove, onStar);
// Unbanned by hand: an old timer must not end a later ban.
on(Events.GuildBanRemove, async ({ guild, user }) => jobs.drop(guild.id, (j) => j.type === 'unban' && j.user === user.id));
on(Events.VoiceStateUpdate, async (before, after) => onVoice(before, after));

const BOOSTS = [MessageType.GuildBoost, MessageType.GuildBoostTier1, MessageType.GuildBoostTier2, MessageType.GuildBoostTier3];
on(Events.MessageCreate, async (m) => {
  if (!m.guild || m.author.bot || m.webhookId) return;
  if (BOOSTS.includes(m.type)) {
    const channel = m.guild.channels.cache.get(store.guildData(m.guild.id).settings.built?.boostchat);
    await channel?.send({ content: `💎 <@${m.author.id}> just boosted the server. Thank you!`, allowedMentions: { users: [m.author.id] } });
    return;
  }
  if (!m.member) await m.guild.members.fetch(m.author.id);
  if (await automod.check(m)) return;
  await extra.onMessage(m).catch((e) => console.error('AFK:', e.message));
  if (await onText(m)) return;
  await auto.onMessage(m).catch((e) => console.error('Auto-reply:', e.message));
  await levels.onMessage(m);
});

async function giveRole(member) {
  const { role } = store.guildData(member.guild.id).settings;
  if (role && !member.user.bot) await member.roles.add(role, 'Role for new members');
}

on(Events.GuildMemberAdd, async (member) => {
  const { guild, user } = member;
  const picture = await art.welcome({
    name: user.displayName, avatar: user.displayAvatarURL({ extension: 'png', size: 256 }), line: `You are member #${guild.memberCount}`,
  }).catch((e) => console.error('Welcome picture:', e.message));
  const { built } = store.guildData(guild.id).settings;
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Welcome to ${guild.name}!`)
    .setDescription(`Hey <@${user.id}>, good to have you here.${built ? `\nRead <#${built.rules}> and pick your pings in <#${built.roles}>.` : ''}`);
  const files = picture ? [new AttachmentBuilder(picture, { name: 'welcome.png' })] : [];
  if (picture) embed.setImage('attachment://welcome.png');
  await Promise.all([
    sendTo(guild, 'welcome', { content: `<@${user.id}>`, embeds: [embed], files, allowedMentions: { users: [user.id] } }),
    log(guild, 'Joined', `${who(user)}\nAccount made <t:${Math.floor(user.createdTimestamp / 1000)}:R>`, 0x57f287, 'joinlogs'),
  ]);
  // A role given before the rules are accepted would skip Discord's rules screen.
  if (!member.pending) await giveRole(member);
});

// shortcut: someone who accepts the rules after a bot restart gets no role, fetch members on start if that matters
on(Events.GuildMemberUpdate, async (before, after) => {
  if (before.pending && !after.pending) await giveRole(after);
});

on(Events.GuildMemberRemove, async ({ guild, user }) => {
  const embed = new EmbedBuilder().setColor(0x99aab5).setDescription(`**${escapeMarkdown(user.username)}** left the server.`).setTimestamp();
  await Promise.all([sendTo(guild, 'leave', { embeds: [embed] }), log(guild, 'Left', who(user), 0x99aab5, 'joinlogs')]);
});

const textOf = (m) => [m.content, ...(m.attachments?.map((a) => `[file: ${a.name}]`) ?? [])].filter(Boolean).join('\n') || '(no text)';
const snap = (m) => ({
  name: m.author.username, avatar: m.author.displayAvatarURL(), text: cut(textOf(m), 4000), at: m.createdTimestamp,
});

on(Events.MessageDelete, async (m) => {
  if (silent.delete(m.id) || !m.guild || m.author?.bot) return;
  if (m.partial) return log(m.guild, 'Message deleted', `In <#${m.channelId}>. It was sent before I started, so I don't have the text.`, 0xe67e22, 'msglogs');
  if (!hidden.delete(m.id)) remember(deleted, m.channelId, snap(m));
  await log(m.guild, 'Message deleted', `${who(m.author)} in <#${m.channelId}>\n\n${textOf(m)}`, 0xe67e22, 'msglogs');
});

on(Events.MessageBulkDelete, async (messages, channel) => {
  if (messages.filter((m) => silent.delete(m.id)).size) return;
  const lines = messages.filter((m) => !m.partial).map((m) => `**${escapeMarkdown(m.author.username)}:** ${cut(textOf(m), 200)}`).reverse();
  await log(channel.guild, `${messages.size} messages deleted`, `In <#${channel.id}>\n\n${lines.join('\n')}`, 0xe67e22, 'msglogs');
});

on(Events.MessageUpdate, async (before, after) => {
  if (!after.guild || !after.author || after.author.bot || !after.editedTimestamp || before.content === after.content) return;
  // Link previews and pins also fire this event. For a message I never saw, only a fresh edit counts.
  if (before.partial && Date.now() - after.editedTimestamp > 60_000) return;
  if (after.member && await automod.check(after, true)) return;
  if (!before.partial) remember(edited, after.channelId, snap(before));
  const old = before.partial ? "(sent before I started, so I don't have the text)" : textOf(before);
  await log(after.guild, 'Message edited',
    `${who(after.author)} in <#${after.channelId}> ([open](${after.url}))\n\n**Before:** ${cut(old, 1800)}\n\n**After:** ${cut(textOf(after), 1800)}`, 0xe67e22, 'msglogs');
});

// Role changes, plus bans, kicks and timeouts done by hand or by other bots.
const BY_HAND = {
  [AuditLogEvent.MemberBanAdd]: 'Ban', [AuditLogEvent.MemberBanRemove]: 'Unban', [AuditLogEvent.MemberKick]: 'Kick',
};
on(Events.GuildAuditLogEntryCreate, async (entry, guild) => {
  const info = { target: `<@${entry.targetId}> (${entry.targetId})`, mod: `<@${entry.executorId}>`, reason: entry.reason };
  if (entry.action === AuditLogEvent.MemberRoleUpdate) {
    const roles = (key) => entry.changes.filter((c) => c.key === key).flatMap((c) => c.new).map((r) => `<@&${r.id}>`).join(' ');
    const [added, removed] = [roles('$add'), roles('$remove')];
    const details = [added && `**Added:** ${added}`, removed && `**Removed:** ${removed}`].filter(Boolean).join('\n');
    return modLog(guild, 'Roles changed', { ...info, details });
  }
  if (entry.executorId === client.user.id) return; // my own commands already log this
  if (BY_HAND[entry.action]) return modLog(guild, BY_HAND[entry.action], info);
  if (entry.action !== AuditLogEvent.MemberUpdate) return;
  const change = entry.changes.find((c) => c.key === 'communication_disabled_until');
  if (!change) return;
  if (!change.new) return modLog(guild, 'Timeout ended', info);
  await modLog(guild, 'Timeout', { ...info, details: `**Ends:** <t:${Math.floor(Date.parse(change.new) / 1000)}:R>` });
});

// Some hosts block install scripts, and then the program for music and GIFs was never downloaded.
function getFfmpeg() {
  if (fs.existsSync(require('ffmpeg-static'))) return;
  console.log('Downloading ffmpeg for music and GIFs…');
  const { DISCORD_TOKEN, ...env } = process.env; // the download must not see the token
  execFile(process.execPath, [require.resolve('ffmpeg-static/install.js')], { env, timeout: 5 * 60_000 },
    (e, out, err) => console.log(e ? `ffmpeg failed, music and GIFs will not work: ${String(err || e.message).slice(0, 300)}` : 'ffmpeg is ready.'));
}

if (require.main === module) {
  getFfmpeg();
  if (!process.env.DISCORD_TOKEN) {
    console.error('DISCORD_TOKEN is missing. Add it in the variables of your host.');
    process.exit(1);
  }
  client.login(process.env.DISCORD_TOKEN.trim()).catch((e) => {
    console.error(/disallowed intents/i.test(e.message)
      ? 'Turn on "Server Members Intent" and "Message Content Intent" on the Bot page of the Discord developer portal.' : e.message);
    process.exit(1);
  });
}

module.exports = { client };
