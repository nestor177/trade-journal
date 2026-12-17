// Halve a Radiance .hdr (RGBE) environment map: decode, 2x2 box filter in linear float, re-encode
// with run-length scanlines. No dependencies. Usage: node tools/hdr-downscale.mjs in.hdr out.hdr [times]
import fs from 'node:fs';

function read(buf) {
  let i = 0, line = '';
  const lines = [];
  for (;;) { const c = buf[i++]; if (c === 0x0a) { if (!line) break; lines.push(line); line = ''; } else line += String.fromCharCode(c); }
  let res = ''; while (buf[i] !== 0x0a) res += String.fromCharCode(buf[i++]); i++;
  const m = /-Y (\d+) \+X (\d+)/.exec(res); if (!m) throw new Error('unsupported orientation: ' + res);
  const h = +m[1], w = +m[2], px = new Float32Array(w * h * 3), sl = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    if (buf[i] !== 2 || buf[i + 1] !== 2 || ((buf[i + 2] << 8) | buf[i + 3]) !== w) throw new Error('flat scanlines not supported');
    i += 4;
    for (let ch = 0; ch < 4; ch++) for (let x = 0; x < w;) {
      let n = buf[i++];
      if (n > 128) { n -= 128; const v = buf[i++]; while (n--) sl[(x++) * 4 + ch] = v; }
      else while (n--) sl[(x++) * 4 + ch] = buf[i++];
    }
    for (let x = 0; x < w; x++) { const e = sl[x * 4 + 3], f = e ? Math.pow(2, e - 136) : 0, o = (y * w + x) * 3; px[o] = (sl[x * 4] + .5) * f; px[o + 1] = (sl[x * 4 + 1] + .5) * f; px[o + 2] = (sl[x * 4 + 2] + .5) * f; if (!e) px[o] = px[o + 1] = px[o + 2] = 0; }
  }
  return {w, h, px, header: lines.filter(l => !l.startsWith('#'))};
}

function half({w, h, px, header}) {
  const W = w >> 1, H = h >> 1, out = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    const a = (k, l) => px[((2 * y + k) * w + 2 * x + l) * 3 + c];
    out[(y * W + x) * 3 + c] = (a(0, 0) + a(0, 1) + a(1, 0) + a(1, 1)) / 4;
  }
  return {w: W, h: H, px: out, header};
}

function rle(ch) {
  const out = []; let i = 0;
  while (i < ch.length) {
    let run = 1; while (i + run < ch.length && run < 127 && ch[i + run] === ch[i]) run++;
    if (run >= 3) { out.push(128 + run, ch[i]); i += run; continue; }
    const s = i; let n = 0;
    while (i < ch.length && n < 128) { if (i + 2 < ch.length && ch[i] === ch[i + 1] && ch[i] === ch[i + 2]) break; i++; n++; }
    out.push(n); for (let k = s; k < s + n; k++) out.push(ch[k]);
  }
  return out;
}

function write({w, h, px, header}) {
  const head = Buffer.from(['#?RADIANCE', ...header.filter(l => !l.startsWith('#?')), '', `-Y ${h} +X ${w}`, ''].join('\n'), 'latin1');
  const body = [];
  for (let y = 0; y < h; y++) {
    const chs = [0, 1, 2, 3].map(() => new Uint8Array(w));
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3, r = px[o], g = px[o + 1], b = px[o + 2], v = Math.max(r, g, b);
      if (v < 1e-32) continue;
      const e = Math.ceil(Math.log2(v) + 1e-9), s = 256 / Math.pow(2, e);
      chs[0][x] = Math.min(255, r * s); chs[1][x] = Math.min(255, g * s); chs[2][x] = Math.min(255, b * s); chs[3][x] = e + 128;
    }
    body.push(2, 2, w >> 8, w & 255); for (const c of chs) body.push(...rle(c));
  }
  return Buffer.concat([head, Buffer.from(body)]);
}

const [src, dst, times = 1] = process.argv.slice(2);
let img = read(fs.readFileSync(src));
for (let k = 0; k < +times; k++) img = half(img);
fs.writeFileSync(dst, write(img));
console.log(`${src} -> ${dst}: ${img.w}x${img.h}, ${fs.statSync(dst).size} bytes`);
