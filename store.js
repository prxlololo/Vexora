const fs = require('node:fs');
const path = require('node:path');

const dir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const file = path.join(dir, 'data.json');
fs.mkdirSync(dir, { recursive: true });

// A damaged file throws here on purpose, so it is never overwritten with an empty one.
const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};

const EMPTY = {
  settings: {}, warnings: {}, locks: {}, afk: {}, tickets: {}, replies: {}, notes: {}, cases: [], lockdown: [], jobs: [], lastJob: 0,
  giveaways: {}, hides: {}, aliases: {}, autoreact: [], stars: {}, autoreplies: {}, autodelete: {}, forms: {}, applied: {}, msgs: {}, voice: {}, week: { of: 0, msgs: {}, voice: {} },
};
function guildData(id) {
  const mine = (data[id] ??= {});
  for (const key in EMPTY) mine[key] ??= structuredClone(EMPTY[key]); // also fills what older files do not have
  return mine;
}

// shortcut: rewrites the whole file on each change, move to SQLite if it grows past a few MB
function save() {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
  fs.renameSync(`${file}.tmp`, file);
}

// For things that change all the time (message counts): at most one write every 5 seconds, and one more on shutdown.
let timer;
function saveSoon() {
  timer ??= setTimeout(() => { timer = null; save(); }, 5000);
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { if (timer) save(); process.exit(0); });

const lasts = !process.env.RAILWAY_ENVIRONMENT_ID || !!process.env.RAILWAY_VOLUME_MOUNT_PATH;

module.exports = { guildData, save, saveSoon, lasts };
