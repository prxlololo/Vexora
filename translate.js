const { EmbedBuilder } = require('discord.js');
const { Oops, cmd, choices } = require('./lib');
const { BLUE } = require('./theme');

const LANGUAGES = {
  English: 'en', Tagalog: 'tl', Spanish: 'es', Portuguese: 'pt', French: 'fr', German: 'de', Italian: 'it', Dutch: 'nl', Polish: 'pl',
  Russian: 'ru', Ukrainian: 'uk', Turkish: 'tr', Arabic: 'ar', Hindi: 'hi', Indonesian: 'id', Malay: 'ms', Vietnamese: 'vi', Thai: 'th',
  Japanese: 'ja', Korean: 'ko', Chinese: 'zh-CN', Romanian: 'ro', Greek: 'el', Swedish: 'sv', Czech: 'cs',
};
const MAX = 1000;
const HTML = { '&#39;': "'", '&#10;': '\n', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&amp;': '&' };

// The service takes 500 bytes at a time.
function pieces(text, max = 500) {
  const out = [''];
  for (const part of text.match(/\s+|\S{1,100}/gu)) {
    if (Buffer.byteLength(out.at(-1) + part) > max) out.push('');
    out[out.length - 1] += part;
  }
  return out.filter((p) => p.trim());
}

// shortcut: the free service allows about 5000 letters a day (shared with other bots on the same host address), 50000 with MYMEMORY_EMAIL set on the host. Move to a paid one after that.
async function translate(text, to) {
  const done = [];
  for (const q of pieces(text)) {
    const query = new URLSearchParams({ q, langpair: `Autodetect|${to}` });
    if (process.env.MYMEMORY_EMAIL) query.set('de', process.env.MYMEMORY_EMAIL);
    const res = await fetch(`https://api.mymemory.translated.net/get?${query}`, { signal: AbortSignal.timeout(10_000) });
    const body = await res.json().catch(() => ({}));
    const got = body.responseData?.translatedText ?? '';
    const said = `${got} ${body.responseDetails ?? ''}`;
    if (res.status === 429 || Number(body.responseStatus) === 429 || /MYMEMORY WARNING/i.test(said)) throw new Oops('The free translations are used up for now. Try again later.');
    if (/DISTINCT LANGUAGES/i.test(said) || body.responseData?.detectedLanguage?.split('-')[0] === to.split('-')[0]) { // it already is in that language
      done.push(q);
      continue;
    }
    if (!res.ok || Number(body.responseStatus) !== 200 || !got) throw new Error(`Translate: ${res.status} ${said}`);
    done.push(got.replace(/&(?:#39|#10|quot|lt|gt|amp);/g, (e) => HTML[e]));
  }
  return done.join(' ');
}

const commands = [
  {
    data: cmd('translate', 'Translate a message, to English or another language')
      .addStringOption((o) => choices(o.setName('to').setDescription('Language (English if left empty)'), Object.keys(LANGUAGES).map((n) => [n, n.toLowerCase()])))
      .addStringOption((o) => o.setName('text').setDescription('What to translate (the last message here if left empty)').setMaxLength(MAX)),
    member: [], bot: [], heavy: true,
    async run(i) {
      const to = i.options.getString('to') ?? 'english';
      const [name, code] = Object.entries(LANGUAGES).find(([n]) => n.toLowerCase() === to);
      const source = i.options.getString('text') ?? (await require('./extra').findMessage(i).catch(() => null))?.content;
      // Names and custom emoji stay here, only the words go to the service.
      const text = source?.replace(/<(?:@[!&]?|#|a?:\w+:)\d+>/g, '').trim();
      if (!text) throw new Oops('Reply to a message with $tr, or write the text after it.');
      if (text.length > MAX) throw new Oops(`That is too long. I can do ${MAX} letters at a time.`);
      await i.deferReply();
      const result = await translate(text, code);
      const flat = (s) => s.toLowerCase().replace(/\s+/g, '');
      if (flat(result) === flat(text)) throw new Oops(`That looks like ${name} already. For another language, write it after the command, like \`$tr spanish\`.`);
      await i.editReply({ embeds: [new EmbedBuilder().setColor(BLUE).setDescription(result.slice(0, 4000)).setFooter({ text: `🌐 ${name}` })] });
    },
  },
];

module.exports = { title: 'Translate', commands, pieces, translate };
