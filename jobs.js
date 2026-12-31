// Things that must happen later, also after a restart: ending bans, reminders, giveaways, repeating messages.
const store = require('./store');
const { Oops } = require('./lib');

const kinds = {}; // name -> async (guild, job)
const minutely = []; // async (guild), once a minute

const UNIT = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
function duration(text, maxDays = 365) {
  const clean = text.toLowerCase().replace(/\s+/g, '');
  if (!/^(?:\d{1,4}(?:weeks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m))+$/.test(clean)) throw new Oops('Write the time like this: 10m, 2h, 3d or 1w.');
  const ms = [...clean.matchAll(/(\d+)([a-z])/g)].reduce((sum, [, n, unit]) => sum + n * UNIT[unit], 0);
  if (ms < UNIT.m || ms > maxDays * UNIT.d) throw new Oops(`The time must be between 1 minute and ${maxDays} days.`);
  return ms;
}
const when = (at) => `<t:${Math.floor(at / 1000)}:R>`;

function add(guildId, job) {
  const data = store.guildData(guildId);
  data.lastJob += 1;
  data.jobs.push({ id: data.lastJob, ...job });
  store.save();
  return data.lastJob;
}

function drop(guildId, test) {
  const data = store.guildData(guildId);
  const keep = data.jobs.filter((j) => !test(j));
  const gone = data.jobs.length - keep.length;
  if (gone) { data.jobs = keep; store.save(); }
  return gone;
}

async function runDue(guild, now = Date.now()) {
  const data = store.guildData(guild.id);
  for (const job of data.jobs.filter((j) => j.at <= now)) {
    if (!data.jobs.includes(job)) continue; // taken away while another one ran
    data.jobs = data.jobs.filter((j) => j !== job);
    try {
      await kinds[job.type](guild, job);
    } catch (e) {
      const tries = (job.tries ?? 0) + 1;
      console.error(`Job ${job.type}, try ${tries}:`, e.message);
      if (tries < 6) data.jobs.push({ ...job, tries, at: now + 60_000 * 2 ** tries });
    }
    store.save(); // after the work: a crash in between runs it again instead of losing it
  }
}

let timer;
function start(client) {
  let busy = false;
  let ticks = 0;
  timer ??= setInterval(async () => {
    if (busy) return;
    busy = true;
    ticks += 1;
    for (const guild of client.guilds.cache.values()) {
      if (!guild.available) continue;
      await runDue(guild).catch((e) => console.error('Jobs:', e));
      if (ticks % 6 === 0) for (const work of minutely) await work(guild).catch((e) => console.error('Every minute:', e.message));
    }
    busy = false;
  }, 10_000);
}

module.exports = { kinds, minutely, duration, when, add, drop, runDue, start };
