'use strict';
/* Gera um arquivo do Excel (.xlsx) no próprio aparelho, sem biblioteca e sem enviar nada para fora.
   Em .csv o Excel apagaria o zero à esquerda do número da CNH.
   Cada aba: { name, cols: [larguras], rows: [[células]] }. A primeira linha é o título das colunas.
   Célula: texto, número ou { day: 'AAAA-MM-DD' }. */
const Planilha = (() => {
  const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const enc = new TextEncoder();
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const NS = 'http://schemas.openxmlformats.org/';

  const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = 0xFFFFFFFF; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

  /* Zip sem compressão. Cada campo é [tamanho em bytes, valor] */
  const pack = fields => {
    const v = new DataView(new ArrayBuffer(fields.reduce((t, f) => t + f[0], 0)));
    let p = 0;
    for (const [size, n] of fields) { if (size === 2) v.setUint16(p, n, true); else v.setUint32(p, n, true); p += size; }
    return new Uint8Array(v.buffer);
  };
  function zip(files) {
    const parts = [], index = [];
    let at = 0;
    for (const [path, text] of files) {
      const name = enc.encode(path), data = enc.encode(text);
      const common = [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x21], [4, crc(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
      const local = pack([[4, 0x04034b50], ...common]);
      index.push(pack([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name);
      parts.push(local, name, data);
      at += local.length + name.length + data.length;
    }
    const size = index.reduce((t, x) => t + x.length, 0);
    return new Blob([...parts, ...index, pack([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])], { type: TYPE });
  }

  const xml = v => String(v ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD]/g, '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  const col = i => (i > 25 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26);
  const cell = (v, r, i) => {
    const ref = `r="${col(i)}${r + 1}"`;
    if (r && typeof v === 'number') return `<c ${ref}><v>${v}</v></c>`;
    if (v?.day) return `<c ${ref} s="2"><v>${Date.parse(v.day + 'T00:00:00Z') / 864e5 + 25569}</v></c>`;
    return `<c ${ref}${r ? '' : ' s="1"'} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  };
  const page = s => `${HEAD}<worksheet xmlns="${NS}spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((row, r) => `<row r="${r + 1}">${row.map((v, i) => cell(v, r, i)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${col(s.cols.length - 1)}${s.rows.length}"/></worksheet>`;

  const STYLES = `${HEAD}<styleSheet xmlns="${NS}spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;

  function build(sheets) {
    const rel = (id, type, target) => `<Relationship Id="${id}" Type="${NS}officeDocument/2006/relationships/${type}" Target="${target}"/>`;
    const rels = list => `${HEAD}<Relationships xmlns="${NS}package/2006/relationships">${list.join('')}</Relationships>`;
    const kind = (path, type) => `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
    return zip([
      ['[Content_Types].xml', `${HEAD}<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${kind('xl/workbook.xml', 'sheet.main')}${kind('xl/styles.xml', 'styles')}${sheets.map((_, i) => kind(`xl/worksheets/sheet${i + 1}.xml`, 'worksheet')).join('')}</Types>`],
      ['_rels/.rels', rels([rel('rId1', 'officeDocument', 'xl/workbook.xml')])],
      ['xl/workbook.xml', `${HEAD}<workbook xmlns="${NS}spreadsheetml/2006/main" xmlns:r="${NS}officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', rels([...sheets.map((_, i) => rel(`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`)), rel(`rId${sheets.length + 1}`, 'styles', 'styles.xml')])],
      ['xl/styles.xml', STYLES],
      ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, page(s)])
    ]);
  }
  return { build, crc, TYPE };
})();
