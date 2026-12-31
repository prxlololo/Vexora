# Vexora Studios bot

One bot for the studio's Discord server. Every command works with `/` and with `$`. `/help` lists them all.

- Moderation and logs, automod, snipe, temporary bans and roles, case numbers, staff notes, `/lockdown`, voice mute, deafen and kick
- `/testwelcome` posts the welcome message for you, to see if it works
- `/leaderboard` for messages and voice time, all time or this week
- Giveaways, polls, reminders, starboard, application forms, embed maker
- Auto-replies, auto-reactions, auto-delete, repeating messages
- Short names like `$b` for ban, your own with `$alias gag timeout`, another sign with `$prefix !`
- `$gif` and `$caption` on a picture. `$invites` needs the extra permission Manage Server
- `/build` sets up the server: roles, channels, rules, tickets, level roles, booster lounge. It never deletes anything.
- `/addgame 🗼 Tower Rush` adds channels and a ping role for a new game
- Tickets, welcome pictures, quote pictures, custom commands, AFK
- `$q` quotes a message, `$tr` translates it to English, `$tr spanish` to another language. The text goes to the free MyMemory service (about 5000 letters a day)
- Music from uploaded sound files (no YouTube or Spotify)

## Set up from a phone

**1. discord.com/developers/applications**
- Open your bot (or New Application). On **Bot**, turn on **Server Members Intent** and **Message Content Intent**, save.
- Tap **Reset Token** and copy it. Never share it or put it in a file here.

**2. A host with Node.js 22 or newer**
- bot-hosting.net: runtime Node.js, upload the files of the zip, start command `npm start`, add the variable `DISCORD_TOKEN`.
- Railway: deploy from a GitHub repo, add the variable `DISCORD_TOKEN` and a **Volume** at `/data`. Without the volume, settings, and warnings are lost on every restart.
- The log shows "Online as ..." and an invite link.

**3. In the server**
- Open the invite link. In Server Settings > Roles, drag the bot's role to the top, under your own.
- Type `/build` and tap **Build it**.

`/snipe` and `/editsnipe` are for staff. Open them up in Server Settings > Integrations.

## Change things
- Studio name, colours, roles, channels, levels and rules: `theme.js`. Channels and roles already made stay as they are.
- Data is in one file, `data.json`, on the volume. Run one copy of the bot only.
- Tests: `npm test`

The bot keeps a copy of its data in the private channel `💾┃backup` and gets it back from there if the host wipes the `data` folder.

If `/build` ever made doubles, `/cleanup` lists them and removes the empty newer ones after you confirm.

Levels come from the Arcane bot. `/build` makes the roles for its rewards and lets it post in the levels channel.
