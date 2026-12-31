// Removes doubles that /build made after the data got lost. Keeps the oldest of each, and everything somebody wrote in.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const store = require('./store');
const { FILE, state } = require('./backup');
const { modLog, who, cut } = require('./log');
const { Oops, everyone, cmd } = require('./lib');
const { ROLES, CHANNELS } = require('./theme');
const { same, isHidden, freshPost, needAll, alone, POSTS } = require('./build');

const GAME = ['updates', 'game-chat', 'ideas'];
const old = (a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1);

function doubles(guild) {
  const groups = [];
  const channels = [...guild.channels.cache.values()].filter((c) => !c.isThread()).sort(old);
  const specs = CHANNELS.flatMap((c) => [{ ...c, category: true }, ...c.channels]);
  for (const spec of specs) {
    const type = spec.category ? ChannelType.GuildCategory : spec.voice ? ChannelType.GuildVoice : ChannelType.GuildText;
    groups.push(channels.filter((c) => c.type === type && same(c.name, spec.name) && (!(spec.private || spec.booster) || isHidden(c))));
  }
  for (const r of guild.roles.cache.values()) {
    const [, emoji, name] = r.name.match(/^(\S+) (.+) Ping$/) ?? [];
    const cats = name ? channels.filter((c) => c.type === ChannelType.GuildCategory && same(c.name, `${emoji} ${name.toUpperCase()}`)) : [];
    if (cats.length < 2) continue;
    groups.push(cats);
    for (const end of GAME) groups.push(channels.filter((c) => c.type === ChannelType.GuildText && c.name.endsWith(end) && cats.some((k) => k.id === c.parentId)));
  }
  const roles = [...guild.roles.cache.values()].filter((r) => !r.managed && (ROLES.some((x) => x.name === r.name) || r.name.endsWith(' Ping'))).sort(old);
  for (const name of new Set(roles.map((r) => r.name))) groups.push(roles.filter((r) => r.name === name));
  const swap = new Map(); // id of the double -> the one that stays
  for (const [keep, ...rest] of groups) for (const x of rest) swap.set(x.id, keep.id);
  return swap;
}

// Only what I posted during the build itself counts as empty.
const mine = (m, me) => m.author.id === me && (m.embeds[0]?.image?.url.includes('banner.png') || m.embeds[0]?.title === 'Server built' || m.attachments.some((a) => a.name === FILE));

async function plan(guild) {
  const swap = doubles(guild);
  if (swap.size) await everyone(guild);
  const [remove, stay] = [[], []];
  const all = [...swap.keys()].map((id) => guild.channels.cache.get(id) ?? guild.roles.cache.get(id));
  for (const x of all.filter((c) => c.type !== ChannelType.GuildCategory)) {
    let empty;
    if (x.type === undefined) empty = x.editable && !x.members.size;
    else empty = !(x.isVoiceBased() && x.members.size) && !x.threads?.cache.size && (await x.messages.fetch({ limit: 100 }).then((all) => all.every((m) => mine(m, guild.client.user.id)), () => false)); // one I can't read stays
    (empty ? remove : stay).push(x);
  }
  const gone = new Set(remove.map((x) => x.id));
  for (const x of all.filter((c) => c.type === ChannelType.GuildCategory)) {
    (guild.channels.cache.every((c) => c.parentId !== x.id || gone.has(c.id)) ? remove : stay).push(x);
  }
  return { swap, remove, stay };
}

const list = (all) => cut(all.map((x) => (x.type === undefined ? `@${x.name}` : x.name)).join(', '), 800);

async function go(i) {
  if (!i.memberPermissions.has(P.Administrator)) throw new Oops('Only administrators can do this.');
  needAll(i.guild);
  await alone(i.guild, async () => {
    const { guild } = i;
    await i.update({ content: '🧹 Cleaning… this takes about a minute.', components: [] });
    const { swap, remove, stay } = await plan(guild); // looked at again: somebody may have written something since
    const { settings } = store.guildData(guild.id);
    for (const place of [settings, settings.built ?? {}, ...(settings.built?.games ?? [])]) {
      for (const key in place) if (swap.has(place[key])) place[key] = swap.get(place[key]);
    }
    store.save();
    state.delete(guild.id); // the backup may move to the older channel
    const failed = [];
    for (const x of remove) await x.delete('Double from /build').catch((e) => { failed.push(x); console.error(`Could not delete ${x.name}:`, e.message); });
    for (const key in POSTS) if (guild.channels.cache.has(settings.built?.[key])) await freshPost(guild, settings.built, key).catch((e) => console.error(`Post in ${key}:`, e.message));
    const left = [...stay, ...failed];
    await i.editReply(`✅ Removed ${remove.length - failed.length} doubles.${left.length ? `\nStill here, because they are in use or I could not delete them: ${list(left)}` : ''}`);
    await modLog(guild, 'Doubles removed', { mod: who(i.user), reason: 'Clean up', details: list(remove) });
  });
}

const commands = [{
  data: cmd('cleanup', 'Remove double channels and roles that /build made', P.Administrator),
  member: P.Administrator, bot: [],
  async run(i) {
    needAll(i.guild);
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const { remove, stay } = await plan(i.guild);
    const kept = stay.length ? `\n\n**Doubles I will not touch, people use them:** ${list(stay)}` : '';
    if (!remove.length) return i.editReply(`No empty doubles found.${kept}`);
    await i.editReply({
      content: `**I will delete these ${remove.length} empty doubles:** ${list(remove)}\n\nThe older ones stay, with all their messages.${kept}`,
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('cleanup').setLabel('Delete the doubles').setStyle(ButtonStyle.Danger))],
    });
  },
}];

module.exports = { title: 'Clean up', commands, buttons: { cleanup: go } };
