const {
  SlashCommandBuilder, PermissionFlagsBits: P, ChannelType, InteractionContextType,
} = require('discord.js');
const { cut } = require('./log');

// Thrown to show the user a plain message instead of a crash.
class Oops extends Error {}

const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const POST = [P.ViewChannel, P.SendMessages, P.EmbedLinks];
const RISKY = [
  P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageMessages, P.ManageWebhooks,
  P.KickMembers, P.BanMembers, P.ModerateMembers, P.MentionEveryone,
];
const names = (perms) => perms.map((p) => p.replace(/([a-z])([A-Z])/g, '$1 $2')).join(', ');

function needPerms(channel, member, me, memberNeeds, botNeeds) {
  const mine = channel.permissionsFor(member)?.missing(memberNeeds) ?? ['ViewChannel'];
  if (mine.length) throw new Oops(`You need this permission: ${names(mine)}.`);
  const bots = channel.permissionsFor(me)?.missing(botNeeds) ?? ['ViewChannel'];
  if (bots.length) throw new Oops(`I need this permission in ${channel}: ${names(bots)}.`);
}

function needRank(member, target, botActs = true) {
  const { guild } = member;
  const { me } = guild.members;
  if (target.id === member.id) throw new Oops("You can't do that to yourself.");
  if (target.id === me.id) throw new Oops("I can't do that to myself.");
  if (target.id === guild.ownerId) throw new Oops("Nobody can do that to the server owner.");
  const top = target.roles.highest;
  if (member.id !== guild.ownerId && member.roles.highest.comparePositionTo(top) <= 0) {
    throw new Oops('Their top role is the same as yours or higher.');
  }
  if (botActs && me.roles.highest.comparePositionTo(top) <= 0) {
    throw new Oops('Their top role is above mine. Move my role higher in Server Settings > Roles.');
  }
}

function memberOption(i) {
  const target = i.options.getMember('user');
  if (!target) throw new Oops('That person is not in this server.');
  return target;
}

// May this person hand out this role, and can I?
function needRole(i, role) {
  if (role.id === i.guildId || role.managed) throw new Oops("That role can't be given to people.");
  if (i.user.id !== i.guild.ownerId && i.member.roles.highest.comparePositionTo(role) <= 0) throw new Oops('That role is not below yours.');
  if (i.guild.members.me.roles.highest.comparePositionTo(role) <= 0) throw new Oops('That role is above mine. Move my role higher in Server Settings > Roles.');
}

// give: true, false, or nothing to switch
async function changeRole(i, give) {
  const target = memberOption(i);
  const role = i.options.getRole('role');
  needRole(i, role);
  const has = target.roles.cache.has(role.id);
  if (has === give) throw new Oops(has ? 'They already have that role.' : "They don't have that role.");
  await target.roles[has ? 'remove' : 'add'](role, audit(i)); // the role change log picks this up
  await i.reply(has ? `➖ Took ${role} from <@${target.id}>.` : `➕ Gave ${role} to <@${target.id}>.`);
}

const emojiOf = (guild, text) => (/^\p{RGI_Emoji}$/v.test(text) ? text : guild.emojis.cache.get(text.match(/^<a?:\w+:(\d+)>$/)?.[1])?.toString());

// Discord only gives the whole member list about every 30 seconds. Once loaded, it stays up to date by itself.
// shortcut: keeps every member in memory, fine up to some ten thousand
const loaded = new WeakMap();
async function everyone(guild) {
  if (guild.members.cache.size < guild.memberCount && Date.now() - (loaded.get(guild) ?? 0) > 10 * 60_000) {
    await guild.members.fetch().catch((e) => {
      if (e.name !== 'GatewayRateLimitError') throw e;
      throw new Oops('Discord wants me to wait a moment. Try again in 30 seconds.');
    });
    loaded.set(guild, Date.now());
  }
  return guild.members.cache;
}

const why = (i) => i.options.getString('reason') ?? '';
const audit = (i, reason = why(i)) => cut(`${reason || 'No reason given'} | by ${i.user.username}`, 500);
const because = (reason) => (reason ? `\nReason: ${reason}` : '');

const cmd = (name, description, perm) => {
  const c = new SlashCommandBuilder().setName(name).setDescription(description).setContexts(InteractionContextType.Guild);
  return perm ? c.setDefaultMemberPermissions(perm) : c;
};
const user = (o) => o.setName('user').setDescription('Who').setRequired(true);
const reason = (o) => o.setName('reason').setDescription('Why').setMaxLength(300);
const channelOption = (o) => o.setName('channel').setDescription('Channel (this one if left empty)').addChannelTypes(...TEXT);
const choices = (o, list) => o.addChoices(...list.map(([name, value]) => ({ name, value })));


// Message ids the bot removed itself, so /snipe does not show them again.
const hidden = new Set();
// Same, but these stay out of the logs too (auto-delete).
const silent = new Set();

const INVITE = [
  P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads, P.EmbedLinks,
  P.AttachFiles, P.ReadMessageHistory, P.MentionEveryone, P.ManageMessages, P.ManageChannels, P.ManageRoles, P.ManageNicknames,
  P.KickMembers, P.BanMembers, P.ModerateMembers, P.ViewAuditLog, P.Connect, P.Speak,
  P.MuteMembers, P.DeafenMembers, P.MoveMembers, P.SendPolls, P.AddReactions,
];

module.exports = {
  Oops, TEXT, POST, RISKY, INVITE, hidden, silent, names, needPerms, needRank, needRole, changeRole, emojiOf, everyone, memberOption, why, audit, because, cmd, user, reason, channelOption, choices,
};
