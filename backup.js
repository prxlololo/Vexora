// Hosts can wipe the folder with the data on an update, so a copy lives in a private channel of the server itself.
const { AttachmentBuilder, ChannelType, PermissionFlagsBits: P } = require('discord.js');
const store = require('./store');
const { minutely } = require('./jobs');
const { CHANNELS } = require('./theme');

const NAME = CHANNELS.flatMap((c) => c.channels).find((c) => c.key === 'backup').name;
const FILE = 'vexora-backup.json';
const EVERY = 5 * 60_000;
const state = new Map(); // guild id -> { text, at, message }. Only there once restore() is done, so an empty bot never replaces a good copy.

const room = (guild) => guild.channels.cache.find((c) => c.name === NAME && c.type === ChannelType.GuildText && !c.permissionsFor(guild.id).has(P.ViewChannel));

async function restore(guild) {
  const message = (await room(guild)?.messages.fetch({ limit: 20 }))
    ?.find((m) => m.author.id === guild.client.user.id && m.attachments.some((a) => a.name === FILE));
  const mine = store.guildData(guild.id);
  if (message && !mine.settings.built) {
    const res = await fetch(message.attachments.find((a) => a.name === FILE).url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Backup: ${res.status}`);
    Object.assign(mine, await res.json());
    store.save();
    console.log('Got the saved data back from the backup channel.');
  }
  state.set(guild.id, { at: 0, message });
}

// shortcut: up to 5 minutes of message counts can be missing after a wipe, lower EVERY if that matters
async function backup(guild, now = Date.now()) {
  if (!state.has(guild.id)) await restore(guild);
  const last = state.get(guild.id);
  const channel = room(guild);
  const data = store.guildData(guild.id);
  const text = JSON.stringify(data);
  if (!channel || !data.settings.built || now - last.at < EVERY || text === last.text) return;
  const payload = { content: '💾 My saved data. Please keep this message.', files: [new AttachmentBuilder(Buffer.from(text), { name: FILE })] };
  const old = last.message;
  const message = old
    ? await old.edit({ ...payload, attachments: [] }).catch((e) => { if (e.code !== 10008) throw e; return channel.send(payload); })
    : await channel.send(payload);
  state.set(guild.id, { text, at: now, message });
}
minutely.push((guild) => backup(guild));

module.exports = { restore, backup, state, FILE };
