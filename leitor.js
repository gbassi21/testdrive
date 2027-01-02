'use strict';

/* Lê nome, número e validade da CNH no próprio aparelho: a imagem não é enviada a nenhum serviço.
   Na dúvida deixa o campo vazio, para o vendedor preencher. */
const Leitor = (() => {
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const OCR = CDN + 'tesseract.js@5.1.1/dist/', OCR_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';
  const PDF = CDN + 'pdfjs-dist@3.11.174/build/', PDF_SRI = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e';

  /* ---------- Do texto para os campos ---------- */
  /* Os 2 últimos dígitos do registro conferem os 9 primeiros: um número lido errado quase nunca passa */
  function validNumber(n) {
    if (!/^\d{11}$/.test(n) || /^(\d)\1+$/.test(n)) return false;
    const d = [...n].map(Number);
    let a = 0, b = 0, off = 0;
    for (let i = 0; i < 9; i++) { a += d[i] * (9 - i); b += d[i] * (i + 1); }
    a %= 11; if (a > 9) { a = 0; off = 2; }
    b = b % 11 - off; if (b < 0) b += 11; if (b > 9) b = 0;
    return a === d[9] && b === d[10];
  }
  /* CPF ou CNPJ, só com números: confere os dois dígitos finais */
  function validDoc(v) {
    if (!/^(\d{11}|\d{14})$/.test(v) || /^(\d)\1+$/.test(v)) return false;
    for (let n = v.length - 2; n < v.length; n++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += v[i] * (v.length === 11 ? n - i + 1 : (n - i - 1) % 8 + 2);
      if (s * 10 % 11 % 10 !== +v[n]) return false;
    }
    return true;
  }
  const findCpf = text => (text.match(/\d{3}\.\d{3}\.\d{3}-?\d{2}/g) ?? []).map(t => t.replace(/\D/g, '')).find(validDoc) ?? '';
  const digits = t => t.replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');

  function findNumber(text) {
    const cpfs = (text.match(/\d{3}\.\d{3}\.\d{3}-?\d{2}/g) ?? []).map(t => t.replace(/\D/g, ''));
    return text.split(/[^0-9A-Z.\-\/|]+/).filter(t => t.length === 11 && t.replace(/\D/g, '').length >= 8).map(digits)
      .find(t => validNumber(t) && !cpfs.includes(t)) ?? '';
  }

  /* Na CNH, só a validade pode estar no futuro. Data passada só vale quando dá para ver que é a mais recente de todas */
  const dates = (text, today) => [...new Set([...text.matchAll(/(\d{2})\s?[\/.\-]\s?(\d{2})\s?[\/.\-]\s?(\d{4})/g)].map(m => `${m[3]}-${m[2]}-${m[1]}`))]
    .filter(t => { const d = new Date(t + 'T12:00'); return !isNaN(d) && d.getDate() === +t.slice(8) && t > '1920' && +t.slice(0, 4) <= +today.slice(0, 4) + 10; }).sort();
  function findExpiry(text, today) {
    const all = dates(text, today), last = all.at(-1);
    return last && (last >= today || all.length >= 3) ? last : '';
  }

  const NOT_NAME = /NOME|REP[UÚ]BLICA|FEDERATIVA|BRASIL|MINIST|SECRETARIA|DEPARTAMENTO|NACIONAL|TR[AÂ]NSITO|CARTEIRA|HABILITA|DRIVER|DRIVING|LICEN|PERMIS|CONDUC|CONDUIR|DISTRITO|V[AÁ]LID|TERRIT|IDENTIDADE|EMISSOR|FILIA|REGISTRO|CATEGORIA|DATA|LOCAL|ASSINATURA|OBSERVA|NASCIMENTO|NACIONALIDADE|DETRAN|SENATRAN|DENATRAN|PORTADOR|PROIBIDO|PLASTIFICAR|DOCUMENTO|DIGITAL|QR.?CODE|INFRAESTRUTURA|TRANSPORTES|CIDADES|EMISS|PERMISS|CPF|UF\b/;
  function asName(line) {
    const words = line.replace(/[^A-ZÀ-Ý' ]+/g, ' ').trim().split(/\s+/);
    while (words.length && words[0].length < 3) words.shift();
    while (words.length && words.at(-1).length < 3) words.pop();
    const name = words.join(' ');
    return words.length >= 2 && name.length >= 8 && words.filter(w => w.length < 2 && w !== 'E').length === 0 && !NOT_NAME.test(name) ? name : '';
  }
  function findName(text) {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const at = lines.findIndex(l => /N[O0]ME/.test(l) && !/SOCIAL/.test(l));
    if (at >= 0) {
      const n = [lines[at].replace(/^.*N[O0]ME/, ''), ...lines.slice(at + 1, at + 4)].map(asName).find(Boolean);
      if (n) return n;
    }
    /* Rótulo ilegível: o nome é a primeira linha entre o título da carteira e o nascimento ou a filiação.
       Sem esses dois limites fica em branco: nome errado é pior que campo vazio */
    const top = lines.findIndex(l => /CARTEIRA NACIONAL|DE HABILITA|DRIVING LIC|DRIVER LIC|PERMIS DE/.test(l));
    const end = lines.findIndex((l, i) => i > top && /NASCIMENTO|LOCAL E UF|IDENTIDADE|FILIA/.test(l));
    return top >= 0 && end > top && end - top <= 7 ? lines.slice(top + 1, end).map(asName).find(Boolean) ?? '' : '';
  }

  const parse = (raw, today) => {
    raw = raw.normalize('NFC');
    const text = raw.toUpperCase();
    /* Os dados da CNH são todos em maiúsculas: palavra com minúscula é ruído ou rótulo */
    const caps = raw.split('\n').map(l => l.split(/\s+/).map(w => /^nome\W*$/i.test(w) ? 'NOME' : /[a-zà-ÿ]/.test(w) ? '' : w).join(' ')).join('\n');
    return { client: findName(caps), cnhNum: findNumber(text), cnhVal: findExpiry(text, today), doc: findCpf(text) };
  };

  /* ---------- Do arquivo para a imagem ---------- */
  const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  async function openPdf(f) {
    if (!window.pdfjsLib) await loadScript(PDF + 'pdf.min.js', PDF_SRI);
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDF + 'pdf.worker.min.js';
    return pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
  }
  async function draw(pdf, n, max) {
    const c = document.createElement('canvas'), page = await pdf.getPage(n), v = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: max / Math.max(v.width, v.height) });
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d', { willReadFrequently: true }), viewport: vp }).promise;
    return c;
  }
  /* Todas as páginas, até o limite. Foto é uma página só */
  async function pages(f, max, limit = 6) {
    if (!isPdf(f)) return [await image(f, max)];
    const pdf = await openPdf(f), l = [];
    for (let n = 1; n <= Math.min(pdf.numPages, limit); n++) l.push(await draw(pdf, n, max));
    return l;
  }
  async function image(f, max) {
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    if (isPdf(f)) return draw(await openPdf(f), 1, max);
    const img = new Image(), url = URL.createObjectURL(f);
    try {
      img.src = url;
      await img.decode().catch(() => { throw new Error('Não foi possível abrir esta imagem. Use uma foto JPG ou PNG, ou um PDF.'); });
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }

  /* Clareia o fundo colorido de segurança e mantém a letra preta e a vermelha; gira quando a foto está deitada.
     Com onlyRed devolve os recortes escritos em vermelho: na CNH, a validade, o nº de registro e a categoria */
  function clean(src, turn, onlyRed, angle = 0) {
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const k = Math.max(1, Math.min(2.5, (onlyRed ? 2600 : 1800) / Math.max(src.width, src.height))), w = Math.round(src.width * k), h = Math.round(src.height * k);
    [c.width, c.height] = turn % 180 ? [h, w] : [w, h];
    g.translate(c.width / 2, c.height / 2); g.rotate(turn * Math.PI / 180 + angle);
    g.drawImage(src, -w / 2, -h / 2, w, h);
    g.setTransform(1, 0, 0, 1, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height), d = px.data;
    /* Quanto o vermelho sobra, descontado o tom geral da foto (luz amarelada deixa tudo avermelhado) */
    const extra = i => d[i] - Math.max(d[i + 1], d[i + 2]), some = [];
    for (let i = 0; i < d.length; i += 400) some.push(extra(i));
    const floor = Math.min(90, Math.max(25, some.sort((a, b) => a - b)[some.length >> 1] + 30));
    /* Marca os quadradinhos com tinta vermelha e guarda também os vizinhos, para não cortar a letra */
    const s = Math.max(4, Math.round(Math.max(c.width, c.height) / 300)), cols = Math.ceil(c.width / s) + 2, near = new Uint8Array(cols * (Math.ceil(c.height / s) + 2));
    const cell = p => (Math.floor(p / c.width / s) + 1) * cols + Math.floor(p % c.width / s) + 1;
    if (onlyRed) for (let i = 0; i < d.length; i += 4) if (extra(i) > floor) {
      const q = cell(i / 4);
      for (const dy of [-cols, 0, cols]) for (const dx of [-1, 0, 1]) near[q + dy + dx] = 1;
    }
    /* Sem o canal vermelho, o fundo verde e azul fica claro e as tintas preta e vermelha ficam escuras */
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = Math.max(d[i + 1], d[i + 2]);
    g.putImageData(px, 0, 0);
    return onlyRed ? strips(c, near, cols, s) : c;
  }

  /* Junta os quadradinhos vizinhos em faixas, descarta o que não tem formato de linha de texto e amplia cada uma */
  function strips(c, near, cols, s) {
    const out = [];
    for (let i = 0; i < near.length; i++) if (near[i]) {
      let x0 = cols, x1 = 0, y0 = 1e9, y1 = 0;
      const todo = [i]; near[i] = 0;
      while (todo.length) {
        const q = todo.pop(), x = q % cols, y = Math.floor(q / cols);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const n of [q - 1, q + 1, q - cols, q + cols]) if (near[n]) { near[n] = 0; todo.push(n); }
      }
      const w = (x1 - x0 + 1) * s, h = (y1 - y0 + 1) * s;
      if (w > h * 2.2 && w < c.width * .5 && h > s * 2 && h < c.height * .1) out.push([(x0 - 1) * s, (y0 - 1) * s, w, h]);
    }
    return out.sort((a, b) => b[2] - a[2]).slice(0, 8).map(([x, y, w, h]) => {
      const t = document.createElement('canvas'), g = t.getContext('2d', { willReadFrequently: true }), k = 90 / h, m = 14;
      t.width = Math.round(w * k) + 2 * m; t.height = 90 + 2 * m;
      g.fillStyle = '#fff'; g.fillRect(0, 0, t.width, t.height);
      g.imageSmoothingQuality = 'high'; g.drawImage(c, x, y, w, h, m, m, t.width - 2 * m, 90);
      const px = g.getImageData(m, m, t.width - 2 * m, 90), d = px.data, all = [];
      for (let i = 0; i < d.length; i += 4) all.push(d[i]);
      all.sort((a, b) => a - b);
      const lo = all[Math.floor(all.length * .02)], hi = Math.max(lo + 1, all[Math.floor(all.length * .6)]);
      for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = (d[i] - lo) / (hi - lo) * 255;
      g.putImageData(px, m, m);
      return t;
    });
  }

  /* ---------- Leitura ---------- */
  let ready = null;
  const late = () => new Promise((_, no) => setTimeout(no, 40e3, new Error('O leitor demorou para carregar'))); // internet fraca: não deixa a pessoa esperando
  const warm = () => ready ??= Promise.race([late(), load()]).catch(e => { ready = null; throw e; });
  const load = async () => {
    if (!window.Tesseract) await loadScript(OCR + 'tesseract.min.js', OCR_SRI);
    return Tesseract.createWorker('por', 1, { workerPath: OCR + 'worker.min.js', corePath: CDN + 'tesseract.js-core@5.1.1', langPath: CDN + '@tesseract.js-data/por@1.0.0/4.0.0_best_int' });
  };
  const stop = () => { const r = ready; ready = null; r?.then(w => w.terminate()).catch(() => {}); };

  async function readRed(worker, list) {
    let text = '';
    await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789/' });
    for (const t of list) text += (await worker.recognize(t, { rotateRadians: 0 })).data.text.trim() + '\n';
    await worker.setParameters({ tessedit_char_whitelist: '' });
    return text;
  }

  async function read(f, today, alive = () => true) {
    const out = { client: '', cnhNum: '', cnhVal: '', doc: '' };
    const add = text => { const p = parse(text, today); for (const k in out) out[k] ||= p[k]; };
    const full = () => out.client && out.cnhNum && out.cnhVal;
    /* PDF que já traz texto dispensa a leitura da imagem */
    if (isPdf(f)) {
      const t = await (await (await openPdf(f)).getPage(1)).getTextContent();
      add(t.items.map(i => i.str + (i.hasEOL ? '\n' : ' ')).join(''));
      if (full()) return out;
    }
    const src = await image(f, 2400), worker = await warm();
    for (const turn of [0, 90, 270, 180]) {
      const img = clean(src, turn);
      let angle = 0;
      for (const [mode, tilt] of [['11'], ['11', true], ['3'], ['6']]) {
        if (!alive()) return out;
        await worker.setParameters({ tessedit_pageseg_mode: mode });
        let seen;
        if (tilt) {
          /* Endireita a foto. Os desenhos do fundo às vezes enganam a medida: inclinação acima de 12 graus é descartada */
          seen = (await worker.recognize(img, { rotateAuto: true })).data;
          angle = seen.rotateRadians || 0;
          if (!angle || Math.abs(angle) > .21) { angle = 0; if (out.cnhNum || out.cnhVal) continue; else break; }
        } else seen = (await worker.recognize(img, { rotateRadians: angle })).data;
        add(seen.text);
        if (mode === '11' && alive()) {
          /* O que está em vermelho vale mais: ali a única data é a validade */
          const red = await readRed(worker, clean(src, turn, true, angle));
          out.cnhNum = findNumber(red) || out.cnhNum;
          out.cnhVal = dates(red, today).at(-1) || out.cnhVal;
        }
        if (full()) return out;
        /* Nada reconhecido: se a foto está em pé, tenta endireitar; depois tenta com a imagem girada */
        if (!out.cnhNum && !out.cnhVal && (turn || tilt)) break;
      }
      if (out.cnhNum || out.cnhVal) return out;
      out.client = '';
    }
    return out;
  }
  return { read, parse, image, pages, warm, stop, isPdf, validNumber, validDoc };
})();
