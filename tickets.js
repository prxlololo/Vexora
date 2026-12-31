const {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits: P,
} = require('discord.js');
const store = require('./store');
const art = require('./art');
const { who, sendTo, modLog } = require('./log');
const { Oops, POST, cmd, channelOption } = require('./lib');
const { BLUE } = require('./theme');

const KINDS = {
  help: ['❓', 'Get help', 'Tell us which game it is about and what you need.'],
  report: ['🚨', 'Report a player', 'Give us their username, the game, what happened, and proof if you have it.'],
  bug: ['🐛', 'Report a bug', 'Tell us the game, your device, what happened, and how we can see it too.'],
};
const TALK = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];

const panel = () => ({
  files: [new AttachmentBuilder(art.banner('Need help?'), { name: 'banner.png' })],
  embeds: [new EmbedBuilder().setColor(BLUE).setImage('attachment://banner.png')
    .setDescription('Tap a button to open a private ticket. Only you and staff can see it.')],
  components: [new ActionRowBuilder().addComponents(Object.entries(KINDS).map(([key, [emoji, label]]) => (
    new ButtonBuilder().setCustomId(`ticket:${key}`).setEmoji(emoji).setLabel(label).setStyle(key === 'report' ? ButtonStyle.Danger : ButtonStyle.Primary))))],
});

const opening = new Set();
async function open(i, [kind]) {
  const { tickets, settings } = store.guildData(i.guildId);
  const key = `${i.guildId}:${i.user.id}`;
  const now = Object.keys(tickets).find((id) => tickets[id] === i.user.id && i.guild.channels.cache.has(id));
  if (now) throw new Oops(`You already have a ticket: <#${now}>`);
  if (opening.has(key)) throw new Oops('Your ticket is on its way.');
  opening.add(key);
  try {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const [emoji, label, ask] = KINDS[kind];
    const staff = i.guild.roles.cache.get(settings.built?.staff);
    const channel = await i.guild.channels.create({
      name: `${emoji}┃${i.user.username}`,
      type: ChannelType.GuildText,
      parent: i.channel.parentId,
      permissionOverwrites: [
        { id: i.guildId, deny: [P.ViewChannel] },
        { id: i.client.user.id, allow: [...TALK, P.ManageChannels] },
        { id: i.user.id, allow: TALK },
        ...(staff ? [{ id: staff.id, allow: TALK }] : []),
      ],
      reason: `Ticket of ${i.user.username}`,
    });
    tickets[channel.id] = i.user.id;
    store.save();
    await channel.send({
      content: `<@${i.user.id}>${staff ? ` <@&${staff.id}>` : ''}`,
      embeds: [new EmbedBuilder().setColor(BLUE).setTitle(`${emoji} ${label}`).setDescription(`${ask}\n\nNever share your password. Staff will not ask for it.`)],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('close').setLabel('Close ticket').setEmoji('🔒').setStyle(ButtonStyle.Secondary))],
      allowedMentions: { users: [i.user.id], roles: staff ? [staff.id] : [] },
    });
    await i.editReply(`Your ticket is open: ${channel}`);
  } finally {
    opening.delete(key);
  }
}

async function close(i) {
  const { tickets, settings } = store.guildData(i.guildId);
  const owner = tickets[i.channelId];
  if (!owner) throw new Oops('This is not an open ticket.');
  const staff = i.memberPermissions.has(P.ManageMessages) || i.member.roles.cache.has(settings.built?.staff);
  if (i.user.id !== owner && !staff) throw new Oops('Only staff and the owner of the ticket can close it.');
  delete tickets[i.channelId];
  store.save();
  const { channel } = i;
  await i.reply('🔒 Closing the ticket…');
  // shortcut: the copy holds the last 500 messages, raise it if tickets get longer
  const lines = [];
  for (let before, page = 0; page < 5; page += 1) {
    const got = await channel.messages.fetch({ limit: 100, before });
    for (const m of got.values()) {
      const files = m.attachments.map((a) => `[file: ${a.name}]`).join(' ');
      lines.push(`[${m.createdAt.toISOString().slice(0, 16)}] ${m.author.username}: ${m.content} ${files}`);
    }
    if (got.size < 100) break;
    before = got.lastKey();
  }
  await modLog(i.guild, 'Ticket closed', { target: `<@${owner}>`, mod: who(i.user), reason: `#${channel.name}`, where: 'ticketlogs' });
  await sendTo(i.guild, 'ticketlogs', { files: [new AttachmentBuilder(Buffer.from(lines.reverse().join('\n')), { name: 'ticket.txt' })] });
  await channel.delete(`Closed by ${i.user.username}`);
}

const commands = [
  {
    data: cmd('ticketpanel', 'Post the ticket buttons', P.ManageGuild).addChannelOption(channelOption),
    member: P.ManageGuild, bot: [...POST, P.AttachFiles, P.ManageChannels, P.ManageRoles],
    async run(i) {
      const channel = i.options.getChannel('channel') ?? i.channel;
      await channel.send(panel());
      await i.reply({ content: `🎫 Posted in ${channel}.`, flags: MessageFlags.Ephemeral });
    },
  },
  { data: cmd('close', 'Close this ticket'), member: [], bot: [], run: close },
];

module.exports = { title: 'Tickets', commands, buttons: { ticket: open, close }, panel };
