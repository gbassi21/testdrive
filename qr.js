/* Gerador de QR Code (modo byte, correção M, versões 1 a 10). Funciona sem internet. */
const QR = (() => {
  const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

  const rawModules = v => {
    let r = (16 * v + 128) * v + 64;
    if (v >= 2) {
      const a = Math.floor(v / 7) + 2;
      r -= (25 * a - 10) * a - 55;
      if (v >= 7) r -= 36;
    }
    return r;
  };
  const dataLen = v => Math.floor(rawModules(v) / 8) - ECC[v] * BLOCKS[v];

  const mul = (x, y) => {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  };
  const divisor = n => {
    const r = Array(n - 1).fill(0).concat(1);
    let root = 1;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        r[j] = mul(r[j], root);
        if (j + 1 < n) r[j] ^= r[j + 1];
      }
      root = mul(root, 2);
    }
    return r;
  };
  const remainder = (data, div) => {
    const r = div.map(() => 0);
    for (const b of data) {
      const f = b ^ r.shift();
      r.push(0);
      div.forEach((c, i) => { r[i] ^= mul(c, f); });
    }
    return r;
  };

  function codewords(bytes, v) {
    const bits = [];
    const put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    const cap = dataLen(v) * 8;
    put(4, 4);
    put(bytes.length, v < 10 ? 8 : 16);
    bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (let p = 0xec; bits.length < cap; p ^= 0xec ^ 0x11) put(p, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));

    const n = BLOCKS[v], e = ECC[v], raw = Math.floor(rawModules(v) / 8);
    const short = n - raw % n, len = Math.floor(raw / n), div = divisor(e), blocks = [];
    for (let i = 0, k = 0; i < n; i++) {
      const d = data.slice(k, k + len - e + (i < short ? 0 : 1));
      k += d.length;
      const ec = remainder(d, div);
      if (i < short) d.push(0);
      blocks.push(d.concat(ec));
    }
    const out = [];
    for (let i = 0; i < blocks[0].length; i++)
      blocks.forEach((b, j) => { if (i !== len - e || j >= short) out.push(b[i]); });
    return out;
  }

  function build(text) {
    const bytes = [...new TextEncoder().encode(text)];
    let v = 1;
    while (v <= 10 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > dataLen(v) * 8) v++;
    if (v > 10) throw new Error('Texto longo demais para o QR Code');

    const size = v * 4 + 17;
    const m = Array.from({ length: size }, () => Array(size).fill(false));
    const fixed = m.map(r => r.slice());
    const set = (x, y, on) => { m[y][x] = !!on; fixed[y][x] = true; };

    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
    const al = [];
    if (v > 1) {
      const n = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
      al.push(6);
      for (let p = size - 7; al.length < n; p -= step) al.splice(1, 0, p);
    }
    const last = al.length - 1;
    al.forEach((cx, i) => al.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
        set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));

    const format = mask => {
      let rem = mask;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const bits = ((mask << 10) | rem) ^ 0x5412, b = i => (bits >>> i) & 1;
      for (let i = 0; i <= 5; i++) set(8, i, b(i));
      set(8, 7, b(6)); set(8, 8, b(7)); set(7, 8, b(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, b(i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, b(i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, b(i));
      set(8, size - 8, true);
    };
    format(0);
    if (v >= 7) {
      let rem = v;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const bits = (v << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const a = size - 11 + i % 3, b = Math.floor(i / 3), on = (bits >>> i) & 1;
        set(a, b, on); set(b, a, on);
      }
    }

    const cw = codewords(bytes, v);
    let k = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fixed[y][x] && k < cw.length * 8) { m[y][x] = !!((cw[k >>> 3] >>> (7 - (k & 7))) & 1); k++; }
      }
    }

    const MASKS = [
      (x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => x * y % 2 + x * y % 3,
      (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2
    ];
    const apply = i => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
        if (!fixed[y][x] && MASKS[i](x, y) === 0) m[y][x] = !m[y][x];
    };
    const penalty = () => {
      let p = 0, dark = 0;
      for (let a = 0; a < size; a++) for (const get of [i => m[a][i], i => m[i][a]])
        for (let i = 1, run = 1; i <= size; i++) {
          if (i < size && get(i) === get(i - 1)) run++;
          else { if (run >= 5) p += run - 2; run = 1; }
        }
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (m[y][x]) dark++;
        if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3;
      }
      return p + Math.floor(Math.abs(dark / (size * size) - .5) * 20) * 10;
    };
    let best = 0, low = Infinity;
    for (let i = 0; i < 8; i++) {
      apply(i); format(i);
      const p = penalty();
      if (p < low) { low = p; best = i; }
      apply(i);
    }
    apply(best); format(best);
    return m;
  }

  const svg = text => {
    const m = build(text), n = m.length + 8;
    let d = '';
    m.forEach((r, y) => r.forEach((on, x) => { if (on) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
    return `<svg viewBox="0 0 ${n} ${n}" role="img" aria-label="QR Code" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  };

  const canvas = (text, lines = []) => {
    const m = build(text), n = m.length + 8, s = Math.floor(960 / n), w = n * s;
    const c = document.createElement('canvas');
    c.width = w; c.height = w + lines.length * 70 + (lines.length ? 30 : 0);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#000';
    m.forEach((r, y) => r.forEach((on, x) => { if (on) g.fillRect((x + 4) * s, (y + 4) * s, s, s); }));
    g.textAlign = 'center';
    lines.forEach((t, i) => {
      g.font = `${i ? 500 : 700} 50px system-ui, sans-serif`;
      g.fillText(t, w / 2, w + 40 + i * 70, w - 60);
    });
    return c;
  };

  return { build, svg, canvas };
})();
