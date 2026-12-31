// Names, colours and texts of the server. One look for the whole studio, not tied to a single game.
const STUDIO = 'Vexora Studios';
const BLUE = 0x6d7bff;
const GOLD = 0xffd45a;

// Level needed, name, colour. The rarities players know from the games.
const LEVELS = [
  [1, 'Common', '#9aa4c0'], [5, 'Uncommon', '#6cff8e'], [10, 'Rare', '#62ccff'], [20, 'Epic', '#c88aff'],
  [35, 'Legendary', '#ffb165'], [50, 'Mythic', '#ff6f8a'], [75, 'Secret', '#ff5af1'],
];

const ROLES = [
  { key: 'owner', name: '👑 Studio Owner', color: '#ffd45a', hoist: true },
  { key: 'dev', name: '🛠️ Developer', color: '#4dffe6', hoist: true },
  { key: 'staff', name: '🛡️ Moderator', color: '#56b4ff', hoist: true, mod: true },
  { key: 'creator', name: '🎬 Content Creator', color: '#ff9ee0', hoist: true },
  { key: 'tester', name: '🧪 Tester', color: '#7de36a', hoist: true },
  ...LEVELS.map(([level, name, color]) => ({ key: `level${level}`, name: `✦ ${name}`, color })).reverse(),
  { key: 'member', name: '🎮 Player' },
  { key: 'ping_news', name: '📢 News Ping', ping: 'News' },
  { key: 'ping_sneak', name: '👀 Sneak Peek Ping', ping: 'Sneak peeks' },
  { key: 'ping_event', name: '🎉 Event Ping', ping: 'Events' },
];

// read: members can only read. private: staff only. booster: staff and boosters.
const CHANNELS = [
  { key: 'c_start', name: '🚀 START HERE', channels: [
    { key: 'welcome', name: '👋┃welcome', read: true },
    { key: 'rules', name: '📜┃rules', read: true },
    { key: 'roles', name: '🎭┃roles', read: true },
  ] },
  { key: 'c_news', name: '📢 STUDIO NEWS', channels: [
    { key: 'news', name: '📢┃announcements', read: true },
    { key: 'sneak', name: '👀┃sneak-peeks', read: true },
    { key: 'codes', name: '🎟️┃codes', read: true },
    { key: 'giveaways', name: '🎁┃giveaways', read: true },
  ] },
  { key: 'c_chat', name: '💬 COMMUNITY', channels: [
    { key: 'chat', name: '💬┃chat' },
    { key: 'media', name: '📸┃media' },
    { key: 'questions', name: '❓┃questions' },
    { key: 'cmds', name: '🤖┃cmds' },
    { key: 'starboard', name: '⭐┃starboard', read: true },
    { key: 'levels', name: '📈┃levels', read: true },
  ] },
  { key: 'c_tickets', name: '🎫 SUPPORT', channels: [{ key: 'tickets', name: '🎫┃tickets', read: true }] },
  { key: 'c_boost', name: '💎 BOOSTER LOUNGE', booster: true, channels: [
    { key: 'boostchat', name: '💎┃booster-chat', booster: true },
    { key: 'boostmedia', name: '✨┃booster-media', booster: true },
    { key: 'boostvoice', name: '💎 Booster Voice', booster: true, voice: true },
  ] },
  { key: 'c_music', name: '🎵 VOICE', channels: [
    { key: 'musiccmds', name: '🎵┃music-cmds' },
    { key: 'music', name: '🎵 Music', voice: true },
    { key: 'hangout', name: '🔊 Hangout', voice: true },
  ] },
  { key: 'c_staff', name: '🔒 STAFF', private: true, channels: [
    { key: 'staffnews', name: '📌┃staff-news', private: true },
    { key: 'staffchat', name: '🔒┃staff-chat', private: true },
    { key: 'modcmds', name: '🔨┃mod-cmds', private: true },
    { key: 'apps', name: '📝┃applications', private: true },
    { key: 'staffvoice', name: '🔒 Staff Voice', private: true, voice: true },
  ] },
  { key: 'c_logs', name: '📋 LOGS', private: true, channels: [
    { key: 'logs', name: '📋┃mod-logs', private: true },
    { key: 'msglogs', name: '💬┃message-logs', private: true },
    { key: 'joinlogs', name: '🚪┃join-logs', private: true },
    { key: 'ticketlogs', name: '🎫┃ticket-logs', private: true },
    { key: 'backup', name: '💾┃backup', private: true },
  ] },
];

const FIRST_GAME = { name: 'Bait a Monster', emoji: '🎣' };

const RULES = [
  ['Be kind', 'No hate, bullying or threats. Jokes stop when someone asks.'],
  ['Keep it clean', 'No adult or shocking content. Players of all ages are here.'],
  ['No spam', 'No flooding, mass pings or begging.'],
  ['No ads', 'No server invites or promotion without staff permission.'],
  ['No cheating or scams', 'No exploits, account trading or fake giveaways.'],
  ['Stay safe', 'Never share passwords or personal details. Staff will never ask for them.'],
  ['Use the right channel', 'Questions go in questions, clips in media, commands in cmds.'],
  ['Listen to staff', 'Problem with a decision? Open a ticket, do not argue in chat.'],
];

module.exports = { STUDIO, BLUE, GOLD, LEVELS, ROLES, CHANNELS, FIRST_GAME, RULES };
