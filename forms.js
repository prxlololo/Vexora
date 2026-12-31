const {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits: P,
  TextInputBuilder, TextInputStyle,
} = require('discord.js');
const store = require('./store');
const art = require('./art');
const { cut, who, modLog } = require('./log');
const { Oops, POST, cmd, channelOption } = require('./lib');
const { BLUE } = require('./theme');

const hush = { flags: MessageFlags.Ephemeral };
const USUAL = ['What is your Roblox username?', 'Why do you want to join us?', 'What have you done before?', 'How much time do you have each week?'];
const slug = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 40);

const inbox = (guild) => {
  const { settings } = store.guildData(guild.id);
  const channel = guild.channels.cache.get(settings.apps);
  if (!channel) throw new Oops('Staff have not picked a channel for applications yet: /setup applications');
  return channel;
};
const formOf = (i, key) => {
  const { forms } = store.guildData(i.guildId);
  if (!Object.hasOwn(forms, key)) throw new Oops('This form is closed.');
  return forms[key];
};
const waiting = (i, key) => {
  if (store.guildData(i.guildId).applied[`${key}:${i.user.id}`]) throw new Oops('Staff are still looking at your last one.');
};

function open(i, [key]) {
  const form = formOf(i, key);
  inbox(i.guild);
  waiting(i, key);
  return i.showModal(new ModalBuilder().setCustomId(`form:${key}`).setTitle(cut(form.name, 45)).addLabelComponents(form.questions.map((q, n) => {
    const label = new LabelBuilder().setLabel(cut(q, 45)).setTextInputComponent(
      new TextInputBuilder().setCustomId(`q${n}`).setStyle(TextInputStyle.Paragraph).setMaxLength(1000));
    return q.length > 45 ? label.setDescription(q) : label;
  })));
}

async function send(i, [key]) {
  const form = formOf(i, key);
  waiting(i, key);
  const embed = new EmbedBuilder().setColor(BLUE).setTitle(`📝 ${form.name}`).setDescription(who(i.user)).setThumbnail(i.user.displayAvatarURL()).setTimestamp()
    .addFields(form.questions.map((q, n) => ({ name: q, value: i.fields.getTextInputValue(`q${n}`) || '-' })));
  await inbox(i.guild).send({
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`verdict:yes:${i.user.id}:${key}`).setLabel('Accept').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`verdict:no:${i.user.id}:${key}`).setLabel('Decline').setStyle(ButtonStyle.Danger))],
  });
  store.guildData(i.guildId).applied[`${key}:${i.user.id}`] = true;
  store.save();
  await i.reply({ content: '✅ Sent! Staff will look at it.', ...hush });
}

async function verdict(i, [answer, userId, key]) {
  if (!i.memberPermissions.has(P.ManageRoles)) throw new Oops('You need this permission: Manage Roles.');
  const { applied, forms } = store.guildData(i.guildId);
  if (!applied[`${key}:${userId}`]) throw new Oops('Somebody already answered this one.');
  delete applied[`${key}:${userId}`];
  store.save();
  const yes = answer === 'yes';
  const name = forms[key]?.name ?? key;
  const embed = EmbedBuilder.from(i.message.embeds[0]).setColor(yes ? 0x57f287 : 0xed4245).setFooter({ text: `${yes ? 'Accepted' : 'Declined'} by ${i.user.username}` });
  await i.update({ embeds: [embed], components: [] });
  const told = await i.client.users.send(userId, yes
    ? `🎉 Your application for **${name}** in **${i.guild.name}** was accepted!`
    : `Your application for **${name}** in **${i.guild.name}** was not accepted this time. Thank you for trying!`).catch(() => null);
  await i.followUp({ content: `${told ? 'I sent them a message.' : 'Their messages are closed, so please tell them yourself.'}${yes ? ` Give the role with \`/role\`.` : ''}`, ...hush });
  await modLog(i.guild, `Application ${yes ? 'accepted' : 'declined'}`, { target: `<@${userId}>`, mod: who(i.user), reason: name });
}

const commands = [
  {
    data: cmd('addform', 'Make an application form', P.ManageGuild)
      .addStringOption((o) => o.setName('name').setDescription('One word, like Moderator').setMaxLength(40).setRequired(true))
      .addStringOption((o) => o.setName('questions').setDescription('Up to 5, with | between them (the usual ones if left empty)').setMaxLength(600)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const { forms } = store.guildData(i.guildId);
      const name = i.options.getString('name');
      const key = slug(name);
      if (!/[\p{L}\p{N}]/u.test(key)) throw new Oops('Use letters or numbers in the name.');
      const asked = i.options.getString('questions')?.split('|').map((q) => q.trim()).filter(Boolean) ?? USUAL;
      if (!asked.length || asked.length > 5) throw new Oops('A form can have 1 to 5 questions.');
      if (asked.some((q) => q.length > 100)) throw new Oops('A question can be 100 letters at most.');
      if (!Object.hasOwn(forms, key) && Object.keys(forms).length >= 5) throw new Oops('There are 5 forms already. Delete one first.');
      forms[key] = { name, questions: asked };
      store.save();
      await i.reply(`📝 Saved the form **${name}**. Post the buttons with \`/formpanel\`.`);
      await modLog(i.guild, 'Form saved', { target: name, mod: who(i.user), reason: asked.join(' | ') });
    },
  },
  {
    data: cmd('delform', 'Delete an application form', P.ManageGuild).addStringOption((o) => o.setName('name').setDescription('Its name').setRequired(true)),
    member: P.ManageGuild, bot: [],
    async run(i) {
      const { forms } = store.guildData(i.guildId);
      const key = slug(i.options.getString('name'));
      if (!Object.hasOwn(forms, key)) throw new Oops(`There is no such form. I have: ${Object.values(forms).map((f) => f.name).join(', ') || 'none'}`);
      const { name } = forms[key];
      delete forms[key];
      store.save();
      await i.reply(`🗑️ Deleted the form **${name}**.`);
      await modLog(i.guild, 'Form deleted', { target: name, mod: who(i.user) });
    },
  },
  {
    data: cmd('formpanel', 'Post the application buttons', P.ManageGuild).addChannelOption(channelOption),
    member: P.ManageGuild, bot: [...POST, P.AttachFiles],
    async run(i) {
      const forms = Object.entries(store.guildData(i.guildId).forms);
      if (!forms.length) throw new Oops('Make a form first with /addform.');
      inbox(i.guild);
      const channel = i.options.getChannel('channel') ?? i.channel;
      await channel.send({
        files: [new AttachmentBuilder(art.banner('Join the team'), { name: 'banner.png' })],
        embeds: [new EmbedBuilder().setColor(BLUE).setImage('attachment://banner.png').setDescription('Tap a button to apply. Only staff see your answers.')],
        components: [new ActionRowBuilder().addComponents(forms.map(([key, f]) => (
          new ButtonBuilder().setCustomId(`form:${key}`).setEmoji('📝').setLabel(f.name).setStyle(ButtonStyle.Primary))))],
      });
      await i.reply({ content: `📝 Posted in ${channel}.`, ...hush });
    },
  },
];

module.exports = { title: 'Applications', commands, buttons: { form: open, verdict }, modals: { form: send } };
