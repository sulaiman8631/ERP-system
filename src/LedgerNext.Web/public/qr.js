// A small QR code writer: bytes, error level M, versions 1 to 20. Everything is made on this computer.
const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26]; // check bytes per block
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
/** All bytes a version holds, data and check. */
const total = (v) => { let n = (16 * v + 128) * v + 64; if (v > 1) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v > 6) n -= 36; } return n >> 3; };
const room = (v) => total(v) - EC[v] * BLOCKS[v];
function checks(data, n) {
  let g = [1]; for (let i = 0; i < n; i++) { const next = [...g, 0]; for (let k = 0; k < g.length; k++) next[k + 1] ^= times(g[k], EXP[i]); g = next; }
  const r = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) for (let k = 0; k < g.length; k++) r[i + k] ^= times(g[k], f); }
  return r.slice(data.length);
}
const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];

/** Rows of true (dark) and false. */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)]; let v = 1; while (v <= 20 && room(v) < bytes.length + (v < 10 ? 2 : 3)) v++;
  if (v > 20) throw Error("النص أطول من أن يوضع في رمز QR");
  const bits = [], put = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8)); put(0, Math.min(4, room(v) * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < room(v); pad ^= 0xec ^ 0x11) data.push(pad);
  const all = total(v), n = BLOCKS[v], long = all % n, size0 = Math.floor(all / n), blocks = [];
  for (let i = 0, at = 0; i < n; i++) { const d = data.slice(at, (at += size0 - EC[v] + (i < n - long ? 0 : 1))); blocks.push([d, checks(d, EC[v])]); }
  const out = []; for (let i = 0; i <= size0; i++) for (const [d] of blocks) if (i < d.length) out.push(d[i]); for (let i = 0; i < EC[v]; i++) for (const [, c] of blocks) out.push(c[i]);

  const size = 17 + 4 * v, m = Array.from({ length: size }, () => Array(size).fill(false)), fixed = Array.from({ length: size }, () => Array(size).fill(false));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = !!on; fixed[y][x] = true; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  if (v > 1) {
    const a = Math.floor(v / 7) + 2, step = Math.floor((v * 8 + a * 3 + 5) / (a * 4 - 4)) * 2, at = [6]; for (let p = size - 7; at.length < a; p -= step) at.splice(1, 0, p);
    at.forEach((cy, i) => at.forEach((cx, k) => { if ((i === 0 && k === 0) || (i === 0 && k === a - 1) || (i === a - 1 && k === 0)) return; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1); }));
  }
  const format = (mask) => {
    let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537); const f = ((mask << 10) | r) ^ 0x5412, b = (i) => (f >> i) & 1; // level M is 00
    for (let i = 0; i <= 5; i++) set(8, i, b(i)); set(8, 7, b(6)); set(8, 8, b(7)); set(7, 8, b(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, b(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, b(i)); for (let i = 8; i < 15; i++) set(8, size - 15 + i, b(i)); set(8, size - 8, 1);
  };
  format(0);
  if (v > 6) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1f25); const f = (v << 12) | r; for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, (f >> i) & 1); set(b, a, (f >> i) & 1); } }
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < size; k++) for (let j = 0; j < 2; j++) { const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - k : k; if (!fixed[y][x] && i < out.length * 8) { m[y][x] = !!((out[i >> 3] >> (7 - (i & 7))) & 1); i++; } }
  }
  const flip = (mask) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x]; };
  const cost = () => {
    let p = 0, dark = 0; const look = "10111010000", back = "00001011101";
    for (const get of [(a, b) => m[a][b], (a, b) => m[b][a]]) for (let a = 0; a < size; a++) {
      let s = ""; for (let b = 0; b < size; b++) s += get(a, b) ? "1" : "0";
      for (const g of s.match(/0+|1+/g)) if (g.length >= 5) p += g.length - 2;
      for (let b = 0; b + 11 <= size; b++) { const c = s.slice(b, b + 11); if (c === look || c === back) p += 40; }
    }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { if (m[y][x]) dark++; if (x + 1 < size && y + 1 < size && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3; }
    return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
  };
  let best = 0, least = Infinity; for (let k = 0; k < 8; k++) { flip(k); format(k); const c = cost(); if (c < least) { least = c; best = k; } flip(k); }
  flip(best); format(best);
  return m;
}
/** The code as a drawing with its white margin. */
export function qrPicture(text, name = "رمز QR") {
  const m = qrMatrix(text), n = m.length + 8, NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path"), back = document.createElementNS(NS, "rect");
  s.setAttribute("viewBox", `0 0 ${n} ${n}`); s.setAttribute("role", "img"); s.setAttribute("aria-label", name); s.setAttribute("shape-rendering", "crispEdges"); back.setAttribute("width", n); back.setAttribute("height", n); back.setAttribute("fill", "#fff");
  p.setAttribute("d", m.flatMap((r, y) => r.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("")); p.setAttribute("fill", "#000"); s.append(back, p); return s;
}
