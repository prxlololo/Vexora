const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { AttachmentBuilder, PermissionFlagsBits: P } = require('discord.js');
const ffmpeg = require('ffmpeg-static');
const art = require('./art');
const { Oops, cmd } = require('./lib');

const MAX = 10 * 1024 * 1024;
const file = (o) => o.setName('file').setDescription('The picture');

// Only files uploaded to Discord, never a link: the bot must not open addresses people type.
async function source(i, kinds) {
  let a = i.options.getAttachment('file');
  const id = i.message?.reference?.messageId;
  if (!a && id) a = (await i.channel.messages.fetch(id)).attachments.first();
  if (!a) throw new Oops('Reply to a picture with this command, or add one.');
  if (!kinds.test(a.contentType ?? '')) throw new Oops("I can't use that kind of file.");
  if (a.size > MAX) throw new Oops('That file is over 10 MB.');
  return a;
}
async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Picture: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Same care as with music: only plain pictures and clips, and no environment, so no token to steal.
const FORMATS = 'png_pipe,jpeg_pipe,webp_pipe,gif,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm';
async function toGif(input) {
  const name = path.join(os.tmpdir(), `gif-${randomUUID()}`);
  try {
    await fs.promises.writeFile(name, input);
    const { stdout } = await promisify(execFile)(ffmpeg, ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-format_whitelist', FORMATS, '-t', '6', '-i', name,
      '-filter_complex', "[0:v:0]fps=10:eof_action=pass,scale='min(400,iw)':-2,split[a][b];[a]palettegen[p];[b][p]paletteuse", '-threads', '1', '-f', 'gif', 'pipe:1'],
    { env: {}, encoding: 'buffer', maxBuffer: MAX, timeout: 40_000, killSignal: 'SIGKILL' });
    return stdout;
  } catch (e) {
    console.error('gif:', String(e.stderr || e.message).slice(0, 300));
    throw new Oops('I could not make a GIF of that.');
  } finally {
    fs.rm(name, { force: true }, () => {});
  }
}

const commands = [
  {
    data: cmd('gif', 'Turn a picture or short clip into a GIF').addAttachmentOption(file),
    member: [], bot: P.AttachFiles, heavy: true,
    async run(i) {
      const a = await source(i, /^(image\/(png|jpeg|webp|gif)|video\/(mp4|quicktime|webm))/);
      await i.deferReply();
      await i.editReply({ files: [new AttachmentBuilder(await toGif(await download(a.url)), { name: 'vexora.gif' })] });
    },
  },
  {
    data: cmd('caption', 'Put text above a picture').addStringOption((o) => o.setName('text').setDescription('The text').setMaxLength(200).setRequired(true)).addAttachmentOption(file),
    member: [], bot: P.AttachFiles, heavy: true,
    async run(i) {
      const a = await source(i, /^image\/(png|jpeg|webp)/);
      if (!a.width) throw new Oops("I can't use that kind of file.");
      await i.deferReply();
      // Discord makes it smaller for us, so a huge photo does not fill the memory
      const scale = Math.min(1, 1000 / Math.max(a.width, a.height));
      const url = new URL(a.proxyURL);
      url.searchParams.set('width', Math.max(1, Math.round(a.width * scale)));
      url.searchParams.set('height', Math.max(1, Math.round(a.height * scale)));
      const image = await art.caption({ image: await download(url), text: i.options.getString('text') });
      await i.editReply({ files: [new AttachmentBuilder(image, { name: 'caption.png' })] });
    },
  },
];

module.exports = { title: 'Pictures', commands, toGif };
