const { AttachmentBuilder, EmbedBuilder, PermissionFlagsBits: P } = require('discord.js');
const store = require('./store');
const art = require('./art');
const { Oops, cmd, names } = require('./lib');
const { BLUE } = require('./theme');

async function card({ guild, user }) {
  const picture = await art.welcome({
    name: user.displayName, avatar: user.displayAvatarURL({ extension: 'png', size: 256 }), line: `You are member #${guild.memberCount}`,
  }).catch((e) => console.error('Welcome picture:', e.message));
  const { built } = store.guildData(guild.id).settings;
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`Welcome to ${guild.name}!`)
    .setDescription(`Hey <@${user.id}>, good to have you here.${built?.rules && built.roles ? `\nRead <#${built.rules}> and pick your pings in <#${built.roles}>.` : ''}`);
  if (picture) embed.setImage('attachment://welcome.png');
  return {
    content: `<@${user.id}>`, embeds: [embed], files: picture ? [new AttachmentBuilder(picture, { name: 'welcome.png' })] : [], allowedMentions: { users: [user.id] },
  };
}

const commands = [{
  data: cmd('testwelcome', 'Post the welcome message for yourself, to see if it works', P.ManageGuild),
  member: P.ManageGuild, bot: [], heavy: true,
  async run(i) {
    const id = store.guildData(i.guildId).settings.welcome;
    if (!id) throw new Oops('Welcome is off. Pick a channel: `/setup welcome:#channel`');
    const channel = i.guild.channels.cache.get(id);
    if (!channel) throw new Oops('The welcome channel was deleted. Pick a new one: `/setup welcome:#channel`');
    const missing = channel.permissionsFor(i.guild.members.me).missing([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles]);
    if (missing.length) throw new Oops(`I need these permissions in ${channel}: ${names(missing)}.`);
    await i.deferReply();
    const message = await card(i);
    await channel.send(message);
    await i.editReply(`✅ Posted in ${channel}.${message.files.length ? '' : ' The picture failed, the reason is in my console.'}`);
  },
}];

module.exports = { title: 'Welcome', commands, card };
