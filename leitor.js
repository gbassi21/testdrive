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
  const digits = t => t.replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');

  function findNumber(text) {
    const cpfs = (text.match(/\d{3}\.\d{3}\.\d{3}-?\d{2}/g) ?? []).map(t => t.replace(/\D/g, ''));
    return text.split(/[^0-9A-Z.\-\/|]+/).filter(t => t.length === 11 && t.replace(/\D/g, '').length >= 8).map(digits)
      .find(t => validNumber(t) && !cpfs.includes(t)) ?? '';
  }

  /* Na CNH, só a validade pode estar no futuro. Data passada só vale quando dá para ver que é a mais recente de todas */
  function findExpiry(text, today) {
    const all = [...new Set([...text.matchAll(/(\d{2})\s?[\/.\-]\s?(\d{2})\s?[\/.\-]\s?(\d{4})/g)].map(m => `${m[3]}-${m[2]}-${m[1]}`))]
      .filter(t => { const d = new Date(t + 'T12:00'); return !isNaN(d) && d.getDate() === +t.slice(8) && t > '1920' && +t.slice(0, 4) <= +today.slice(0, 4) + 10; }).sort();
    const last = all.at(-1);
    return last && (last >= today || all.length >= 3) ? last : '';
  }

  const NOT_NAME = /NOME|REP[UÚ]BLICA|FEDERATIVA|BRASIL|MINIST|SECRETARIA|DEPARTAMENTO|NACIONAL|TR[AÂ]NSITO|CARTEIRA|HABILITA|DRIVER|LICEN|PERMISO|CONDUC|V[AÁ]LID|TERRIT|IDENTIDADE|EMISSOR|FILIA|REGISTRO|CATEGORIA|DATA|LOCAL|ASSINATURA|OBSERVA|NASCIMENTO|NACIONALIDADE|DETRAN|SENATRAN|DENATRAN|PORTADOR|PROIBIDO|PLASTIFICAR|DOCUMENTO|DIGITAL|QR.?CODE|INFRAESTRUTURA|TRANSPORTES|CIDADES|EMISS|PERMISS|CPF|UF\b/;
  function asName(line) {
    const words = line.replace(/[^A-ZÀ-Ý' ]+/g, ' ').trim().split(/\s+/);
    while (words.length && words[0].length < 3) words.shift();
    while (words.length && words.at(-1).length < 3) words.pop();
    const name = words.join(' ');
    return words.length >= 2 && name.length >= 8 && words.filter(w => w.length < 2 && w !== 'E').length === 0 && !NOT_NAME.test(name) ? name : '';
  }
  function findName(text) {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    /* Só aceita o nome perto do rótulo "Nome". Sem o rótulo, fica em branco: nome errado é pior que campo vazio */
    const at = lines.findIndex(l => /N[O0]ME/.test(l) && !/SOCIAL/.test(l));
    if (at < 0) return '';
    return [lines[at].replace(/^.*N[O0]ME/, ''), ...lines.slice(at + 1, at + 4)].map(asName).find(Boolean) ?? '';
  }

  const parse = (raw, today) => {
    raw = raw.normalize('NFC');
    const text = raw.toUpperCase();
    /* Os dados da CNH são todos em maiúsculas: palavra com minúscula é ruído ou rótulo */
    const caps = raw.split('\n').map(l => l.split(/\s+/).map(w => /^nome\W*$/i.test(w) ? 'NOME' : /[a-zà-ÿ]/.test(w) ? '' : w).join(' ')).join('\n');
    return { client: findName(caps), cnhNum: findNumber(text), cnhVal: findExpiry(text, today) };
  };

  /* ---------- Do arquivo para a imagem ---------- */
  const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  async function openPdf(f) {
    if (!window.pdfjsLib) await loadScript(PDF + 'pdf.min.js', PDF_SRI);
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDF + 'pdf.worker.min.js';
    return pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
  }
  async function image(f, max) {
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    if (isPdf(f)) {
      const page = await (await openPdf(f)).getPage(1), v = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: max / Math.max(v.width, v.height) });
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      return c;
    }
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

  /* Clareia o fundo colorido de segurança e mantém a letra preta; gira quando a foto está deitada */
  function clean(src, turn) {
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const k = Math.max(1, Math.min(2, 1600 / Math.max(src.width, src.height))), w = Math.round(src.width * k), h = Math.round(src.height * k);
    [c.width, c.height] = turn % 180 ? [h, w] : [w, h];
    g.translate(c.width / 2, c.height / 2); g.rotate(turn * Math.PI / 180);
    g.drawImage(src, -w / 2, -h / 2, w, h);
    const px = g.getImageData(0, 0, c.width, c.height), d = px.data;
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = Math.max(d[i], d[i + 1], d[i + 2]);
    g.putImageData(px, 0, 0);
    return c;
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

  async function read(f, today, alive = () => true) {
    const out = { client: '', cnhNum: '', cnhVal: '' };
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
      for (const mode of ['11', '3', '6']) {
        if (!alive()) return out;
        await worker.setParameters({ tessedit_pageseg_mode: mode });
        add((await worker.recognize(img, { rotateAuto: true })).data.text);
        if (full()) return out;
        if (!out.cnhNum && !out.cnhVal) break; // nada reconhecido: tenta com a imagem girada
      }
      if (out.cnhNum || out.cnhVal) return out;
      out.client = '';
    }
    return out;
  }
  return { read, parse, image, warm, stop, isPdf, validNumber };
})();
