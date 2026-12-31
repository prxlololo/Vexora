const {
  ActionRowBuilder, ApplicationCommandOptionType: T, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits: P,
} = require('discord.js');
const store = require('./store');
const { Oops, cmd, needPerms } = require('./lib');
const { BLUE, STUDIO } = require('./theme');

const modules = ['build', 'commands', 'modplus', 'automod', 'auto', 'tickets', 'forms', 'levels', 'fun', 'extra', 'translate', 'music'].map((name) => require(`./${name}`));

const help = {
  data: cmd('help', 'Show all commands'),
  member: [], bot: [],
  run(i) {
    const own = Object.keys(store.guildData(i.guildId).replies).map((n) => `\`$${n}\``).join(' ');
    const embed = new EmbedBuilder().setTitle(`${STUDIO} bot`).setColor(BLUE).setDescription('Every command works with `/` and with `$`.\nReply to a message with `$q` to quote it, or `$tr` to translate it. `$tr spanish` goes the other way.')
      .addFields(modules.map((m) => ({ name: m.title, value: m.commands.map((c) => (c.menu ? c.data.name : `\`${c.data.name}\``)).join(' ') })));
    if (own) embed.addFields({ name: 'Made here', value: own.slice(0, 1000) });
    embed.setFooter({ text: 'Hold a message > Apps > Make a quote. Type / to see what each command needs.' });
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};
const commands = [...modules.flatMap((m) => m.commands), help];
const byName = new Map(commands.map((c) => [c.data.name, c]));
const SHORT = { q: 'quote', tr: 'translate', lb: 'leaderboard' };
for (const [name, full] of Object.entries(SHORT)) byName.set(name, byName.get(full));
const modals = Object.assign({}, ...modules.map((m) => m.modals));
const buttons = {
  ...Object.assign({}, ...modules.map((m) => m.buttons)),
  // $announce can't open a text box by itself, a button can
  write: (i, [name, ...args]) => i.showModal(byName.get(name).modal(args)),
};

const cooling = new Set();
function cool(userId) {
  if (cooling.has(userId)) throw new Oops('Slow down a little.');
  cooling.add(userId);
  setTimeout(() => cooling.delete(userId), 3000).unref();
}

async function start(i, command) {
  const channel = (!command.menu && i.options.getChannel('channel')) || i.channel;
  needPerms(channel, i.member, i.guild.members.me, command.member, command.bot);
  if (command.heavy) cool(i.user.id);
  await command.run(i);
}

function sayWhy(e) {
  if (e instanceof Oops) return `❌ ${e.message}`;
  console.error(e);
  return e.code === 50013 ? '❌ Discord said no: my permissions or my role are too low.' : '❌ Something went wrong. Please try again.';
}

async function handle(i) {
  if (!i.inCachedGuild()) return;
  try {
    if (i.isButton() || i.isModalSubmit()) {
      const [name, ...args] = i.customId.split(':');
      if (i.isButton()) return await buttons[name]?.(i, args);
      return await (modals[name] ? modals[name](i, args) : byName.get(name)?.submit(i, args));
    }
    const command = byName.get(i.commandName);
    if (!command) return;
    if (i.isAutocomplete()) {
      const allowed = i.memberPermissions.has(command.member) && i.guild.members.me.permissions.has(command.bot);
      return await i.respond(allowed ? await command.complete(i) : []);
    }
    await start(i, command);
  } catch (e) {
    const content = sayWhy(e);
    if (!i.isRepliable()) return;
    const send = i.deferred ? i.editReply({ content }) : i[i.replied ? 'followUp' : 'reply']({ content, flags: MessageFlags.Ephemeral });
    await send.catch((err) => console.error(err));
  }
}

const idIn = (word, mark) => word.match(new RegExp(`^(?:<${mark}(\\d{17,20})>|(\\d{17,20}))$`))?.slice(1).find(Boolean);
// "10m" fits the choice "10 minutes"
const short = (name) => name.toLowerCase().replace(/^(\d+) ([a-z]).*$/, '$1$2');

// One word (or the rest of the line, for text) to a value. undefined = does not fit.
async function read(o, word, guild) {
  if (o.type === T.User) {
    const id = idIn(word, '@!?');
    return id && guild.client.users.fetch(id).catch(() => undefined);
  }
  if (o.type === T.Channel) {
    const channel = guild.channels.cache.get(idIn(word, '#'));
    return channel && (!o.channel_types?.length || o.channel_types.includes(channel.type)) ? channel : undefined;
  }
  if (o.type === T.Role) return word === '@everyone' || word === 'everyone' ? guild.roles.everyone : guild.roles.cache.get(idIn(word, '@&'));
  if (o.choices?.length) return o.choices.find((c) => [c.name.toLowerCase(), String(c.value), short(c.name)].includes(word.toLowerCase()))?.value;
  if (o.type === T.Integer) {
    const n = /^\d{1,9}$/.test(word) ? Number(word) : NaN;
    return n >= (o.min_value ?? 0) && n <= (o.max_value ?? Infinity) ? n : undefined;
  }
  return word.length <= (o.max_length ?? 4000) ? word : undefined;
}

const usage = (c) => `\`$${c.data.name}${c.data.toJSON().options.map((o) => (o.required ? ` <${o.name}>` : ` [${o.name}]`)).join('')}\``;

// Options in order, or by name: $setup logs:#logs role:@Member
async function parse(command, text, message) {
  const { options } = command.data.toJSON();
  const values = {};
  let rest = text.trim();
  const fail = (o) => new Oops(`Check the ${o.name}${o.choices?.length ? ` (${o.choices.map((c) => c.name).join(', ')})` : ''}. Use it like this: ${usage(command)}`);
  for (const [whole, name, word] of rest.matchAll(/(?:^|\s)([a-z_]+):(\S+)/g)) {
    const o = options.find((x) => x.name === name);
    if (!o) continue;
    values[name] = await read(o, word, message.guild);
    if (values[name] === undefined) throw fail(o);
    rest = rest.replace(whole.trim(), '').trim();
  }
  for (const [n, o] of options.entries()) {
    if (values[o.name] !== undefined) continue;
    if (o.type === T.Attachment) values[o.name] = message.attachments.first();
    else if (rest) {
      const laterText = options.slice(n + 1).some((x) => x.type === T.String && !x.choices?.length);
      const all = o.type === T.String && !o.choices?.length && !laterText;
      const word = all ? rest : rest.split(/\s+/, 1)[0];
      values[o.name] = await read(o, word, message.guild);
      if (values[o.name] !== undefined) rest = rest.slice(word.length).trim();
    }
    if (values[o.name] === undefined && o.required) throw fail(o);
  }
  if (rest) throw new Oops(`I don't understand "${rest.slice(0, 50)}". Use it like this: ${usage(command)}`);
  const { user } = values;
  const member = user?.username ? await message.guild.members.fetch(user.id).catch(() => null) : null;
  return { values, member };
}

// Makes a $message look like a slash command, so every command is written once.
function likeSlash(message, { values, member }) {
  const get = (name) => values[name] ?? null;
  const reply = ({ flags, allowedMentions, ...body }) => message.reply({ ...body, allowedMentions: { parse: [], ...allowedMentions, repliedUser: false } });
  const answer = (body) => reply(typeof body === 'string' ? { content: body } : body);
  return {
    message, user: message.author, member: message.member, guild: message.guild, guildId: message.guild.id, client: message.client,
    channel: message.channel, channelId: message.channelId, memberPermissions: message.member.permissionsIn(message.channel),
    options: {
      getUser: get, getMember: () => member, getString: get, getInteger: get, getChannel: get, getRole: get, getAttachment: get,
    },
    reply: answer, editReply: answer, followUp: answer,
    deferReply: () => message.channel.sendTyping(),
    showModal: (modal, id) => answer({
      content: 'Tap to write it.',
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`write:${id}`).setLabel('Write').setEmoji('✏️').setStyle(ButtonStyle.Primary))],
    }),
  };
}

// Gives true when the message was a command.
async function onText(message) {
  const [, name, text] = message.content.match(/^\$\s?([a-z][\w-]*)(?:\s+([\s\S]*))?$/i) ?? [];
  if (!name) return false;
  const command = byName.get(name.toLowerCase());
  if (!command || command.menu) {
    const { replies } = store.guildData(message.guild.id);
    if (!Object.hasOwn(replies, name.toLowerCase())) return false;
    await message.channel.send(replies[name.toLowerCase()]);
    return true;
  }
  try {
    // Slash commands are hidden from people without this permission. $ has to check it here.
    const needs = BigInt(command.data.toJSON().default_member_permissions ?? 0);
    needPerms(message.channel, message.member, message.guild.members.me, needs, [P.ViewChannel, P.SendMessages, P.EmbedLinks]);
    if (command.quiet) throw new Oops(`Use \`/${command.data.name}\` for this, so only you can see it.`);
    await start(likeSlash(message, await parse(command, text ?? '', message)), command);
  } catch (e) {
    await message.reply({ content: sayWhy(e), allowedMentions: { parse: [], repliedUser: false } }).catch((err) => console.error(err.message));
  }
  return true;
}

module.exports = { commands, byName, handle, onText };
