'use strict';

/* Contrato de comodato em PDF, com o texto e as medidas do documento Word da concessionária.
   Tudo em pontos, em folha A4. Este arquivo é público: os dados do cliente e de quem assina vêm do aparelho. */
const Contrato = (() => {
  const W = 595.28, H = 841.89, LEFT = 56.7, RIGHT = W - 56.7, WIDTH = RIGHT - LEFT, TOP = 47.9, BOTTOM = 62;
  const SIZE = 12, STEP = 13.8, ROW = 18.3, TABLE = 47.95;
  const ADDRESS = 'Av. Nossa Senhora da Penha, 2255 – Santa Luzia – Vitória, ES';

  /* *negrito*. O texto é o do modelo, sem nenhuma mudança */
  const PARTY = (rep, cpf) => `KURUMÁ VEÍCULOS LTDA, pessoa jurídica de direito privado, com sede AV. NOSSA SENHORA DA PENHA, Nº 2255, SANTA LUIZA – VITORIA/ES inscrito no CNPJ sob o nº. 00.827.783/0001-81, neste ato, representada por seu Gerente Sr. ${rep}, CPF sob o nº. ${cpf}, doravante denominada *COMODANTE*;`;
  const CLAUSES = [
    ['CLÁUSULA PRIMEIRA: OBJETO', 'O objeto do presente Instrumento é o empréstimo gratuito, pela *COMODANTE* ao *COMODATÁRIO*, do (s) veículo (s) individualizado (s), veículo (s) este (s) entregue (s) ao *COMODATÁRIO* em perfeito estado de conservação, para o fim especificado acima. O objeto deverá ser utilizado de forma estabelecida pelo Comodante e para os fins a que se destina, não o utilizando de forma incompatível com sua estrutura e capacidade e nem o ceder à terceiros, salvo as pessoas regularmente habilitadas e mediante autorização do Comodante, devendo devolvê-lo (s) na data estabelecida.'],
    ['CLÁUSULA SEGUNDA – PRAZO', 'Este Contrato é firmado por prazo determinado, conforme estipulado na tabela de Dados do Veículo. Findo o prazo contratual ou mesmo antes dessa ocorrência, a critério das Partes, o *COMODATÁRIO* deverá devolver imediatamente o (s) veículos (s) na sede da empresa.'],
    ['CLÁUSULA TERCEIRA – DAS RESPONSABILIDADES',
      '*Administrativa:* O comodatário responde administrativamente pelas penalidades decorrentes de infrações à legislação de trânsito durante o período em que estiver a posse do bem, ainda que as notificações sejam feitas posteriormente à devolução do veículo;',
      '*Civil:* O comodatário responde pelos danos que causar no (s) veículo (s) objeto deste contrato, assim como os danos que causar à terceiros.',
      'Sendo o objeto deste contrato segurado, o comodatário responderá, contra terceiros pelo valor do dano causado que exceda a proteção contra terceiros, responderá pelos danos causados no objeto deste contrato até o valor da franquia de seguro. O comodatário poderá perder o direito ao seguro caso haja comprovação de que houve culpa grave, de acordo com o critério da seguradora, respondendo pessoalmente pelos danos decorrentes.',
      '*Penal:* O comodatário responderá por crimes ou contravenções penais cometidas com o objeto deste contrato, durante o período o qual detiver sua posse.'],
    ['CLÁUSULA QUARTA – TÉRMINO DO PRESENTE CONTRATO', 'O presente Contrato produzirá seus efeitos entre as Partes a partir da data de sua assinatura até o término do prazo indicado na tabela de Dados do Veículo.'],
    ['CLÁUSULA QUINTA – CESSÃO', 'O presente Contrato não poderá ser cedido total ou parcialmente sem expressa anuência da *COMODANTE*.'],
    ['CLÁUSULA SEXTA – FORO', 'De comum acordo, as Partes elegem o Foro da Comarca de VITÓRIA/ES, como competente para dirimir qualquer questão advinda do presente Contrato de Comodato, com exclusão de qualquer outro, por mais privilegiado que seja.']
  ];

  /* d: { client, doc, address, rep, repDoc, cnhNum, cnhVal, phone, model, year, plate, chassis, from, to,
          kind 'novo' | 'seminovo' | '', signer, signerDoc, date }, tudo já formatado para leitura */
  async function build(L, d) {
    const pdf = await L.PDFDocument.create();
    pdf.setTitle('Contrato de comodato'); pdf.setLanguage('pt-BR');
    const font = await pdf.embedFont(L.StandardFonts.TimesRoman), bold = await pdf.embedFont(L.StandardFonts.TimesRomanBold);
    const chars = new Set(font.getCharacterSet());
    const clean = t => [...String(t ?? '').normalize('NFC')].map(c => chars.has(c.codePointAt(0)) ? c : c.normalize('NFD')[0]).filter(c => chars.has(c.codePointAt(0))).join('').replace(/\*/g, '');
    /* Letra por letra: a medida do texto inteiro desconta um ajuste entre letras que o desenho não aplica */
    const wide = (t, f = font, size = SIZE) => [...t].reduce((n, c) => n + f.widthOfTextAtSize(c, size), 0);
    const line = (a, b, c, e, thickness = .5) => page.drawLine({ start: { x: a, y: H - b }, end: { x: c, y: H - e }, thickness });

    let page, y; // y é contado do topo
    const next = () => { page = pdf.addPage([W, H]); y = TOP; };
    const need = h => { if (y + h > H - BOTTOM) next(); };
    const text = (t, x, top, f = font, size = SIZE) => page.drawText(t, { x, y: H - top, size, font: f });
    next();

    /* Quebra em linhas e justifica; cada palavra pode ter partes em negrito */
    function wrap(t, width) {
      let on = false;
      const words = t.split(' ').map(w => w.split(/(\*)/).reduce((r, s) => { if (s === '*') on = !on; else if (s) r.push([s, on ? bold : font]); return r; }, []));
      const size = w => w.reduce((n, [s, f]) => n + wide(s, f), 0), lines = [[]];
      let used = 0;
      for (const w of words) {
        const n = size(w);
        if (lines.at(-1).length && used + wide(' ') + n > width) { lines.push([]); used = 0; }
        used += (lines.at(-1).length ? wide(' ') : 0) + n; lines.at(-1).push({ w, n });
      }
      return lines;
    }
    function paragraph(t, x = LEFT) {
      const width = RIGHT - x, lines = wrap(t, width);
      lines.forEach((l, i) => {
        need(STEP);
        const gap = i === lines.length - 1 ? wide(' ') : (width - l.reduce((n, a) => n + a.n, 0)) / Math.max(1, l.length - 1);
        let at = x;
        for (const { w, n } of l) { let p = at; for (const [s, f] of w) { text(s, p, y + 11, f); p += wide(s, f); } at += n + gap; }
        y += STEP;
      });
    }
    /* Uma linha da tabela: células [rótulo, valor, largura em twips]. open: sem traço entre as células */
    function row(cells, open) {
      let x = TABLE;
      const end = x + cells.reduce((n, c) => n + c[2], 0) / 20;
      line(x, y, end, y); line(x, y + ROW, end, y + ROW); line(x, y, x, y + ROW); line(end, y, end, y + ROW);
      cells.forEach(([label, value, tw], i) => {
        const w = tw / 20, t = label + clean(value);
        if (i && !open) line(x, y, x, y + ROW);
        let size = SIZE; while (size > 6 && wide(t, font, size) > w - 10) size -= .25;
        text(t, x + 5.4, y + 13, font, size);
        x += w;
      });
      y += ROW;
    }

    const blank = n => '_'.repeat(n), name = clean(d.client);
    text('CONTRATO DE COMODATO', (W - wide('CONTRATO DE COMODATO', bold, 18)) / 2, y + 16, bold, 18);
    y += 52;
    paragraph(PARTY(clean(d.signer) || blank(28), clean(d.signerDoc) || blank(16)));
    y += STEP * 1.6;
    text('DADOS DO COMODATÁRIO', LEFT, y + 11, bold); y += STEP + 7;
    const kind = v => v.replace(/\D/g, '').length > 11 ? 'CNPJ: ' : 'CPF: ';
    row([['Razão Social: ', d.client, 10129]]);
    row([[kind(d.doc), d.doc, 5920], ['IE:  ES', '', 4209]]);
    row([['', d.address, 10129]]);
    row([['Representante: ', d.rep, 5920], ['CPF: ', d.repDoc, 4209]]);
    row([['Carteira de Habilitação: ', d.cnhNum, 5920], ['Vencimento: ', d.cnhVal, 4209]]);
    row([['Telefone de Contato: ', d.phone, 10129]]);
    y += STEP * 1.6;
    text('DADOS DO VEÍCULO', LEFT, y + 11, bold); y += STEP + 7;
    const mark = k => d.kind === k ? '(X) ' : '(    ) ';
    row([['Demonstração de Veículo', '', 4361], [mark('novo') + 'Novo', '', 2693], [mark('seminovo') + 'seminovo', '', 3075]], true);
    row([['Com Seguro', '', 4361], ['(X) Sim', '', 2693], ['(    ) não', '', 3075]], true);
    row([['Modelo: ', `${d.model} (testdrive)`, 4706], ['Ano/Modelo: ', d.year, 2348], ['Placa: ', d.plate, 3075]]);
    row([['Chassi: ', d.chassis, 10129]]);
    row([['Período para Demonstração', '', 3369], ['De: ', d.from, 3118], ['Para: ', d.to, 3642]]);
    row([['Local de Uso: Grande Vitória', '', 10129]]);
    row([['Finalidade: Demonstração do veículo', '', 10129]]);
    y += STEP;
    paragraph('Tem justo e contratado o presente Contrato de Comodato, mediante as condições e cláusulas abaixo pactuadas.');

    for (const [title, ...body] of CLAUSES) {
      y += STEP * 1.5;
      need(STEP * 4); // o título não fica sozinho no fim da folha
      text(title, LEFT, y + 11, bold); y += STEP * 1.3;
      body.forEach((t, i) => { if (i) y += STEP * .6; paragraph(t, body.length > 1 ? LEFT + 18 : LEFT); });
    }
    y += STEP * 1.5;

    /* Data e assinaturas ficam sempre juntas, na mesma folha */
    need(190);
    paragraph('E, por estarem justos e contratados, firmam o presente Instrumento em 2 (duas) vias de igual teor e forma.');
    y += STEP; text(`Vitória, ${d.date}`, LEFT, y + 11); y += STEP + 66;
    const sign = (x, rows) => {
      const w = 212; line(x, y, x + w, y, .8);
      rows.forEach(([label, v], i) => {
        const t = clean(v) || (v === null ? '' : blank(20)), top = y + 15 + i * 14, room = w - wide(label, bold, 11);
        let size = 11; while (size > 6 && wide(t, font, size) > room) size -= .25;
        text(label, x, top, bold, 11); text(t, x + wide(label, bold, 11), top, font, size);
      });
    };
    sign(LEFT, [['EMPRESA: Kurumá Veículos S/A', null], ['Nome: ', d.signer], ['CPF: ', d.signerDoc]]);
    sign(LEFT + 262, [['Nome: ', name], [kind(d.doc), d.doc]]);

    pdf.getPages().forEach((p, i) => {
      p.drawText('Contrato de Comodato', { x: LEFT, y: 30, size: 9, font });
      const t = `Página ${i + 1}`; p.drawText(t, { x: RIGHT - wide(t, font, 9), y: 30, size: 9, font });
    });
    return pdf.save();
  }
  return { build, ADDRESS };
})();
