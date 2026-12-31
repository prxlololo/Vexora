const path = require('node:path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { STUDIO } = require('./theme');

const font = (file, name) => GlobalFonts.registerFromPath(path.join(__dirname, 'node_modules/@fontsource', file), name);
font('fredoka-one/files/fredoka-one-latin-400-normal.woff2', 'Game');
font('nunito/files/nunito-latin-400-normal.woff2', 'Text');
font('nunito/files/nunito-latin-ext-400-normal.woff2', 'TextExt');
font('nunito/files/nunito-latin-400-italic.woff2', 'TextItalic');
font('noto-color-emoji/files/noto-color-emoji-emoji-400-normal.woff2', 'Emoji');
const GAME = 'Game, Text, TextExt, Emoji, sans-serif';
const TEXT = 'Text, TextExt, Emoji, sans-serif';

async function picture(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Picture: ${res.status}`);
  return loadImage(Buffer.from(await res.arrayBuffer()));
}

function wrap(ctx, text, width) {
  const lines = [];
  for (const row of text.split('\n')) {
    let line = '';
    for (let word of row.split(/\s+/)) {
      if (line && ctx.measureText(`${line} ${word}`).width > width) { lines.push(line); line = ''; }
      while (ctx.measureText(word).width > width) { // one word wider than the line
        let n = [...word].length;
        while (n > 1 && ctx.measureText([...word].slice(0, n).join('')).width > width) n -= 1;
        lines.push([...word].slice(0, n).join(''));
        word = [...word].slice(n).join('');
      }
      line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines;
}

function shorten(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  const chars = [...text];
  while (chars.length && ctx.measureText(`${chars.join('')}…`).width > width) chars.pop();
  return `${chars.join('')}…`;
}

// White text on black, the person's picture in grey on the left, fading out.
async function quote({ text, name, handle, avatar }) {
  const [W, H] = [1200, 630];
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(await picture(avatar), 0, 0, H, H);
  const px = ctx.getImageData(0, 0, H, H);
  for (let i = 0; i < px.data.length; i += 4) {
    const g = px.data[i] * 0.3 + px.data[i + 1] * 0.59 + px.data[i + 2] * 0.11;
    px.data[i] = px.data[i + 1] = px.data[i + 2] = g;
  }
  ctx.putImageData(px, 0, 0);
  const fade = ctx.createLinearGradient(120, 0, 590, 0);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, '#000');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, H + 1, H);

  const [mid, width] = [870, 560];
  let size = 60;
  let lines;
  do {
    size -= 4;
    ctx.font = `${size}px ${TEXT}`;
    lines = wrap(ctx, text, width);
  } while (size > 20 && lines.length * size * 1.25 > 400);
  const most = Math.floor(400 / (size * 1.25));
  if (lines.length > most) lines = [...lines.slice(0, most - 1), `${lines[most - 1]}…`];
  const step = size * 1.25;
  let y = (H - lines.length * step - 85) / 2 + size;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  for (const line of lines) { ctx.fillText(line, mid, y); y += step; }
  ctx.font = `30px TextItalic, ${TEXT}`;
  ctx.fillText(shorten(ctx, `- ${name}`, width), mid, y + 15);
  ctx.font = `20px ${TEXT}`;
  ctx.fillStyle = '#777';
  ctx.fillText(`@${handle}`, mid, y + 48);
  ctx.textAlign = 'right';
  ctx.fillText(STUDIO, W - 14, H - 14);
  return c.toBuffer('image/png');
}

// The studio look, the same for every game: dark violet, a soft glow, faint gamepad shapes.
function backdrop(W, H) {
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  const back = ctx.createLinearGradient(0, 0, W, H);
  back.addColorStop(0, '#171a3d');
  back.addColorStop(1, '#4a31b8');
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.5, H * 0.45, 0, W * 0.5, H * 0.45, W * 0.45);
  glow.addColorStop(0, 'rgba(98,150,255,.45)');
  glow.addColorStop(1, 'rgba(98,150,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,.13)';
  ctx.lineWidth = 9;
  ctx.lineCap = ctx.lineJoin = 'round';
  const shapes = {
    ring: () => ctx.arc(0, 0, 1, 0, 7),
    cross: () => { ctx.moveTo(-1, 0); ctx.lineTo(1, 0); ctx.moveTo(0, -1); ctx.lineTo(0, 1); },
    gem: () => { ctx.moveTo(0, -1.1); ctx.lineTo(1.1, 0); ctx.lineTo(0, 1.1); ctx.lineTo(-1.1, 0); ctx.closePath(); },
    box: () => ctx.roundRect(-0.9, -0.9, 1.8, 1.8, 0.35),
  };
  for (const [shape, x, y, r, tilt] of [['gem', 0.07, 0.3, 34, 0.2], ['cross', 0.15, 0.78, 26, 0.35], ['ring', 0.93, 0.28, 36, 0], ['box', 0.85, 0.78, 28, 0.3],
    ['ring', 0.28, 0.14, 14, 0], ['cross', 0.73, 0.13, 15, 0.6], ['box', 0.03, 0.88, 15, 0.5], ['gem', 0.97, 0.7, 14, 0]]) {
    ctx.save();
    ctx.translate(W * x, H * y);
    ctx.rotate(tilt);
    ctx.scale(r, r);
    ctx.beginPath();
    shapes[shape]();
    ctx.restore();
    ctx.stroke();
  }
  return { c, ctx };
}

function outlined(ctx, text, x, y, size, color = '#fff') {
  ctx.font = `${size}px ${GAME}`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = size / 6;
  ctx.strokeStyle = '#0d0f18';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function frame(ctx, W, H) {
  ctx.lineJoin = 'miter';
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#0d0f18';
  ctx.strokeRect(6, 6, W - 12, H - 12);
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255,255,255,.5)';
  ctx.strokeRect(15, 15, W - 30, H - 30);
}

function banner(title) {
  const { c, ctx } = backdrop(1200, 320);
  ctx.textAlign = 'center';
  let size = 110;
  do { size -= 4; ctx.font = `${size}px ${GAME}`; } while (ctx.measureText(title).width > 1000 && size > 30);
  outlined(ctx, title, 600, 172, size);
  outlined(ctx, STUDIO, 600, 252, 38, '#ffd84f');
  frame(ctx, 1200, 320);
  return c.toBuffer('image/png');
}

function round(ctx, image, x, y, r) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip();
  ctx.drawImage(image, x - r, y - r, r * 2, r * 2);
  ctx.restore();
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
  ctx.lineWidth = 14; ctx.strokeStyle = '#0d0f18'; ctx.stroke();
  ctx.lineWidth = 6; ctx.strokeStyle = '#fff'; ctx.stroke();
}

async function welcome({ name, avatar, line }) {
  const { c, ctx } = backdrop(1000, 420);
  round(ctx, await picture(avatar), 500, 130, 84);
  ctx.textAlign = 'center';
  outlined(ctx, 'Welcome!', 500, 288, 64, '#ffd84f');
  ctx.font = `44px ${GAME}`;
  outlined(ctx, shorten(ctx, name, 860), 500, 342, 44);
  outlined(ctx, line, 500, 384, 26, '#d8efff');
  frame(ctx, 1000, 420);
  return c.toBuffer('image/png');
}

async function rank({ name, avatar, level, place, have, need, rarity, color }) {
  const { c, ctx } = backdrop(1000, 300);
  round(ctx, await picture(avatar), 145, 150, 88);
  ctx.font = `50px ${GAME}`;
  outlined(ctx, shorten(ctx, name, 470), 265, 108, 50);
  outlined(ctx, rarity, 265, 156, 34, color);
  ctx.textAlign = 'right';
  outlined(ctx, `Level ${level}`, 945, 108, 50, '#ffd84f');
  outlined(ctx, `#${place}`, 945, 156, 34);
  const bar = (w, paint) => { ctx.beginPath(); ctx.roundRect(265, 188, w, 44, 22); ctx.fillStyle = paint; ctx.fill(); };
  bar(680, '#141a2b');
  const gold = ctx.createLinearGradient(0, 188, 0, 232);
  gold.addColorStop(0, '#ffe267');
  gold.addColorStop(1, '#f0a312');
  if (have > 0) bar(Math.max(44, 680 * (have / need)), gold);
  ctx.beginPath(); ctx.roundRect(265, 188, 680, 44, 22);
  ctx.lineWidth = 6; ctx.strokeStyle = '#0d0f18'; ctx.stroke();
  ctx.textAlign = 'center';
  outlined(ctx, `${have} / ${need} XP`, 605, 220, 26);
  frame(ctx, 1000, 300);
  return c.toBuffer('image/png');
}

// Black text on a white bar above the picture.
async function caption({ image, text }) {
  const picture = await loadImage(image);
  const W = Math.max(400, picture.width);
  const H = Math.round(picture.height * (W / picture.width));
  const size = Math.round(W / 14);
  const probe = createCanvas(1, 1).getContext('2d');
  probe.font = `${size}px ${GAME}`;
  const lines = wrap(probe, text, W * 0.92);
  const bar = Math.round(lines.length * size * 1.25 + size * 0.8);
  const c = createCanvas(W, H + bar);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H + bar);
  ctx.drawImage(picture, 0, bar, W, H);
  ctx.font = `${size}px ${GAME}`;
  ctx.fillStyle = '#0d0f18';
  ctx.textAlign = 'center';
  lines.forEach((line, n) => ctx.fillText(line, W / 2, size * 1.25 * (n + 1)));
  return c.toBuffer('image/png');
}

module.exports = { caption, quote, banner, welcome, rank };
