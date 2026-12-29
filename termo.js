'use strict';

/* Formulário de test drive em PDF, com as medidas do documento Word da concessionária.
   Tudo em pontos, em folha A4; as alturas são contadas a partir do topo da folha. */
const Termo = (() => {
  const W = 595.28, H = 841.89, LEFT = 54, RIGHT = 541.28, WIDTH = RIGHT - LEFT;
  const SIZE = 11, STEP = 14.55;
  const LOGO = { x: 204, top: 36, width: 180.87, height: 78.75 };
  const BOX = { x: LEFT, y: H - 756.4, width: 351.15, height: 236.8 };

  /* Linhas quebradas como no papel. *negrito* e _sublinhado_ */
  const P1 = [
    "'Declaro estar em plenas condições físicas e psicológicas para dirigir o veículo de propriedade da",
    'Distribuidora: declaro ainda, responsabilizar-me civil e criminalmente, de acordo com as estipulações',
    'da legislação vigente, por todos e quaisquer fatos oriundos de minha conduta na direção do veículo',
    'que me foi confiado pela referida _empresa_, inclusive perante terceiros, obrigando-me a responder',
    'pessoalmente por danos materiais e morais que eventualmente vier a causar ou sofrer, isentando-a',
    "de toda e qualquer responsabilidade nesse sentido'."
  ];
  const P2 = [
    'A (*KURUMÁ/OSAKA*) mantém, na “Política de Privacidade” de seu site institucional informações',
    'atualizadas sobre as diretrizes que observa para o Tratamento dos Dados Pessoais, incluindo breve',
    'explicação sobre os direitos garantidos aos Titulares dos dados pessoais e informações sobre os',
    'canais de contato que disponibiliza para exercício dos referidos; assim, a qualquer momento, os',
    'Titulares poderá(ão) obter confirmação sobre o Tratamento de seus Dados Pessoais, revogar',
    'consentimento, solicitar correção, anonimização, bloqueio, portabilidade, dentre outros.'
  ];

  const fit = (w, h, maxW, maxH) => { const k = Math.min(maxW / w, maxH / h); return { width: w * k, height: h * k }; };

  /* d: { seller, client, cnhNum, cnhVal 'aaaa-mm-dd', model, color, plate, start, until }
     logo: bytes do PNG; file: { type, bytes } ou null */
  async function build(L, d, logo, file) {
    const pdf = await L.PDFDocument.create();
    pdf.setTitle('Formulário de test drive');
    pdf.setLanguage('pt-BR');
    const font = await pdf.embedFont(L.StandardFonts.Helvetica), bold = await pdf.embedFont(L.StandardFonts.HelveticaBold);
    const serif = await pdf.embedFont(L.StandardFonts.TimesRoman);
    const page = pdf.addPage([W, H]);
    const INK = L.rgb(.25, .25, .25), TITLE = L.rgb(.35, .35, .35), BLACK = L.rgb(0, 0, 0);

    const chars = new Set(font.getCharacterSet());
    const clean = t => [...String(t ?? '').normalize('NFC')].map(c => chars.has(c.codePointAt(0)) ? c : c.normalize('NFD')[0]).filter(c => chars.has(c.codePointAt(0))).join('');
    /* Letra por letra: a medida do texto inteiro desconta um ajuste entre letras que o desenho não aplica */
    const wide = (t, size = SIZE, f = font) => [...t].reduce((n, c) => n + f.widthOfTextAtSize(c, size), 0);
    const text = (t, x, top, size = SIZE, f = font, color = INK) => page.drawText(t, { x, y: H - top, size, font: f, color });

    /* Escreve sobre a linha; diminui a letra se o texto for comprido */
    function value(t, x0, x1, top, center) {
      t = clean(t);
      if (!t) return;
      const room = x1 - x0 - (center ? 0 : 6);
      let size = SIZE;
      while (size > 6 && wide(t, size) > room) size -= .25;
      if (wide(t, size) > room) {
        while (t && wide(t + '…', size) > room) t = t.slice(0, -1);
        t += '…';
      }
      text(t, center ? (x0 + x1 - wide(t, size)) / 2 : x0 + 4, top, size, font, BLACK);
    }
    /* Monta a linha como no Word: texto fixo ou [valor, quantos "_", centralizado]. Devolve onde parou */
    function row(items, x, top, size = SIZE, f = font) {
      for (const it of items) {
        if (typeof it === 'string') { text(it, x, top, size, f); x += wide(it, size, f); continue; }
        const [v, n, center] = it, end = x + n * wide('_', size);
        page.drawLine({ start: { x, y: H - top - 2.2 }, end: { x: end, y: H - top - 2.2 }, thickness: .6, color: INK });
        value(v, x, end, top, center);
        x = end;
      }
      return x;
    }

    page.drawImage(await pdf.embedPng(logo), { x: LOGO.x, y: H - LOGO.top - LOGO.height, width: LOGO.width, height: LOGO.height });
    row([[d.seller, 11]], row(['Vendedor: '], 424.9, 114.75, 10, serif), 114.75);
    const title = 'FORMULÁRIO TEST-DRIVE';
    text(title, (W - wide(title, 13)) / 2, 129.6, 13, font, TITLE);

    const [ano, mes, dia] = (d.cnhVal || '--').split('-');
    row(['Nome: ', [d.client, 66]], LEFT, 157.4);
    row(['Nº da Habilitação: ', [d.cnhNum, 33]], LEFT, 180);
    row(['Validade: ', [dia, 4, true], '/', [mes, 4, true], '/', [ano, 4, true]], LEFT + 315, 180);
    row(['Veículo a ser testado: ', [d.model, 18]], LEFT, 202.7);
    row(['Cor: ', [d.color, 9]], LEFT + 235, 202.7);
    row(['Placa: ', [d.plate, 10]], LEFT + 345, 202.7);

    text('TERMO DE RESPONSABILIDADE', LEFT, 231.2, 12);

    /* Parágrafo justificado, palavra por palavra */
    function paragraph(lines, top) {
      lines.forEach((line, i) => {
        let isBold = false, under = false;
        const words = line.split(' ').map(w => w.split(/([*_])/).reduce((runs, s) => {
          if (s === '*') isBold = !isBold; else if (s === '_') under = !under;
          else if (s) runs.push({ s, f: isBold ? bold : font, under });
          return runs;
        }, []));
        const width = w => w.reduce((t, r) => t + wide(r.s, SIZE, r.f), 0);
        const space = i === lines.length - 1 ? wide(' ')
          : (WIDTH - words.reduce((t, w) => t + width(w), 0)) / (words.length - 1);
        let x = LEFT;
        const at = top + i * STEP;
        for (const w of words) {
          for (const r of w) {
            const rw = wide(r.s, SIZE, r.f);
            text(r.s, x, at, SIZE, r.f);
            if (r.under) page.drawLine({ start: { x, y: H - at - 1.6 }, end: { x: x + rw, y: H - at - 1.6 }, thickness: .6, color: INK });
            x += rw;
          }
          x += space;
        }
      });
    }
    paragraph(P1, 253.5);
    paragraph(P2, 348.3);

    text('Declaro ter lido e estar ciente da declaração contida nesse termo.', LEFT, 446.2);
    const moment = t => {
      const v = new Date(t), two = n => t ? String(n).padStart(2, '0') : '';
      return [[two(v.getDate()), 3, true], '/', [two(v.getMonth() + 1), 3, true], '/', [two(v.getFullYear() % 100), 3, true], '   ',
        [two(v.getHours()), 5, true], ':', [two(v.getMinutes()), 5, true]];
    };
    row(['Percurso de:  ', ...moment(d.start), ' '.repeat(13) + 'até:  ', ...moment(d.until)], LEFT, 467.3, 12);

    /* Assinatura, ao lado do quadro */
    page.drawLine({ start: { x: 412.2, y: H - 714.5 }, end: { x: RIGHT, y: H - 714.5 }, thickness: 1.5, color: BLACK });
    text('Assinatura', 452, 726.2, SIZE, bold);
    if (d.sign) {
      const img = await pdf.embedPng(d.sign.bytes), s = fit(img.width, img.height, RIGHT - 412.2 - 4, 80);
      page.drawImage(img, { ...s, x: (412.2 + RIGHT - s.width) / 2, y: H - 714.5 + 1 });
      const at = 'Assinado na tela em ' + new Date(d.sign.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).replace(',', '');
      text(at, (412.2 + RIGHT - wide(at, 7)) / 2, 737, 7);
    }

    /* Quadro da CNH */
    page.drawRectangle({ ...BOX, borderWidth: .75, borderColor: L.rgb(.5, .5, .5), borderDashArray: [3, 3] });
    if (!file) {
      text('CNH', BOX.x + (BOX.width - wide('CNH', 16)) / 2, H - BOX.y - BOX.height / 2 + 5, 16);
      return pdf.save();
    }
    const center = s => ({ ...s, x: BOX.x + (BOX.width - s.width) / 2, y: BOX.y + (BOX.height - s.height) / 2 });
    if (file.type === 'application/pdf') {
      const src = await L.PDFDocument.load(file.bytes);
      const [first] = await pdf.embedPdf(src, [0]);
      page.drawPage(first, center(fit(first.width, first.height, BOX.width - 8, BOX.height - 8)));
      for (const p of await pdf.copyPages(src, src.getPageIndices())) pdf.addPage(p);
    } else {
      const img = await pdf.embedJpg(file.bytes);
      page.drawImage(img, center(fit(img.width, img.height, BOX.width - 8, BOX.height - 8)));
      /* Cópia grande em folha própria, como a cópia grampeada */
      const s = fit(img.width, img.height, W - 72, H - 72);
      pdf.addPage([W, H]).drawImage(img, { ...s, x: (W - s.width) / 2, y: H - 36 - s.height });
    }
    return pdf.save();
  }
  /* O mesmo texto do papel, para o cliente ler na tela antes de assinar */
  const CIENTE = 'Declaro ter lido e estar ciente da declaração contida nesse termo.';
  const words = [P1.join(' ').replace(/[*_]/g, ''), P2.join(' ').replace(/[*_]/g, ''), CIENTE];
  return { build, words };
})();
