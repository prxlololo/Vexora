const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const {
  AudioPlayerStatus, StreamType, VoiceConnectionStatus, createAudioPlayer, createAudioResource, entersState, joinVoiceChannel,
} = require('@discordjs/voice');
const { ChannelType, EmbedBuilder, PermissionFlagsBits: P } = require('discord.js');
const ffmpeg = require('ffmpeg-static');
const { cut } = require('./log');
const { Oops, cmd } = require('./lib');
const { BLUE } = require('./theme');

const [MAX_MB, MAX_QUEUE, IDLE_MS] = [30, 25, 120_000];
const rooms = new Map();

// Only plain sound files, and an empty environment: a trick file must not read other files or the bot token.
const FORMATS = 'mp3,ogg,wav,flac,aac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm';
function encode(file) {
  const child = spawn(ffmpeg, ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-format_whitelist', FORMATS, '-i', file,
    '-vn', '-map', '0:a:0', '-c:a', 'libopus', '-b:a', '96k', '-ar', '48000', '-ac', '2', '-f', 'ogg', 'pipe:1'],
  { env: {}, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', (d) => console.error('ffmpeg:', cut(String(d), 300)));
  child.on('error', (e) => console.error('ffmpeg:', e.message));
  return child;
}

const remove = (song) => fs.rm(song.file, { force: true }, () => {});

function endSong(room) {
  room.child?.kill('SIGKILL');
  if (room.now) remove(room.now);
  room.now = room.child = null;
}

function leave(guildId) {
  const room = rooms.get(guildId);
  if (!room) return;
  rooms.delete(guildId);
  clearTimeout(room.idle);
  endSong(room);
  room.queue.forEach(remove);
  room.player.stop(true);
  if (room.link.state.status !== VoiceConnectionStatus.Destroyed) room.link.destroy();
}

function next(guildId) {
  const room = rooms.get(guildId);
  if (!room) return;
  endSong(room);
  room.now = room.queue.shift() ?? null;
  clearTimeout(room.idle);
  if (!room.now) {
    room.idle = setTimeout(() => leave(guildId), IDLE_MS);
    room.idle.unref();
    return;
  }
  room.child = encode(room.now.file);
  room.player.play(createAudioResource(room.child.stdout, { inputType: StreamType.OggOpus }));
}

async function join(i, channel) {
  const { guildId } = i;
  const link = joinVoiceChannel({ channelId: channel.id, guildId, adapterCreator: i.guild.voiceAdapterCreator, selfDeaf: true });
  link.on('error', (e) => console.error('Voice:', e.message));
  try {
    await entersState(link, VoiceConnectionStatus.Ready, 20_000);
  } catch {
    link.destroy();
    throw new Oops('I could not join the voice channel.');
  }
  const player = createAudioPlayer();
  const room = { link, player, queue: [], now: null, child: null, idle: null, channelId: channel.id };
  rooms.set(guildId, room);
  link.subscribe(player);
  player.on(AudioPlayerStatus.Idle, () => next(guildId));
  player.on('error', (e) => console.error('Player:', e.message)); // Idle follows by itself
  link.on(VoiceConnectionStatus.Disconnected, () => {
    Promise.race([entersState(link, VoiceConnectionStatus.Signalling, 5000), entersState(link, VoiceConnectionStatus.Connecting, 5000)])
      .catch(() => leave(guildId));
  });
  return room;
}

async function download(attachment) {
  const file = path.join(os.tmpdir(), `song-${randomUUID()}`);
  try {
    const res = await fetch(attachment.url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Song: ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
  } catch (e) {
    fs.rm(file, { force: true }, () => {});
    throw e;
  }
  return file;
}

function myRoom(i) {
  const room = rooms.get(i.guildId);
  if (!room) throw new Oops('Nothing is playing.');
  if (i.member.voice.channelId !== room.channelId) throw new Oops(`Come to <#${room.channelId}> first.`);
  return room;
}

const joining = new Set();
const commands = [
  {
    data: cmd('play', 'Play a sound file in your voice channel')
      .addAttachmentOption((o) => o.setName('file').setDescription('MP3, M4A, WAV, OGG or FLAC').setRequired(true)),
    member: [], bot: [], heavy: true,
    async run(i) {
      const { channel } = i.member.voice;
      if (channel?.type !== ChannelType.GuildVoice) throw new Oops('Join a voice channel first.');
      const missing = channel.permissionsFor(i.guild.members.me).missing([P.ViewChannel, P.Connect, P.Speak]);
      if (missing.length) throw new Oops(`I can't join or speak in ${channel}.`);
      const a = i.options.getAttachment('file');
      if (!/^(audio|video)\//.test(a.contentType ?? '')) throw new Oops('That is not a sound file.');
      if (a.size > MAX_MB * 1024 * 1024) throw new Oops(`That file is over ${MAX_MB} MB.`);
      let room = rooms.get(i.guildId);
      if (room && room.channelId !== channel.id) throw new Oops(`I am playing in <#${room.channelId}>.`);
      if (room?.queue.length >= MAX_QUEUE) throw new Oops('The queue is full.');
      if (joining.has(i.guildId)) throw new Oops('One moment, I am joining.');
      if (!room) joining.add(i.guildId);
      try {
        await i.deferReply();
        room ??= await join(i, channel);
      } finally {
        joining.delete(i.guildId);
      }
      const song = { file: await download(a), title: cut((a.title ?? a.name).replace(/\.\w+$/, '').replaceAll('_', ' '), 80), by: i.user.id };
      if (rooms.get(i.guildId) !== room) { remove(song); throw new Oops('The music was stopped.'); }
      room.queue.push(song);
      const waits = !!room.now;
      if (!waits) next(i.guildId);
      await i.editReply(waits ? `➕ In the queue: **${song.title}**` : `🎵 Now playing: **${song.title}**`);
    },
  },
  {
    data: cmd('pause', 'Pause the music, or go on'),
    member: [], bot: [],
    run(i) {
      const { player } = myRoom(i);
      const paused = player.state.status === AudioPlayerStatus.Paused;
      if (paused) player.unpause(); else player.pause();
      return i.reply(paused ? '▶️ Going on.' : '⏸️ Paused.');
    },
  },
  {
    data: cmd('skip', 'Skip this song'),
    member: [], bot: [],
    run(i) {
      const room = myRoom(i);
      if (!room.now) throw new Oops('Nothing is playing.');
      const { title } = room.now;
      room.player.stop(true); // Idle starts the next one
      return i.reply(`⏭️ Skipped **${title}**.`);
    },
  },
  {
    data: cmd('stop', 'Stop the music and leave'),
    member: [], bot: [],
    run(i) {
      myRoom(i);
      leave(i.guildId);
      return i.reply('⏹️ Stopped.');
    },
  },
  {
    data: cmd('queue', 'Show the songs'),
    member: [], bot: [],
    run(i) {
      const room = rooms.get(i.guildId);
      if (!room?.now) throw new Oops('Nothing is playing.');
      const lines = [`🎵 **${room.now.title}** (<@${room.now.by}>)`, ...room.queue.map((s, n) => `${n + 1}. ${s.title} (<@${s.by}>)`)];
      return i.reply({ embeds: [new EmbedBuilder().setTitle('Queue').setColor(BLUE).setDescription(cut(lines.join('\n'), 4000))] });
    },
  },
];

// Leaves when everybody else has left, and follows when staff move the bot.
function onVoice(before, after) {
  const room = rooms.get(after.guild.id);
  if (!room) return;
  if (after.id === after.client.user.id && after.channelId) room.channelId = after.channelId;
  const people = after.guild.channels.cache.get(room.channelId)?.members.filter((m) => !m.user.bot).size;
  if (!people) leave(after.guild.id);
}

module.exports = { title: 'Music', commands, onVoice, encode, rooms };
