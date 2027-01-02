'use strict';

/* ---------- Dados (guardados só neste aparelho, ou no banco da equipe durante a simulação: ver equipe.js.
   O modo teste não mexe nos dados verdadeiros: ver demo.js) ---------- */
const KEY = 'testdrive.v1';
const VERSION = '6.8'; // a mesma de VERSOES.md
const store = () => Equipe.on() ? Equipe.CACHE : Demo.on() ? Demo.CACHE : KEY;
/* Por que o gestor tirou um carro do test drive. Comodato tem registro próprio, em S.loans */
const HOLDS = { kinto: 'Alugado pelo KINTO Share', cliente: 'Emprestado a cliente', funcionario: 'Emprestado a funcionário', manutencao: 'Manutenção ou documentos' };
const LOCK = 5 * 60e3;        // bloqueia após 5 min sem uso, para não registrar em nome de outra pessoa
const ROLES = { vendedor: 'Vendedor', assessor: 'Assessor de vendas', gestor: 'Gestor' };
const JSQR = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
const JSQR_SRI = 'sha384-b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx';
const PDFLIB = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';
const PDFLIB_SRI = 'sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI';

/* Acabou o tempo escolhido na saída: o test drive encerra sozinho, no horário previsto, mesmo que o site
   estivesse fechado nessa hora. Devolve true quando encerrou algum. */
function closeDue(s, now = Date.now()) {
  const l = s.drives.filter(d => !d.end && d.due <= now);
  for (const d of l) Object.assign(d, { end: d.due, endedBy: null, adjusted: false, auto: true });
  return l.length > 0;
}

const load = () => {
  try {
    const s = JSON.parse(localStorage.getItem(store()));
    if (s && s.users && s.cars && s.drives) { s.loans ??= []; s.alerts ??= []; closeDue(s); return s; }
  } catch (e) { console.error(e); }
  return { users: [], cars: [], drives: [], loans: [], alerts: [] };
};
let S = load();

/* Sempre relê antes de gravar. fn devolve um texto quando a regra impede a ação.
   Na simulação em equipe, mostra na hora e envia ao banco; se ele recusar, a tela volta atrás e avisa.
   Quem não pode seguir sem a confirmação espera por Equipe.saved(). */
function change(fn) {
  const fresh = load(), team = Equipe.on() ? Equipe.begin(fresh) : null;
  if (team?.no) return team.no;
  const err = fn(fresh) || team?.refuse(fresh);
  if (err) { S = load(); return err; }
  closeDue(fresh); // cópia restaurada ou devolução desfeita depois do prazo
  team?.stamp(fresh);
  try { localStorage.setItem(store(), JSON.stringify(fresh)); }
  catch (e) { return 'Não foi possível salvar neste aparelho. Verifique o espaço e se a navegação não é privada.'; }
  S = fresh;
  team?.send(fresh);
  return '';
}

/* CNHs, assinaturas e termos assinados: ficam no banco do navegador, porque o localStorage é pequeno demais.
   Chaves: "saída" = CNH; "saída.s1" = assinatura e dados assinados; "saída.s1.pdf" = termo assinado.
   Só a saída que não chegou a ser registrada é apagada. */
const CNH = (() => {
  let db;
  const open = () => db ??= new Promise((ok, no) => {
    const r = indexedDB.open('testdrive', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('cnh');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { db = null; no(r.error); };
  });
  const run = async (mode, fn) => {
    const t = (await open()).transaction('cnh', mode), q = fn(t.objectStore('cnh'));
    return new Promise((ok, no) => { t.oncomplete = () => ok(q.result); t.onabort = t.onerror = () => no(t.error); });
  };
  return {
    get: id => run('readonly', s => s.get(id)),
    del: id => run('readwrite', s => s.delete(id)),
    put: (id, file) => run('readwrite', s => s.put(file, id)).catch(e => { console.error(e); throw new Error('Não foi possível guardar os documentos neste aparelho. Verifique o espaço livre.'); })
  };
})();

function loadScript(src, integrity) {
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.crossOrigin = 'anonymous'; s.integrity = integrity;
    s.onload = ok; s.onerror = () => { s.remove(); no(new Error('leitor')); };
    document.head.append(s);
  });
}
async function pdfLib() {
  if (!window.PDFLib) await loadScript(PDFLIB, PDFLIB_SRI);
  return window.PDFLib;
}
async function termLogo() {
  const r = await fetch('logo/word/media/image1.png');
  if (!r.ok) throw new Error('logo');
  return r.arrayBuffer();
}

/* Prepara o anexo: foto vira JPEG menor; PDF é conferido e guardado como veio */
async function readCnhFile(f, what = 'da CNH', max = 2000) {
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
    if (f.size > 10e6) throw new Error(`Este PDF passa de 10 MB. Anexe um menor ou uma foto ${what}.`);
    const bytes = await f.arrayBuffer();
    const lib = await pdfLib().catch(() => null);
    if (!lib || await lib.PDFDocument.load(bytes).then(() => true, () => false)) return { type: 'application/pdf', bytes };
    /* PDF protegido não entra no termo: guarda a primeira página como imagem */
    const page = await Leitor.image(f, max).catch(() => { throw new Error(`Este PDF está protegido ou com defeito. Anexe uma foto ou uma captura de tela ${what}.`); });
    return toJpeg(page);
  }
  return toJpeg(await Leitor.image(f, max));
}
async function toJpeg(c) {
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85));
  return { type: 'image/jpeg', bytes: await blob.arrayBuffer() };
}

/* A validade decide sozinha: no próprio dia do vencimento a CNH ainda vale */
const brDate = v => v.split('-').reverse().join('/');
const expired = (v, at = Date.now()) => v < localInput(at).slice(0, 10);
function markCnh(form) {
  const box = form.elements.cnh, v = form.elements.cnhVal?.value;
  if (!box) return;
  const old = !!v && expired(v), text = box.nextElementSibling;
  box.checked = !!v && !old;
  text.textContent = !v ? 'CNH dentro da validade: marcado automaticamente pela data' : `CNH ${old ? 'vencida em' : 'válida até'} ${brDate(v)}`;
  text.classList.toggle('late', old);
}

/* Lê a CNH escolhida e preenche o que a pessoa ainda não digitou */
async function fillFromCnh(form) {
  const f = form.elements, file = f.file.files[0], msg = form.querySelector('.cnh-msg'), prev = form.querySelector('.cnh-prev');
  const alive = () => form.isConnected && f.file.files[0] === file;
  if (!file) return;
  form.classList.add('reading');
  msg.textContent = 'Lendo a CNH… Você já pode preencher o resto.';
  const names = { client: 'o nome', cnhNum: 'o número', cnhVal: 'a validade', ...(f.doc && { doc: 'o CPF' }) };
  const list = l => l.join(', ').replace(/, ([^,]*)$/, ' e $1');
  /* Outra CNH: o que foi lido da anterior não pode valer para esta */
  for (const k in names) if ('auto' in f[k].dataset) f[k].value = '';
  markCnh(form);
  try {
    prev.replaceChildren(await Leitor.image(file, 1200));
    const got = await Leitor.read(file, localInput(Date.now()).slice(0, 10), alive);
    if (!alive()) return;
    const missing = [];
    for (const k in names) {
      const input = f[k], free = !input.value || 'auto' in input.dataset;
      if (!free) continue;
      input.value = k === 'doc' ? fmtDoc(got.doc ?? '') : got[k];
      if (got[k]) input.dataset.auto = ''; else { delete input.dataset.auto; missing.push(names[k]); }
    }
    msg.textContent = missing.length === Object.keys(names).length ? 'Não consegui ler esta CNH. Tente uma foto mais próxima e sem reflexo, ou preencha abaixo.'
      : missing.length ? `Falta preencher ${list(missing)}. Confira o restante com a CNH.`
      : 'Dados preenchidos. Confira com a CNH antes de continuar.';
    if (got.cnhVal && expired(got.cnhVal)) msg.textContent = `Pela leitura, esta CNH venceu em ${brDate(got.cnhVal)}. Confira a data no documento.`;
    markCnh(form);
  } catch (e) {
    console.error(e);
    if (alive()) msg.textContent = /imagem/.test(e.message) ? e.message : 'A leitura automática não funcionou agora. Preencha os dados abaixo.';
  } finally { if (alive()) form.classList.remove('reading'); }
}

let me = null, tab = 'carros', mode = 'drive', query = '', period = '7', lastUse = Date.now(), pending = null;

/* ---------- Utilidades ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rnd = (n, abc) => [...crypto.getRandomValues(new Uint32Array(n))].map(x => abc[x % abc.length]).join('');
const newId = () => rnd(12, 'abcdefghijklmnopqrstuvwxyz0123456789');
const newCode = () => rnd(6, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789');
const hhmm = t => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const day = t => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const when = t => new Date(t).toDateString() === new Date().toDateString() ? hhmm(t) : `${day(t)} ${hhmm(t)}`;
const dur = ms => {
  const m = Math.max(0, Math.round(ms / 60e3)), h = Math.floor(m / 60);
  return h ? `${h}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m} min`;
};
const localInput = t => new Date(t - new Date(t).getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const user = id => S.users.find(u => u.id === id);
const uname = id => user(id)?.name ?? 'Usuário removido';
const car = id => S.cars.find(c => c.id === id);
const openDrive = (id, s = S) => s.drives.find(d => d.carId === id && !d.end);
/* Comodato: conta em dias e só termina quando alguém registra o recebimento. Antes do dia da entrega,
   o carro continua livre para test drive */
const today = () => localInput(Date.now()).slice(0, 10);
const openLoan = (id, s = S) => s.loans.find(l => l.carId === id && !l.end);
const started = l => l.from <= today();
const loanOn = (id, s = S) => { const l = openLoan(id, s); return l && started(l) ? l : undefined; };
const isFree = c => !openDrive(c.id) && !loanOn(c.id) && !c.blocked;
const isBoss = () => me?.role === 'gestor';
const holdName = c => HOLDS[c.hold?.reason] ?? 'Indisponível';
const canReturn = d => isBoss() || d.userId === me.id || d.withId === me.id;
const fmtPlate = p => /^[A-Z]{3}\d{4}$/.test(p) ? p.slice(0, 3) + '-' + p.slice(3) : p;
const onlyNumbers = v => v.replace(/\D/g, '');
const fmtDoc = v => v.length === 14 ? v.replace(/(..)(...)(...)(....)(..)/, '$1.$2.$3/$4-$5') : v.replace(/^(...)(...)(...)(..)$/, '$1.$2.$3-$4');
const fmtPhone = v => v.replace(/^(..)(.{4,5})(....)$/, '($1) $2-$3');
const plate = p => `<span class="plate">${esc(fmtPlate(p))}</span>`;
/* Placa com o atalho para o documento, no topo de tudo que trata de um carro */
const tag = c => `<div class="tag">${plate(c.plate)}<button type="button" class="chip" data-act="doc" data-id="${esc(c.id)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h7l4 4V20a.5.5 0 01-.5.5h-10A.5.5 0 017 20zM14 3.5v4h4M10 12h5M10 15.5h5"/></svg>Documento</button></div>`;
const byName = (a, b) => (a.model ?? a.name).localeCompare(b.model ?? b.name, 'pt-BR');

async function hashPin(pin, salt) {
  if (!crypto.subtle) throw new Error('Abra o site pelo endereço seguro (https).');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + pin));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* Em prévia (dentro de outra página) ou no computador local, o QR leva só o código, sem endereço provisório */
const published = () => location.protocol === 'https:' && location.hostname !== 'localhost' && window.self === window.top;
const qrText = c => published() ? `${location.origin}${location.pathname}#c=${c.code}` : `TESTDRIVE:${c.code}`;
const readCode = t => (/(?:#c=|TESTDRIVE:)([A-Z0-9]{6})$/i.exec(t.trim()) || /^([A-Z0-9]{6})$/i.exec(t.trim()))?.[1].toUpperCase();

function toast(text, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>Desfazer</button>' : ''}`;
  if (undo) t.querySelector('button').onclick = () => { t.classList.remove('on'); undo(); };
  t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), undo ? 7000 : 3500);
}

const slug = v => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function saveFile(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10e3);
}

/* ---------- Painel deslizante: mola interrompível, arrasto 1:1 ---------- */
const sheet = (() => {
  const dlg = $('#sheet'), panel = dlg.querySelector('.panel'), scrim = dlg.querySelector('.scrim'), grab = dlg.querySelector('.grab');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let y = 0, v = 0, target = 0, raf = 0, onClose = null, closing = false;
  let kb = 0;
  const height = () => panel.offsetHeight + kb || 1;
  /* O teclado do celular cobre a página sem avisar o layout: sobe o painel para ficar logo acima dele */
  const fit = () => {
    const vv = window.visualViewport, a = document.activeElement;
    const typing = vv && vv.scale < 1.05 && dlg.open && dlg.contains(a) && a.matches('textarea, input:not([type=checkbox], [type=radio], [type=file], [readonly])');
    const gap = typing ? Math.round(dlg.clientHeight - vv.height - vv.offsetTop) : 0;
    kb = gap > 80 ? gap : 0;
    dlg.classList.toggle('kb', !!kb);
    dlg.style.setProperty('--kb', `${kb}px`);
    dlg.style.setProperty('--vis', kb ? `${vv.height}px` : '100dvh');
    if (!kb) return;
    const body = $('#sheet-body'), r = a.getBoundingClientRect(), b = body.getBoundingClientRect();
    if (r.bottom > b.bottom - 16) body.scrollTop += r.bottom - b.bottom + 16;
    else if (r.top < b.top + 32) body.scrollTop -= b.top + 32 - r.top;
  };
  for (const t of ['resize', 'scroll']) window.visualViewport?.addEventListener(t, fit);
  for (const t of ['focusin', 'focusout']) dlg.addEventListener(t, () => setTimeout(fit, 50));
  const paint = () => {
    const p = Math.min(1, Math.max(0, 1 - y / height()));
    scrim.style.opacity = p;
    panel.style.transform = calm.matches ? 'none' : `translateY(${y}px)`;
    panel.style.opacity = calm.matches ? p : 1;
  };
  const cleanup = () => { const f = onClose; onClose = null; f?.(); };
  const finish = () => {
    cancelAnimationFrame(raf); raf = 0; closing = false;
    if (dlg.open) dlg.close();
    $('#sheet-body').innerHTML = '';
    render();
  };
  function spring(to, damping = 1) {
    target = to;
    cancelAnimationFrame(raf);
    const w = 2 * Math.PI / .34;
    let last = performance.now();
    const step = now => {
      let dt = Math.min(.05, (now - last) / 1000); last = now;
      for (; dt > 0; dt -= .004) {
        const h = Math.min(dt, .004);
        v += (-w * w * (y - target) - 2 * damping * w * v) * h;
        y += v * h;
      }
      if (Math.abs(y - target) < .5 && Math.abs(v) < 8) {
        y = target; v = 0; paint();
        if (closing) finish();
        return;
      }
      paint();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  const close = () => {
    if (!dlg.open || closing) return;
    cleanup(); closing = true;
    if (document.hidden) return finish();
    spring(height());
  };
  function open(title, html, after) {
    cleanup();
    closing = false; onClose = after ?? null;
    $('#sheet-title').textContent = title;
    $('#sheet-body').innerHTML = html;
    $('#sheet-body').scrollTop = dlg.scrollTop = 0;
    if (!dlg.open) { dlg.showModal(); y = height(); v = 0; paint(); }
    else $('#sheet-title').focus();
    if (document.hidden) { y = 0; paint(); } else spring(0);
  }

  let drag = null;
  grab.addEventListener('pointerdown', e => {
    if (e.target.closest('button') || closing) return;
    grab.setPointerCapture(e.pointerId);
    cancelAnimationFrame(raf);
    drag = { from: e.clientY - y, pts: [[e.timeStamp, e.clientY]] };
  });
  grab.addEventListener('pointermove', e => {
    if (!drag) return;
    let n = e.clientY - drag.from;
    if (n < 0) n = n * 300 * .55 / (300 - .55 * n);
    y = n;
    drag.pts.push([e.timeStamp, e.clientY]);
    if (drag.pts.length > 5) drag.pts.shift();
    paint();
  });
  const drop = () => {
    if (!drag) return;
    const a = drag.pts[0], b = drag.pts.at(-1);
    v = b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) * 1000 : 0;
    drag = null;
    if (y + v / 1000 * .99 / .01 > height() / 2) close(); else spring(0, .85);
  };
  grab.addEventListener('pointerup', drop);
  grab.addEventListener('pointercancel', drop);
  dlg.addEventListener('cancel', e => { if (e.target !== dlg) return; e.preventDefault(); close(); }); // o seletor de arquivo também avisa "cancel"
  dlg.addEventListener('close', () => { if (!dlg.open) cleanup(); }); // o aviso chega depois: outro painel já pode estar aberto, com a câmera ligada
  dlg.addEventListener('scroll', () => { dlg.scrollTop = 0; }); // o iPhone rola o fundo ao focar um campo; só o conteúdo pode rolar
  return { open, close, shut: () => { cleanup(); if (dlg.open) finish(); }, isOpen: () => dlg.open && !closing };
})();

/* ---------- Telas ---------- */
const ICON = {
  carros: '<path d="M4 16v-4l2-5h12l2 5v4M4 12h16M3.5 16h17M6 16v2.5M18 16v2.5M7.5 14h.01M16.5 14h.01"/>',
  historico: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  scan: '<path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M8 8h3v3H8zM13 13h3v3h-3zM14 8h2M8 14v2"/>',
  gestor: '<path d="M5 20v-7M12 20V5M19 20v-10"/>',
  vendedores: '<circle cx="9" cy="8" r="3.3"/><path d="M3 19.5c.4-3.6 2.8-5.5 6-5.5s5.6 1.9 6 5.5M15.5 5a3.3 3.3 0 010 6M17.5 14.4c2 .7 3.2 2.4 3.5 5.1"/>',
  ajustes: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'
};
const icon = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const BRAND = '<div class="brand" role="img" aria-label="Toyota Kurumá"></div>';
/* Aviso fixo da simulação em equipe ou da demonstração, em todas as telas */
const teamBar = () => Demo.on() ? `<p class="team" role="status">${!Equipe.test() ? '<b>Modo teste sem conexão.</b> O que você fizer fica só neste aparelho.'
  : Equipe.state() === 'off' ? '<b>Modo teste sem conexão.</b> A lista pode estar desatualizada, e nada pode ser registrado agora.'
  : '<b>Modo teste.</b> Os aparelhos em teste veem as mesmas saídas. Use só dados inventados.'}</p>` : !Equipe.on() ? '' : `<p class="team" role="status">${{
  on: '<b>Simulação em equipe.</b> Use só dados fictícios.',
  off: '<b>Sem conexão com a equipe.</b> A lista pode estar desatualizada, e nada pode ser registrado agora.',
  dead: '<b>O acesso da equipe expirou.</b> Saia da simulação e conecte de novo.' }[Equipe.state()]}</p>`;
const head = (title, sub) => `${BRAND}${isBoss() && !desk() && SUB.includes(tab) ? '<button class="back" data-act="tab" data-id="gestor"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>Voltar ao Gestor</button>' : ''}<div class="top"><div><h1>${title}</h1><p class="sub">${sub}</p></div>
  <button class="who" data-act="account" aria-label="Minha conta: ${esc(me.name)}"><span>${esc(me.name.split(' ')[0])}</span></button></div>${teamBar()}`;

/* Versão nova do site: recarrega sozinho, mas só na tela de entrada e sem nada em andamento */
let stale = false;
const canRefresh = () => stale && !Equipe.busy() && !me && !pending && !sheet.isOpen() && ![...document.querySelectorAll('#view input')].some(i => i.value);
const refresh = () => { if (!canRefresh()) return; stale = false; location.reload(); };

/* No computador, o gestor só tem gestão: frota, alertas e relatórios lado a lado, mais Vendedores e Ajustes.
   No celular, tem os carros e o Ler QR para fazer test drive, e um resumo que leva às telas de SUB */
const WIDE = matchMedia('(min-width: 64rem)');
const desk = () => isBoss() && WIDE.matches;
const SUB = ['vendedores', 'historico', 'uso', 'ajustes'];
WIDE.addEventListener('change', () => { if (!sheet.isOpen()) render(); });

function render(enter) {
  const v = $('#view');
  closeDue(S);
  if (me) me = S.users.find(u => u.id === me.id && u.active) ?? null;
  refresh();
  $('#dock').hidden = !me;
  if (desk()) { mode = 'drive'; if (tab !== 'ajustes' && tab !== 'vendedores') tab = 'gestor'; }
  const modes = !!me && tab === 'carros' && S.cars.some(c => !c.archived);
  $('#modes').hidden = !modes;
  document.body.classList.toggle('has-modes', modes);
  $('#modes').innerHTML = [['drive', 'Test drive'], ['loan', 'Comodato']].map(([k, t]) => `<button data-act="mode" data-id="${k}" ${mode === k ? 'aria-current="page"' : ''}>${t}</button>`).join('');
  if (!me) v.innerHTML = S.users.length ? viewLogin() : viewSetup();
  else {
    if (!isBoss() && ['gestor', 'vendedores', 'uso', 'ajustes'].includes(tab)) tab = 'carros';
    v.innerHTML = { carros: viewCars, historico: viewHistory, gestor: viewBoss, vendedores: viewSellers, uso: viewUse, ajustes: viewSettings }[tab]();
    document.body.classList.toggle('wide', desk());
    document.body.classList.toggle('room', !isBoss() && WIDE.matches);
    const n = isBoss() ? alerts().open.length : 0, at = isBoss() && !desk() && SUB.includes(tab) ? 'gestor' : tab;
    const item = (id, label) => `<button data-act="tab" data-id="${id}" ${at === id ? 'aria-current="page"' : ''}>${icon(id)}${label}${id === 'gestor' && n ? `<em aria-label="${plural(n, 'alerta aberto', 'alertas abertos')}">${n}</em>` : ''}</button>`;
    /* Ler QR fica sempre no meio, que é a ação principal */
    const scan = `<button class="scan" data-act="scan">${icon('scan')}Ler QR</button>`;
    $('#dock').innerHTML = desk() ? item('gestor', 'Gestor') + item('vendedores', 'Vendedores') + item('ajustes', 'Ajustes')
      : item('carros', 'Carros') + scan + (isBoss() ? item('gestor', 'Gestor') : item('historico', 'Saídas'));
  }
  if (!me) document.body.classList.remove('wide', 'room');
  if (enter) {
    scrollTo(0, 0);
    v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter');
  }
}

const viewSetup = () => `<div class="login">${BRAND}<h1>Test Drive</h1>
  <p class="sub">Comece criando o acesso do gestor. Ele cadastra os carros e a equipe.</p>${teamBar()}
  <form data-form="setup">
    <label class="f"><span>Seu nome</span><input name="name" required maxlength="60" autocomplete="off"></label>
    <label class="f"><span>Crie um PIN de 4 números</span><input class="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autocomplete="off" title="4 números"></label>
    <p class="err" role="alert"></p>
    <button class="btn main">Criar acesso</button>
  </form>
  <div class="stack">${Equipe.on() ? TEAM_OUT : '<button class="btn" data-act="team">Entrar na simulação em equipe</button><button class="btn" data-act="demo">Modo teste</button><button class="btn" data-act="restore">Restaurar uma cópia</button>'}</div></div>`;
const TEAM_OUT = '<button class="btn" data-act="team-out">Sair da simulação em equipe</button>';
const DEMO_OUT = '<button class="btn" data-act="demo-new">Começar o teste de novo</button><button class="btn" data-act="demo-out">Sair do modo teste</button>';

const viewLogin = () => `<div class="login">${BRAND}<h1>Quem está usando?</h1>
  <p class="sub">Toque no seu nome para entrar.</p>${teamBar()}
  <ul class="list">${S.users.filter(u => u.active).sort(byName).map(u =>
    `<li><button class="row" data-act="login" data-id="${esc(u.id)}"><b>${esc(u.name)}</b><small>${ROLES[u.role]}</small></button></li>`).join('')}</ul><div class="stack">${Demo.on() ? DEMO_OUT : Equipe.on() ? TEAM_OUT : '<button class="btn mini" data-act="demo">Modo teste</button>'}</div></div>`;

/* Passou do dia combinado: avisa, mas não encerra, porque o carro pode chegar no fim do dia */
const loanBack = l => expired(l.to) ? `<span class="late">Recebimento era ${brDate(l.to)}</span>` : l.to === today() ? 'Recebimento previsto para hoje' : `Recebimento previsto em ${brDate(l.to)}`;

function carRow(c) {
  const d = openDrive(c.id), l = openLoan(c.id);
  let state = '<span class="state ok">Disponível</span>', info = esc(c.color || '');
  if (c.blocked) {
    state = `<span class="state off">${holdName(c)}</span>`;
    if (c.hold?.until) info = `Volta prevista em ${brDate(c.hold.until)}`;
  } else if (l && !started(l)) info = `Comodato a partir de ${brDate(l.from)}`;
  if (l && started(l)) {
    state = '<span class="state off">Em comodato</span>';
    info = `${loanBack(l)}<br>Vendedor: ${esc(uname(l.userId))}`;
  }
  if (d) {
    state = `<span class="state busy">Volta às ${when(d.due)}</span>`;
    info = `${esc(uname(d.userId))}, saiu há ${dur(Date.now() - d.start)}`;
  }
  return `<li><button class="row" data-act="car" data-id="${esc(c.id)}"><b>${esc(c.model)}</b><small>${state}${info ? '<br>' + info : ''}</small><span class="side">${plate(c.plate)}</span></button></li>`;
}

function carLists(text = query) {
  const q = text.trim().toLowerCase(), qp = q.replace(/[^a-z0-9]/g, '');
  const all = S.cars.filter(c => !c.archived && (!q || c.model.toLowerCase().includes(q) || (c.color || '').toLowerCase().includes(q) || (qp && c.plate.toLowerCase().includes(qp)))).sort(byUse);
  const out = all.filter(c => openDrive(c.id)).sort((a, b) => openDrive(a.id).due - openDrive(b.id).due);
  const free = all.filter(isFree), off = all.filter(c => !openDrive(c.id) && !isFree(c));
  const sec = (t, l) => l.length ? `<h3>${t}<span>${l.length}</span></h3><ul class="list">${l.map(carRow).join('')}</ul>` : '';
  const lent = off.filter(c => loanOn(c.id)).sort((a, b) => openLoan(a.id).to.localeCompare(openLoan(b.id).to));
  return (mode === 'loan'
    ? sec('Em comodato', lent) + sec('Agendados', free.filter(c => openLoan(c.id))) + sec('Disponíveis', free.filter(c => !openLoan(c.id)))
      + sec('Em test drive', out) + sec('Indisponíveis', off.filter(c => !loanOn(c.id))) + (q ? '' : loansEnded())
    : sec('Em test drive', out) + sec('Em comodato', lent) + sec('Disponíveis', free) + sec('Indisponíveis', off.filter(c => !loanOn(c.id))))
    || '<div class="empty" style="margin-top:1rem"><b>Nenhum carro encontrado</b>Tente outro modelo ou placa.</div>';
}

/* Quem esteve com o carro continua consultável depois, por exemplo quando chega uma multa */
function loansEnded() {
  const l = S.loans.filter(x => x.end && !x.canceled && canReturn(x)).sort((a, b) => b.end - a.end).slice(0, 50);
  return l.length ? `<h3>Comodatos encerrados<span>${l.length}</span></h3><ul class="list">${l.map(x => { const c = car(x.carId); return `<li><button class="row" data-act="loan" data-id="${esc(x.id)}"><b>${esc(c?.model ?? 'Carro removido')}</b><small>${esc(x.client)}<br>${brDate(x.from)} até ${brDate(localInput(x.end).slice(0, 10))}</small>${c ? `<span class="side">${plate(c.plate)}</span>` : ''}</button></li>`; }).join('')}</ul>` : '';
}

function viewCars() {
  const cars = S.cars.filter(c => !c.archived), out = cars.filter(c => openDrive(c.id)).length;
  const free = cars.filter(isFree).length, loan = mode === 'loan', lent = cars.filter(c => loanOn(c.id)).length;
  if (!cars.length) return head('Carros', 'Frota de test drive') + `<div class="empty"><b>Nenhum carro cadastrado</b>${isBoss()
    ? 'Cadastre o primeiro carro para gerar o QR Code dele.<button class="btn main" data-act="edit-car">Cadastrar carro</button><button class="btn" data-act="car-list">Cadastrar por lista</button><button class="btn" data-act="sample">Usar carros de exemplo</button>'
    : 'Peça ao gestor para cadastrar a frota.'}</div>`;
  return head(loan ? 'Comodato' : 'Carros', `${plural(free, 'disponível', 'disponíveis')}, ${loan ? `${lent} em comodato` : `${out} em test drive${lent ? `, ${lent} em comodato` : ''}`}`)
    + `<input id="q" type="search" placeholder="Buscar modelo ou placa" aria-label="Buscar modelo ou placa" value="${esc(query)}" autocomplete="off"><div id="carlist">${carLists()}</div>`;
}

const driveRow = d => {
  const c = car(d.carId);
  return `<li><button class="row" data-act="drive" data-id="${esc(d.id)}"><b>${esc(c?.model ?? 'Carro removido')}</b><small>${esc(d.client)}, com ${esc(uname(d.withId))}${d.withId !== d.userId ? `<br>Registrado por ${esc(uname(d.userId))}` : ''}<br>${hhmm(d.start)} até ${!d.end ? 'agora' : day(d.end) === day(d.start) ? hhmm(d.end) : when(d.end)}${d.adjusted ? ' (horário ajustado)' : d.auto ? ' (encerrado pelo sistema)' : ''}</small>
    <span class="side"><b>${dur((d.end ?? Date.now()) - d.start)}</b><br>${d.end ? `<small>${esc(c ? fmtPlate(c.plate) : '')}</small>` : `<span class="state busy">Na rua</span>`}</span></button></li>`;
};
const MAX = 300;
function driveGroups(list) {
  const groups = new Map();
  for (const d of [...list].sort((a, b) => b.start - a.start).slice(0, MAX)) {
    const k = new Date(d.start).toDateString();
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  return [...groups].map(([k, l]) => {
    const name = k === new Date().toDateString() ? 'Hoje' : new Date(k).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    return `<h3>${name}<span>${l.length}</span></h3><ul class="list">${l.map(driveRow).join('')}</ul>`;
  }).join('') + (list.length > MAX ? `<p class="note" style="margin:1rem .25rem 0">Aqui aparecem as ${MAX} mais recentes. A planilha traz todas; para ver as outras na tela, escolha um período menor em Datas.</p>` : '');
}

/* ---------- Período: o mesmo em Saídas e em Gestor ---------- */
const PERIODS = { 1: 'Hoje', 7: '7 dias', 30: '30 dias', 0: 'Tudo', x: 'Datas' };
const range = []; // as duas datas de "Datas", em qualquer ordem
const midnight = v => +new Date(`${v}T00:00`);
const since = () => {
  if (period === '0') return 0;
  if (period === 'x') return midnight([...range].sort()[0]);
  const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (period - 1));
  return +d;
};
const until = () => {
  if (period !== 'x') return Infinity;
  const d = new Date(midnight([...range].sort()[1])); d.setDate(d.getDate() + 1);
  return +d;
};
const periodName = () => period === 'x' ? [...range].sort().map(brDate).join(' a ') : { 1: 'hoje', 7: 'últimos 7 dias', 30: 'últimos 30 dias', 0: 'todo o período' }[period];
const seg = (name, now, opts, label) => `<fieldset class="seg" aria-label="${label}">${opts.map(([k, t]) => `<label><input type="radio" name="${name}" value="${k}" ${now === k ? 'checked' : ''}><span>${t}</span></label>`).join('')}</fieldset>`;
const periodBar = () => seg('period', period, Object.entries(PERIODS).sort((a, b) => (+a[0] || 999) - (+b[0] || 999)), 'Período')
  + (period === 'x' ? `<div class="pair">${['De', 'Até'].map((t, i) => `<label class="f"><span>${t}</span><input type="date" name="range" data-i="${i}" value="${range[i]}"></label>`).join('')}</div>` : '');

/* Test drives que saíram no período, com o tempo inteiro de cada um */
const took = d => (d.end ?? Date.now()) - d.start;
const sum = l => l.reduce((t, d) => t + took(d), 0);
const made = id => S.drives.filter(d => d.start >= since() && d.start < until()
  && (id ? d.userId === id : isBoss() || d.userId === me.id || d.withId === me.id));
const nums = (n, ms, label = 'em test drive') => `<dl class="nums"><div><dt>${label}</dt><dd>${dur(ms)}</dd></div><div><dt>test drives</dt><dd>${n}</dd></div><div><dt>média por saída</dt><dd>${n ? dur(ms / n) : '0 min'}</dd></div></dl>`;
const exportBtn = (id = '') => `<div class="stack"><button class="btn" data-act="export" data-id="${esc(id)}">Baixar planilha</button></div>`;

function historyBody() {
  const l = made();
  if (l.length) return nums(l.length, sum(l)) + exportBtn() + driveGroups(l);
  return S.drives.some(d => isBoss() || d.userId === me.id || d.withId === me.id)
    ? '<div class="empty"><b>Nenhuma saída neste período</b>Escolha um período maior.</div>'
    : '<div class="empty"><b>Nenhuma saída ainda</b>Os test drives registrados aparecem aqui.</div>';
}
const viewHistory = () => head(isBoss() ? 'Saídas' : 'Minhas saídas', isBoss() ? 'Test drives de toda a equipe' : 'Seus test drives, com o termo de cada um')
  + periodBar() + `<div id="period-out">${historyBody()}</div>`;

/* ---------- Gestor ---------- */
/* Só conta a parte do test drive que cai dentro do período */
const within = (d, from, to = Infinity) => Math.max(0, Math.min(d.end ?? Date.now(), to) - Math.max(d.start, from));
function stats() {
  const from = since(), to = until(), list = S.drives.filter(d => (d.end ?? Date.now()) > from && d.start < to);
  const rows = S.cars.map(c => {
    const l = list.filter(d => d.carId === c.id);
    return { c, n: l.length, ms: l.reduce((t, d) => t + within(d, from, to), 0) };
  }).filter(r => r.n || !r.c.archived).sort((a, b) => b.ms - a.ms || byUse(a.c, b.c));
  return { list, rows, total: rows.reduce((t, r) => t + r.ms, 0) };
}
/* Um grupo por vendedor ou por carro, do que tem mais test drives ao que tem menos */
function groupBy(l, key) {
  const m = new Map();
  for (const d of l) { const r = m.get(d[key]) ?? { id: d[key], list: [] }; r.list.push(d); m.set(d[key], r); }
  return [...m.values()].map(r => ({ ...r, n: r.list.length, ms: sum(r.list) })).sort((a, b) => b.n - a.n || b.ms - a.ms);
}
const carName = id => car(id)?.model ?? 'Carro removido';
let board = 'cars';
/* Uma linha com barra. Sem act, é só leitura */
const barRow = (act, id, name, info, value, share) => {
  const tag = act ? 'button' : 'div';
  return `<li><${tag} class="row chart" ${act ? `data-act="${act}" data-id="${esc(id)}"` : ''}><b>${esc(name)}</b><small>${info}</small><span class="side"><b>${value}</b></span><span class="bar" aria-hidden="true">${share ? `<i style="width:${share * 100}%"></i>` : ''}</span></${tag}></li>`;
};
const NO_DRIVES = '<div class="empty"><b>Nenhum test drive neste período</b>Escolha um período maior.</div>';
function sellerBars(l) {
  const rows = groupBy(l, 'userId'), max = Math.max(1, ...rows.map(r => r.n));
  return rows.length ? `<ul class="list">${rows.map(r =>
    barRow('seller', r.id, uname(r.id), `${dur(r.ms)} no total<br>Mais usado: ${esc(carName(groupBy(r.list, 'carId')[0].id))}`, r.n, r.n / max)).join('')}</ul>` : '';
}
function carBars(rows) {
  const max = Math.max(1, ...rows.map(r => r.ms));
  return rows.length ? `<ul class="list">${rows.map(r => barRow('car-report', r.c.id, r.c.model, `${esc(fmtPlate(r.c.plate))}, ${plural(r.n, 'saída', 'saídas')}${openDrive(r.c.id) ? ', na rua agora' : ''}`, dur(r.ms), r.ms / max)).join('')}</ul>`
    : '<div class="empty"><b>Sem carros para mostrar</b>Cadastre a frota em Ajustes.</div>';
}
/* No computador, as saídas ficam aqui dentro; no celular, têm tela própria */
function bossBody() {
  const l = made();
  if (board === 'list' && !desk()) board = 'cars';
  const pick = seg('board', board, [['cars', 'Por carro'], ['sellers', 'Por vendedor'], ...(desk() ? [['list', 'Saídas']] : [])], 'Ver');
  if (board === 'list') return nums(l.length, sum(l)) + pick + (l.length ? exportBtn() + driveGroups(l) : NO_DRIVES);
  if (board === 'sellers') return nums(l.length, sum(l)) + pick + (l.length ? `<h3>Test drives por vendedor<span>${groupBy(l, 'userId').length}</span></h3>${sellerBars(l)}${exportBtn()}` : NO_DRIVES);
  const { list, rows, total } = stats();
  return nums(list.length, total, 'ocupados no total') + pick + '<h3>Tempo ocupado por carro</h3>' + carBars(rows) + (list.length ? exportBtn() : '');
}
/* ---------- Vendedores: as métricas de cada um no período ----------
   Entram todos os vendedores ativos, mesmo sem saídas, e quem mais tiver registrado algo.
   Termos e devoluções só contam desde que o sistema passou a pedir, como nos alertas */
const tracked = d => Demo.on() || d.start >= ALERTS_FROM;
function sellerStats(only) {
  const from = since(), to = Math.min(until(), midnight(today()) + 864e5), l = S.drives.filter(d => d.start >= from && d.start < until());
  const loans = S.loans.filter(x => !x.canceled && x.at >= from && x.at < until());
  const before = period === '0' ? null : S.drives.filter(d => d.start >= from - (to - from) && d.start < from);
  const ids = only ? [only] : [...new Set([...S.users.filter(u => u.active && u.role !== 'gestor').map(u => u.id), ...l.map(d => d.userId), ...loans.map(x => x.userId)])];
  const of = (a, id) => a.filter(d => d.userId === id);
  return ids.map(id => {
    const mine = of(l, id), real = mine.filter(tracked), back = real.filter(d => d.end), all = of(S.drives, id);
    return { id, n: mine.length, ms: sum(mine), before: before && of(before, id).length, loans: of(loans, id).length, top: groupBy(mine, 'carId')[0]?.id,
      signed: [real.filter(d => d.sign).length, real.length], back: [back.filter(d => !canConfirm(d)).length, back.length],
      out: all.find(d => !d.end), last: Math.max(0, ...all.map(d => d.start)) };
  }).sort((a, b) => b.n - a.n || b.ms - a.ms || uname(a.id).localeCompare(uname(b.id)));
}
const ratio = ([a, b]) => !b ? 'Nenhum' : a < b ? `<span class="late">${a} de ${b}</span>` : `${a} de ${b}`;
const versus = r => `${r.before}${r.n === r.before ? '' : ` <small>(${r.n > r.before ? '+' : '−'}${Math.abs(r.n - r.before)})</small>`}`;
/* Gráficos dos vendedores, só com HTML e CSS. Cada um mostra uma medida, com o valor escrito; passar o dedo ou o
   mouse em uma coluna mostra o dia e a quantidade */
const drivesText = n => plural(n, 'test drive', 'test drives');
function colChart(title, cols) {
  const max = Math.max(1, ...cols.map(c => c.n)), every = Math.ceil(cols.length / 7), best = cols.findIndex(c => c.n === max);
  const tip = c => esc(`${c.name ?? c.label}: ${drivesText(c.n)}`);
  return `<section class="graph"><h3>${title}</h3><div class="plot ${cols.length > 14 ? 'many' : ''}" role="img" aria-label="${esc(title)}. ${cols.filter(c => c.n).map(tip).join(', ')}">${cols.map((c, i) =>
    `<span class="col ${i < cols.length / 3 ? 'l' : i >= cols.length * 2 / 3 ? 'r' : ''}" data-tip="${tip(c)}"><span><b>${c.n && (cols.length <= 12 || i === best) ? c.n : ''}</b>${c.n ? `<i style="height:${c.n / max * 82}%"></i>` : ''}</span><small>${i % every ? '' : esc(c.label)}</small></span>`).join('')}</div></section>`;
}
/* Por dia; em períodos longos, por semana ou por mês. Um dia só não tem evolução para mostrar */
function timeChart(l) {
  if (!l.length) return '';
  const from = since() || midnight(localInput(Math.min(...l.map(d => d.start))).slice(0, 10)), to = Math.min(until(), midnight(today()) + 864e5), days = Math.round((to - from) / 864e5);
  if (days < 2) return '';
  const unit = days <= 45 ? 'dia' : days <= 270 ? 'semana' : 'mês', cols = [], t = new Date(from);
  while (+t < to) {
    const a = +t;
    if (unit === 'mês') { t.setDate(1); t.setMonth(t.getMonth() + 1); } else t.setDate(t.getDate() + (unit === 'dia' ? 1 : 7));
    const name = unit === 'mês' ? new Date(a).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }) : unit === 'semana' ? `Semana de ${day(a)}` : day(a);
    cols.push({ n: l.filter(d => d.start >= a && d.start < +t).length, name, label: unit === 'mês' ? name : days <= 7 ? WEEK[new Date(a).getDay()] : day(a) });
  }
  return colChart(`Test drives por ${unit}`, cols);
}
const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
function weekChart(l) {
  const from = since() || Math.min(...l.map(d => d.start)), to = Math.min(until(), Date.now());
  if (!l.length || to - from < 13 * 864e5) return ''; // com uma ou duas semanas, repetiria o gráfico por dia
  return colChart('Dias da semana', [1, 2, 3, 4, 5, 6, 0].map(w => ({ label: WEEK[w], n: l.filter(d => new Date(d.start).getDay() === w).length })));
}
function hourChart(l) {
  if (!l.length) return '';
  const hours = l.map(d => new Date(d.start).getHours()), a = Math.min(8, ...hours), b = Math.max(18, ...hours);
  return colChart('Horários de saída', Array.from({ length: b - a + 1 }, (_, i) => ({ label: `${a + i}h`, name: `Das ${a + i}h às ${a + i + 1}h`, n: hours.filter(h => h === a + i).length })));
}
/* Uma barra por vendedor. bars: [classe, parte de 0 a 1] */
const rankChart = (title, rows, key = [], none = '') => `<section class="graph"><h3>${title}</h3>${key.length ? `<p class="key">${key.map(([c, t]) => `<span><i class="${c}"></i>${t}</span>`).join('')}</p>` : ''}${rows.length ? `<ul>${rows.map(r =>
  `<li><button data-act="seller" data-id="${esc(r.id)}"><b>${esc(uname(r.id))}</b><span>${r.value}</span><span class="hbar ${r.stack ? 'stack-h' : ''}" aria-hidden="true">${r.bars.map(([c, w]) => w ? `<i class="${c}" style="width:${w * 100}%"></i>` : '').join('')}</span></button></li>`).join('')}</ul>` : `<p class="note">${none}</p>`}</section>`;
function sellerCharts(rows, l) {
  if (!l.length) return '';
  const prev = period !== '0', most = Math.max(1, ...rows.flatMap(r => [r.n, r.before ?? 0])), avg = r => r.ms / r.n;
  const busy = rows.filter(r => r.n).sort((a, b) => avg(b) - avg(a)), long = Math.max(1, ...busy.map(avg));
  const owed = rows.map(r => ({ id: r.id, sign: r.signed[1] - r.signed[0], back: r.back[1] - r.back[0] })).filter(r => r.sign + r.back).sort((a, b) => b.sign + b.back - a.sign - a.back);
  const worst = Math.max(1, ...owed.map(r => r.sign + r.back));
  return `<div class="graphs time">${timeChart(l)}${weekChart(l)}${hourChart(l)}</div><div class="graphs">`
    + rankChart('Test drives de cada um', rows.map(r => ({ id: r.id, value: `${r.n}${prev ? ` <small>antes ${r.before}</small>` : ''}`, bars: [['now', r.n / most], ...(prev ? [['prev', r.before / most]] : [])] })), prev ? [['now', 'Este período'], ['prev', 'Período anterior']] : [])
    + rankChart('Tempo médio por saída', busy.map(r => ({ id: r.id, value: dur(avg(r)), bars: [['now', avg(r) / long]] })))
    + rankChart('Pendências', owed.map(r => ({ id: r.id, stack: true, value: `<small>${[r.sign && plural(r.sign, 'termo', 'termos'), r.back && plural(r.back, 'devolução', 'devoluções')].filter(Boolean).join(', ')}</small>`, bars: [['now', r.sign / worst], ['prev', r.back / worst]] })),
      owed.length ? [['now', 'Termo sem assinatura'], ['prev', 'Devolução não confirmada']] : [], 'Nenhuma: todos os termos foram assinados e todas as devoluções, confirmadas.') + '</div>';
}
let pane = 'charts'; // no celular, gráficos ou lista; no computador aparecem os dois
function sellersBody() {
  const rows = sellerStats(), l = made(), max = Math.max(1, ...rows.map(r => r.n)), prev = period !== '0';
  const graphs = sellerCharts(rows, l), pick = desk() || !rows.length ? '' : seg('pane', pane, [['charts', 'Gráficos'], ['list', 'Por vendedor']], 'Ver');
  const top = nums(l.length, sum(l)) + pick;
  if (pick && pane === 'charts') return top + (graphs || NO_DRIVES) + (l.length ? exportBtn() : '');
  if (!rows.length) return top + '<div class="empty"><b>Nenhum vendedor cadastrado</b>Cadastre a equipe em Ajustes.</div>';
  const now = r => r.out ? `<span class="state busy">Na rua com ${esc(carName(r.out.carId))}</span>` : r.last ? `Última saída: ${when(r.last)}` : 'Nenhuma saída ainda';
  const avg = r => r.n ? dur(r.ms / r.n) : '0 min', bar = r => `<span class="bar" aria-hidden="true">${r.n ? `<i style="width:${r.n / max * 100}%"></i>` : ''}</span>`;
  const title = `<h3>Desempenho de cada vendedor<span>${rows.length}</span></h3>`, end = l.length ? exportBtn() : '';
  if (!desk()) return top + title + `<ul class="list">${rows.map(r => `<li><button class="row chart person" data-act="seller" data-id="${esc(r.id)}"><b>${esc(uname(r.id))}</b><small>${now(r)}<br>${dur(r.ms)} no total, média de ${avg(r)}<br>Termos assinados: ${ratio(r.signed)}<br>Devoluções confirmadas: ${ratio(r.back)}${r.loans ? `<br>Comodatos: ${r.loans}` : ''}</small><span class="side"><b>${plural(r.n, 'test drive', 'test drives')}</b></span>${bar(r)}</button></li>`).join('')}</ul>` + end;
  return top + graphs + title + `<div class="metrics"><table><thead><tr><th scope="col">Vendedor</th><th scope="col">Test drives</th>${prev ? '<th scope="col">Período anterior</th>' : ''}<th scope="col">Tempo total</th><th scope="col">Média por saída</th><th scope="col">Carro mais usado</th><th scope="col">Termos assinados</th><th scope="col">Devoluções confirmadas</th><th scope="col">Comodatos</th></tr></thead><tbody>${rows.map(r =>
    `<tr><th scope="row"><button data-act="seller" data-id="${esc(r.id)}">${esc(uname(r.id))}</button><small>${now(r)}</small></th><td><b>${r.n}</b>${bar(r)}</td>${prev ? `<td>${versus(r)}</td>` : ''}<td>${dur(r.ms)}</td><td>${avg(r)}</td><td>${r.top ? esc(carName(r.top)) : 'Nenhum'}</td><td>${ratio(r.signed)}</td><td>${ratio(r.back)}</td><td>${r.loans}</td></tr>`).join('')}</tbody></table></div>` + end;
}
const viewSellers = () => head('Vendedores', 'Toque em um vendedor para ver o histórico dele') + periodBar() + `<div id="period-out">${sellersBody()}</div>`;

const NO_ALERT = '<p class="note" style="margin:0 .25rem">Nenhum alerta aberto.</p>';
function viewBoss() {
  const { open, past } = alerts(), cars = S.cars.filter(c => !c.archived);
  const list = l => `<ul class="list">${l.map(alertRow).join('')}</ul>`;
  const now = `<h3>Alertas<span>${open.length}</span></h3>${open.length ? list(open.slice(0, 3)) : NO_ALERT}`;
  if (desk()) return head('Gestor', `${plural(cars.filter(isFree).length, 'carro disponível', 'carros disponíveis')} agora`)
    + `<div class="board"><section>${cars.length ? carLists('') + loansEnded() : '<div class="empty"><b>Nenhum carro cadastrado</b>Cadastre a frota em Ajustes.</div>'}</section>
    <section><h3>Alertas<span>${open.length}</span></h3>${open.length ? list(open) : NO_ALERT}${past.length ? `<h3>Já resolvidos<span>${past.length}</span></h3>${list(past.slice(0, 15))}` : ''}</section>
    <section>${usage()}</section></div>`;
  /* No celular, só o resumo; o resto fica a um toque */
  const day1 = S.drives.filter(d => d.start >= midnight(today())), link = (id, name, info) => `<li><button class="row" data-act="tab" data-id="${id}"><b>${name}</b><small>${info}</small></button></li>`;
  return head('Gestor', `${plural(cars.filter(isFree).length, 'carro disponível', 'carros disponíveis')} agora`) + now
    + (past.length || open.length > 3 ? `<div class="stack"><button class="btn" data-act="alerts">${open.length > 3 ? `Ver os ${open.length} alertas` : 'Ver alertas resolvidos'}</button></div>` : '')
    + '<h3>Hoje</h3>' + nums(day1.length, sum(day1))
    + `<h3>Mais</h3><ul class="list">${link('vendedores', 'Vendedores', 'Test drives, termos e devoluções de cada um')}${link('historico', 'Saídas', 'Test drives de toda a equipe')}${link('uso', 'Uso da frota', 'Tempo por carro e por vendedor')}${link('ajustes', 'Ajustes', 'Carros, QR Codes e equipe')}</ul>`;
}
const usage = () => periodBar() + `<div id="period-out">${bossBody()}</div>`;
const viewUse = () => head('Uso da frota', 'Tempo por carro e por vendedor') + usage();

/* ---------- Alertas do gestor ----------
   Cada alerta nasce do próprio registro (devolução, termo ou comodato) e some se a causa for corrigida.
   Em S.alerts fica só o que o gestor fez: quem assumiu, quem resolveu, quando e o que foi feito. */
const FUEL = { reserva: 'Reserva', quarto: '1/4', meio: '1/2', tres: '3/4', cheio: 'Cheio' };
const ALERT = { issue: 'Problema no carro', fuel: 'Combustível baixo', auto: 'Devolução não confirmada', sign: 'Saída sem termo assinado', near: 'Comodato perto do fim', late: 'Comodato atrasado' };
const ALERTS_FROM = +new Date('2026-12-30T00:00'); // antes disto não se registrava combustível: não vira alerta
const canConfirm = d => d.auto && !d.fuel && (Demo.on() || d.start >= ALERTS_FROM);
function causes(s = S) {
  const out = [], add = (id, kind, x, info, at, by = x.userId) => out.push({ id, kind, carId: x.carId, ref: x.id, info, by, at });
  for (const d of s.drives) {
    if (!Demo.on() && d.start < ALERTS_FROM) continue;
    if (d.fuel === 'reserva' || d.fuel === 'quarto') add(`f${d.id}`, 'fuel', d, d.fuel === 'reserva' ? 'Voltou na reserva' : 'Voltou com 1/4 do tanque', d.checkAt, d.checkBy);
    if (d.issue) add(`p${d.id}`, 'issue', d, d.issue, d.checkAt, d.checkBy);
    if (canConfirm(d)) add(`a${d.id}`, 'auto', d, 'O tempo acabou e o carro foi liberado sem ninguém confirmar a volta', d.end);
    if (!d.sign) add(`s${d.id}${d.terms?.length || ''}`, 'sign', d, 'Falta a assinatura do cliente no termo', d.start);
  }
  /* A data entra no código: se o comodato for prorrogado, o próximo prazo avisa de novo */
  for (const l of s.loans) {
    if (l.end || !started(l)) continue;
    const at = midnight(l.to), info = `Recebimento previsto para ${brDate(l.to)}`, key = l.id + l.to.replace(/-/g, '');
    if (expired(l.to)) add(`l${key}`, 'late', l, info, at + 864e5);
    else if (at - 864e5 <= Date.now()) add(`n${key}`, 'near', l, info, Math.max(at - 864e5, l.at));
  }
  return out;
}
function alerts() {
  const now = causes(), seen = new Map(S.alerts.map(a => [a.id, a])), live = new Set(now.map(a => a.id));
  return { open: now.filter(a => !seen.get(a.id)?.doneAt).map(a => ({ ...seen.get(a.id), ...a })).sort((a, b) => b.at - a.at),
    past: S.alerts.filter(a => a.doneAt || !live.has(a.id)).sort((a, b) => (b.doneAt || b.takenAt) - (a.doneAt || a.takenAt)) };
}
const alertRow = a => `<li><button class="row" data-act="alert" data-id="${esc(a.id)}"><b>${ALERT[a.kind]}</b><small>${esc(carName(a.carId))}<br>${esc(a.info)}</small>
  <span class="side">${a.doneAt ? '<span class="state ok">Resolvido</span>' : a.takenBy ? `<span class="state busy">Com ${esc(uname(a.takenBy).split(' ')[0])}</span>` : '<span class="state late">Aberto</span>'}<br><small>${when(a.doneAt || a.at)}</small></span></button></li>`;
function sheetAlerts() {
  if (!isBoss()) return;
  const { open, past } = alerts(), sec = (t, l) => l.length ? `<h3>${t}<span>${l.length}</span></h3><ul class="list">${l.map(alertRow).join('')}</ul>` : '';
  sheet.open('Alertas', sec('Abertos', open) + sec('Já resolvidos', past.slice(0, 100)) || '<p class="note">Nenhum alerta.</p>');
}
function sheetAlert(id) {
  if (!isBoss()) return;
  const { open, past } = alerts(), now = open.find(x => x.id === id), a = now ?? past.find(x => x.id === id);
  if (!a) return sheet.open('Alerta encerrado', '<p>A situação já foi corrigida.</p>');
  const c = car(a.carId), loan = a.kind === 'near' || a.kind === 'late', is = `data-id="${esc(id)}"`;
  sheet.open(ALERT[a.kind], facts({
    Carro: esc(carName(a.carId)), ...(c && { Placa: esc(fmtPlate(c.plate)) }), 'O que houve': esc(a.info), [loan || a.kind === 'auto' ? 'Vendedor' : 'Registrado por']: esc(uname(a.by)), Desde: when(a.at),
    ...(a.takenBy && { 'Assumido por': `${esc(uname(a.takenBy))}, ${when(a.takenAt)}` }),
    ...(a.doneAt ? { 'Resolvido por': `${esc(uname(a.doneBy))}, ${when(a.doneAt)}` } : !now && { Situação: 'Corrigida no registro' }), ...(a.note && { 'O que foi feito': esc(a.note) })
  }) + (now ? `<form data-form="alert" ${is}><label class="f"><span>O que foi feito (opcional)</span><input name="note" maxlength="200" autocomplete="off"></label>
    <p class="err" role="alert"></p><button class="btn main">Marcar como resolvido</button></form>` : '')
    + `<div class="stack">${now && !a.takenBy ? `<button class="btn" data-act="alert-take" ${is}>Assumir: vou cuidar disto</button>` : ''}<button class="btn" data-act="${loan ? 'loan' : 'drive'}" data-id="${esc(a.ref)}">${loan ? 'Ver comodato' : 'Ver saída'}</button></div>`);
}
/* Anota no alerta o que o gestor fez. O primeiro gesto cria o registro, com a cópia do que aconteceu */
const handle = (id, fn) => change(s => {
  if (!isBoss()) return 'Só o gestor cuida dos alertas.';
  let a = s.alerts.find(x => x.id === id);
  if (!a) {
    const c = causes(s).find(x => x.id === id);
    if (!c) return 'A situação já foi corrigida.';
    s.alerts.push(a = { ...c, takenBy: null, takenAt: null, doneBy: null, doneAt: null, note: '' });
  }
  if (a.doneAt) return `Este alerta já foi resolvido por ${uname(a.doneBy)}.`;
  return fn(a);
});
/* Troca só o resultado: refazer a tela fecharia o calendário que a pessoa está usando */
const showPeriod = () => { $('#period-out').innerHTML = tab === 'historico' ? historyBody() : tab === 'vendedores' ? sellersBody() : bossBody(); };

/* Histórico completo de um vendedor no período */
function sheetSeller(id) {
  if (!isBoss()) return;
  const l = made(id), ms = sum(l), cars = groupBy(l, 'carId'), max = Math.max(1, ...cars.map(r => r.n)), [r] = sellerStats(id);
  sheet.open(uname(id), facts({ Período: periodName(), 'Test drives': l.length, ...(r.before !== null && { 'Período anterior': versus(r) }), 'Tempo total': dur(ms), 'Média por saída': l.length ? dur(ms / l.length) : '0 min',
    'Termos assinados': ratio(r.signed), 'Devoluções confirmadas': ratio(r.back), Comodatos: r.loans })
    + (l.length ? exportBtn(id) + `<div class="graphs one">${timeChart(l)}${hourChart(l)}</div><h3>Carros que mais usou<span>${cars.length}</span></h3><ul class="list">${cars.map(r => barRow('', '', carName(r.id), dur(r.ms), r.n, r.n / max)).join('')}</ul>` + driveGroups(l) : '<p class="note">Nenhum test drive neste período.</p>'));
}

/* ---------- Planilha ---------- */
/* Só entram os test drives já encerrados: antes disso não há tempo realizado */
const exportList = id => made(id).filter(d => d.end).sort((a, b) => a.start - b.start);
const minutes = ms => Math.round(ms / 60e3);
function sheetExport(id) {
  if (id && !isBoss()) return;
  const n = exportList(id).length;
  sheet.open('Baixar planilha', `<p>${plural(n, 'test drive encerrado', 'test drives encerrados')}${id ? `, de ${esc(uname(id))}` : ''}: ${periodName()}.</p>${n ? `
    <p style="margin-top:1rem"><b>Você quer o número da CNH dos clientes na planilha?</b></p>
    <p class="note" style="margin-top:.3rem">É um dado pessoal. Inclua só se for usar e guarde o arquivo em local seguro.</p>
    <p class="err" role="alert"></p><div class="stack pair"><button class="btn" data-act="export-ok" data-id="${esc(id)}" data-cnh="1">Sim</button><button class="btn main" data-act="export-ok" data-id="${esc(id)}">Não</button></div>`
    : '<p class="note" style="margin-top:.7rem">Quem está na rua entra na planilha depois da devolução.</p>'}`);
}
function buildSheets(l, cnh) {
  const sellers = groupBy(l, 'userId');
  return Planilha.build([
    { name: 'Test drives', cols: [12, 32, 24, 26, 11, 16, ...(cnh ? [16] : [])], rows: [
      ['Dia', 'Cliente', 'Vendedor', 'Carro', 'Placa', 'Tempo (minutos)', ...(cnh ? ['Nº da CNH'] : [])],
      ...l.map(d => [{ day: localInput(d.start).slice(0, 10) }, d.client, uname(d.userId), carName(d.carId), fmtPlate(car(d.carId)?.plate ?? ''), minutes(took(d)), ...(cnh ? [d.cnhNum || 'Não informado'] : [])])] },
    { name: 'Por vendedor', cols: [24, 13, 22, 16, 26], rows: [
      ['Vendedor', 'Test drives', 'Tempo total (minutos)', 'Média (minutos)', 'Carro mais usado'],
      ...sellers.map(r => [uname(r.id), r.n, minutes(r.ms), minutes(r.ms / r.n), carName(groupBy(r.list, 'carId')[0].id)])] },
    { name: 'Vendedor e carro', cols: [24, 26, 13, 22], rows: [
      ['Vendedor', 'Carro', 'Test drives', 'Tempo total (minutos)'],
      ...sellers.flatMap(r => groupBy(r.list, 'carId').map(c => [uname(r.id), carName(c.id), c.n, minutes(c.ms)]))] }
  ]);
}

function viewSettings() {
  const cars = S.cars.filter(c => !c.archived).sort(byUse), users = S.users.filter(u => u.active).sort(byName);
  return head('Ajustes', 'Frota, equipe e cópia dos dados')
    + `<div class="cols"><section><h3>Carros<span>${cars.length}</span></h3>${cars.length ? `<ul class="list cards">${cars.map(c => `<li><button class="row" data-act="edit-car" data-id="${esc(c.id)}"><b>${esc(c.model)}</b><small>${esc(c.color || 'Sem cor informada')}<br>${c.chassis ? `Chassi ${esc(c.chassis)}` : 'Falta o chassi'}${c.year ? '' : `${c.chassis ? '<br>Falta' : ' e'} o ano/modelo`}${Documento.has(c) ? '' : '<br><span class="late">Falta o documento</span>'}</small><span class="side">${plate(c.plate)}</span></button></li>`).join('')}</ul>` : ''}
    <div class="stack"><button class="btn main" data-act="edit-car">Cadastrar carro</button><button class="btn" data-act="car-list">Cadastrar por lista</button>${cars.length ? '<button class="btn" data-act="docs">Documentos dos carros</button><button class="btn" data-act="print-all">Imprimir todos os QR Codes</button>' : ''}</div>
    </section><section><h3>Contrato de comodato</h3><ul class="list"><li><button class="row" data-act="firm"><b>Gestor que assina pela Kurumá</b><small>${S.firm ? `${esc(S.firm.signer)}<br>CPF ${esc(fmtDoc(S.firm.signerDoc))}` : '<span class="late">Falta informar o nome e o CPF</span>'}</small></button></li></ul>
    <h3>Equipe<span>${users.length}</span></h3><ul class="list">${users.map(u => `<li><button class="row" data-act="edit-user" data-id="${esc(u.id)}"><b>${esc(u.name)}</b><small>${ROLES[u.role]}${u.pin ? '' : ', ainda não criou o PIN'}</small></button></li>`).join('')}</ul>
    <div class="stack"><button class="btn main" data-act="edit-user">Cadastrar pessoa</button></div></section><section>
    ${Demo.on() ? `<h3>Modo teste</h3><p class="note" style="margin:0 .25rem">Todos os aparelhos no modo teste veem os mesmos carros e registros. O nome, o CPF e a CNH do cliente que você digitar não vão para os outros aparelhos: eles veem um cliente fictício. Antes de cada apresentação, comece de novo: o cenário volta com horários atuais, para todos. Ao sair, voltam os dados deste aparelho.</p>
    <div class="stack">${DEMO_OUT}</div>` : `${Equipe.on() ? '' : `<h3>Modo teste</h3><p class="note" style="margin:0 .25rem">Cenário fictício pronto para apresentar o sistema. Os dados deste aparelho ficam guardados e voltam quando você sair.</p>
    <div class="stack"><button class="btn" data-act="demo">Abrir modo teste</button></div>`}
    <h3>Simulação em equipe</h3>${Equipe.on() ? `<p class="note" style="margin:0 .25rem">Este aparelho mostra os mesmos carros e registros dos outros aparelhos conectados. A CNH, a assinatura e o termo assinado ficam só no aparelho em que foram feitos. O documento do carro vai para o banco da equipe.</p>
    <div class="stack">${TEAM_OUT}</div>` : `<p class="note" style="margin:0 .25rem">Para testar com vários aparelhos ao mesmo tempo, só com dados fictícios. O que já está neste aparelho não é enviado e volta quando você sair.</p>
    <div class="stack"><button class="btn" data-act="team">Entrar na simulação</button></div>`}
    <h3>Cópia dos dados</h3>${Equipe.on() ? `<p class="note" style="margin:0 .25rem">Os registros da simulação ficam no banco da equipe. A cópia não leva as CNHs nem os termos assinados.</p>
    <div class="stack"><button class="btn" data-act="backup">Baixar cópia</button></div>` : `<p class="note" style="margin:0 .25rem">Tudo fica guardado só neste aparelho. Limpar os dados do navegador apaga os registros, então baixe uma cópia com frequência. A cópia não leva as CNHs, os termos assinados nem os documentos dos carros: para tê-los fora daqui, envie ou baixe cada um.</p>
    <div class="stack pair"><button class="btn" data-act="backup">Baixar cópia</button><button class="btn" data-act="restore">Restaurar cópia</button></div>`}`}
    <p class="note" style="margin:1.4rem .25rem 0">Versão ${VERSION} do sistema</p></section></div>`;
}

/* ---------- Painéis ---------- */
const facts = o => `<dl class="facts">${Object.entries(o).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

const cnhFields = (d = {}, note = 'O sistema lê a CNH e preenche os dados. Se preferir, digite abaixo.') => `<div class="pair cnh-pick"><label class="btn main">Fotografar CNH<input name="shot" type="file" accept="image/*" capture="environment"></label>
  <label class="btn">Galeria ou PDF<input name="file" type="file" accept="image/*,application/pdf"></label></div>
  ${Demo.on() ? '<button type="button" class="btn" style="margin-top:.65rem" data-act="demo-cnh">Usar CNH fictícia</button>' : ''}<p class="note cnh-msg" role="status">${d.file ? 'Já existe uma CNH anexada. Escolha outra só se quiser trocar.' : note}</p><div class="cnh-prev"></div>
  <label class="f"><span>Nome do cliente, como na CNH</span><input name="client" required maxlength="80" autocomplete="off" autocapitalize="words" value="${esc(d.client)}"></label>
  <div class="pair"><label class="f"><span>Nº da habilitação</span><input name="cnhNum" required inputmode="numeric" maxlength="14" autocomplete="off" value="${esc(d.cnhNum)}"></label>
  <label class="f"><span>Validade</span><input name="cnhVal" type="date" required value="${esc(d.cnhVal)}"></label></div>`;
/* Como o carro voltou: um toque no combustível; o problema só abre se houver */
const checkFields = () => `<fieldset><legend>Combustível na volta</legend><div class="seg">${Object.entries(FUEL).map(([k, t]) => `<label><input type="radio" name="fuel" value="${k}"><span>${t}</span></label>`).join('')}</div></fieldset>
  <details class="issue"><summary>Teve algum problema?</summary><label class="f"><span>O que aconteceu</span><textarea name="issue" rows="3" maxlength="300" autocomplete="off" placeholder="Exemplo: risco na porta direita"></textarea></label></details>`;
/* Baixa o leitor enquanto a pessoa abre a câmera e libera a memória ao fechar */
const openCnhSheet = (title, html) => { sheet.open(title, html, Leitor.stop); Leitor.warm().catch(console.error); };

function readCnh(f, at) {
  const client = f.client.value.trim(), cnhNum = f.cnhNum.value.replace(/\D/g, ''), cnhVal = f.cnhVal.value;
  if (cnhVal && expired(cnhVal, at)) throw new Error(`CNH vencida. Venceu em ${brDate(cnhVal)}.`);
  if (!client) throw new Error('Informe o nome do cliente.');
  if (cnhNum.length !== 11) throw new Error('O número da habilitação tem 11 dígitos. Confira o Nº de Registro na CNH.');
  if (!/^\d{4}-\d\d-\d\d$/.test(cnhVal)) throw new Error('Informe a validade da CNH.');  return { client, cnhNum, cnhVal };
}

/* old é o comodato que está sendo alterado: o que já valia nele não é recusado por ter ficado no passado */
function readLoan(f, old) {
  const cnh = readCnh(f, old?.at ?? Date.now()), from = old && started(old) ? old.from : f.from.value, to = f.to.value, date = /^\d{4}-\d\d-\d\d$/;
  const doc = onlyNumbers(f.doc.value), phone = onlyNumbers(f.phone.value), rep = f.rep.value.trim(), repDoc = onlyNumbers(f.repDoc.value);
  if (!Leitor.validDoc(doc)) throw new Error('Confira o CPF ou CNPJ do cliente. O número não é válido.');
  if (!/^\d{10,11}$/.test(phone)) throw new Error('Informe o telefone com DDD.');
  if (doc.length === 14 && !rep) throw new Error('Informe quem representa a empresa.');
  if ((rep || repDoc) && !(rep && repDoc.length === 11 && Leitor.validDoc(repDoc))) throw new Error('Confira o nome e o CPF do representante.');
  if (!date.test(from)) throw new Error('Informe a data de entrega ao cliente.');
  if (!date.test(to)) throw new Error('Informe a data de recebimento do carro.');
  if (expired(from) && from !== old?.from) throw new Error('A entrega não pode estar no passado.');
  if (to < from) throw new Error('O recebimento não pode ser antes da entrega.');
  if (expired(to) && to !== old?.to) throw new Error('O recebimento não pode estar no passado.');
  if (cnh.cnhVal < from) throw new Error(`A CNH vence em ${brDate(cnh.cnhVal)}, antes da entrega do carro.`);
  return { ...cnh, doc, phone, rep, repDoc, address: f.address.value.trim(), from, to };
}

function sheetDrive(id, back) {
  const d = S.drives.find(x => x.id === id), c = car(d.carId);
  if (!canReturn(d)) return;
  sheet.open(d.client, facts({
    Vendedor: esc(uname(d.userId)), ...(d.withId !== d.userId && { 'Quem acompanhou': esc(uname(d.withId)) }), Carro: esc(c?.model ?? 'Carro removido'), Placa: esc(c ? fmtPlate(c.plate) : ''), 'Nº da habilitação': esc(d.cnhNum || 'Não informado'),
    Validade: d.cnhVal ? d.cnhVal.split('-').reverse().join('/') : 'Não informada', 'CNH anexada': d.file ? 'Sim' : 'Não',
    Saída: when(d.start), Devolução: d.end ? when(d.end) + (d.auto ? ', pelo sistema' : '') : 'Em test drive', [d.end ? 'Tempo realizado' : 'Tempo na rua']: dur(took(d)),
    ...(d.fuel && { 'Combustível na volta': FUEL[d.fuel] }), ...(d.issue && { Problema: esc(d.issue) }),
    'Assinatura do cliente': d.sign ? when(d.terms.find(t => t.k === d.sign).at) : '<span class="late">Pendente</span>'
  }) + `<div class="stack">${d.sign ? `<button class="btn main" data-act="term" data-id="${esc(id)}">Abrir termo assinado</button>`
    : `${d.cnhNum ? `<button class="btn main" data-act="sign" data-id="${esc(id)}">Colher assinatura</button>` : ''}<button class="btn" data-act="term" data-id="${esc(id)}">Gerar termo sem assinatura</button>`}
    ${(d.terms ?? []).filter(t => t.k !== d.sign).map(t => `<button class="btn" data-act="term-old" data-id="${esc(t.k)}">Termo anterior, de ${when(t.at)}</button>`).join('')}
    <button class="btn" data-act="edit-cnh" data-id="${esc(id)}">Corrigir dados ou CNH</button>${back ? `<button class="btn" data-act="${back[0]}" data-id="${esc(back[1])}">Voltar ao ${back[0] === 'alert' ? 'alerta' : 'histórico'}</button>` : ''}</div><p class="err" role="alert"></p>
    ${canConfirm(d) ? `<h3>O carro já voltou?</h3><p class="note" style="margin:0 .25rem 1rem">O tempo acabou e o sistema encerrou sozinho. Confirme como o carro voltou.</p>
    <form data-form="return" data-id="${esc(id)}">${checkFields()}<p class="err" role="alert"></p><button class="btn main">Confirmar devolução</button></form>` : ''}`);
}

const sheetCnh = id => { const d = S.drives.find(x => x.id === id); openCnhSheet('Dados da CNH', `<form data-form="cnh" data-id="${esc(id)}">${cnhFields(d)}
  ${d.sign ? '<p class="note" style="margin-bottom:1rem">Se algo mudar, o cliente precisa assinar de novo. O termo já assinado continua guardado.</p>' : ''}
  <p class="err" role="alert"></p><button class="btn main">Salvar</button></form>`); };

/* O que vai escrito no formulário */
const termData = d => { const c = car(d.carId); return { seller: uname(d.userId), client: d.client, cnhNum: d.cnhNum, cnhVal: d.cnhVal, model: c?.model, color: c?.color, plate: c && fmtPlate(c.plate), start: d.start, until: d.end ?? d.due }; };

async function makeTerm(data, cnh) {
  const [lib, logo] = await Promise.all([pdfLib(), termLogo()]).catch(() => { throw new Error('O gerador de PDF precisa de internet na primeira vez. Conecte e tente de novo.'); });
  return new File([await Termo.build(lib, data, logo, cnh)], `termo-${slug(data.client) || 'cliente'}-${(data.plate ?? '').replace('-', '')}.pdf`, { type: 'application/pdf' });
}
async function buildTerm(id) {
  const d = S.drives.find(x => x.id === id), saved = d.file ? await CNH.get(id) : null;
  return { attached: !!saved, file: await makeTerm(termData(d), saved) };
}
/* O termo assinado é gerado uma vez, com os dados do momento da assinatura, e nunca é refeito */
async function signedTerm(k) {
  const ready = await CNH.get(`${k}.pdf`);
  if (ready) return new File([ready.bytes], ready.name, { type: 'application/pdf' });
  const s = await CNH.get(k);
  if (!s && Demo.on() && /^demo/.test(k)) throw new Error('Esta saída já veio pronta no modo teste, sem o termo. Registre uma nova saída para mostrar o termo assinado.');
  if (!s) throw new Error('Este termo assinado não está neste aparelho. Ele fica no aparelho em que o cliente assinou.');
  const file = await makeTerm({ ...s.data, sign: s }, await CNH.get(k.split('.')[0]));
  await CNH.put(`${k}.pdf`, { type: file.type, name: file.name, bytes: await file.arrayBuffer() });
  return file;
}
/* Mostra o termo ao cliente e pede a assinatura. data são os dados que ele está assinando */
function askSign(data) {
  const date = v => v.split('-').reverse().join('/');
  return Assinatura.ask(facts({ Cliente: esc(data.client), 'Nº da habilitação': esc(data.cnhNum), Validade: date(data.cnhVal), Veículo: esc(data.model ?? 'Carro removido'), Placa: esc(data.plate ?? ''), Percurso: `${when(data.start)} até ${when(data.until)}` })
    + '<h3>Termo de responsabilidade</h3>' + Termo.words.map(t => `<p>${esc(t)}</p>`).join(''));
}
/* Pede ao navegador para não descartar os dados quando faltar espaço */
const keep = () => navigator.storage?.persist?.().catch(() => {});

/* Gera primeiro e só depois mostra os botões: o celular exige um toque direto para compartilhar */
function pdfButtons(file) {
  const add = (label, main, fn) => {
    const b = document.createElement('button');
    b.className = main ? 'btn main' : 'btn'; b.textContent = label; b.onclick = fn;
    $('#term-go').append(b);
  };
  const share = !!navigator.canShare?.({ files: [file] });
  if (share) add('Enviar ou imprimir', true, () => navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') sheetErr('Não foi possível abrir o envio. Use Baixar PDF.'); }));
  add('Baixar PDF', !share, () => saveFile(file.name, file));
}
async function sheetTerm(id, fresh, k) {
  const d = S.drives.find(x => x.id === id); k ??= d.sign;
  if (!canReturn(d)) return;
  let live = true;
  sheet.open('Termo de test drive', `<p>${fresh ? 'Saída registrada. ' : ''}<span id="term" role="status">Preparando o PDF…</span></p><p class="err" role="alert"></p><div class="stack" id="term-go"></div>`, () => { live = false; });
  try {
    const { file, attached } = k ? { file: await signedTerm(k) } : await buildTerm(id);
    if (!live) return;
    $('#term').textContent = k ? 'O termo assinado pelo cliente está guardado neste aparelho.' : attached ? 'O PDF está pronto, com os dados e a CNH do cliente.' : 'O PDF está pronto, mas sem a CNH, que não está neste aparelho.';
    pdfButtons(file);
  } catch (e) {
    console.error(e);
    if (!live) return;
    $('#term').textContent = '';
    sheetErr(e.message || 'Não foi possível gerar o PDF.');
    $('#term-go').innerHTML = `<button class="btn main" data-act="${k ? 'term-old' : 'term'}" data-id="${esc(k || id)}">Tentar de novo</button>`;
  }
}

function sheetCar(id) {
  closeDue(S);
  const c = car(id);
  if (!c || c.archived) return sheet.open('Carro não encontrado', '<p>Este carro saiu da frota de test drive.</p>');
  const d = openDrive(id);
  const extra = isBoss() ? `<div class="stack pair"><button class="btn" data-act="qr" data-id="${esc(id)}">Gerar QR Code</button><button class="btn" data-act="edit-car" data-id="${esc(id)}">Editar carro</button></div>` : '';
  if (d) {
    const ret = canReturn(d) ? `<form data-form="return" data-id="${esc(d.id)}">
        ${isBoss() ? `<label class="f"><span>Horário da devolução</span><input type="datetime-local" name="end" value="${localInput(Date.now())}" min="${localInput(d.start)}" required></label>` : ''}${checkFields()}
        <p class="err" role="alert"></p><button class="btn main">Devolver carro</button></form><div class="stack"><button class="btn" data-act="drive" data-id="${esc(d.id)}">Termo e CNH</button></div>`
      : `<p class="note">Só ${esc(uname(d.userId))}, quem acompanha ou o gestor podem devolver este carro.</p>`;
    return sheet.open(c.model, tag(c) + facts({
      Situação: '<span class="busy">Em test drive</span>',
      Vendedor: esc(uname(d.userId)), ...(d.withId !== d.userId && { 'Quem acompanha': esc(uname(d.withId)) }),
      ...(canReturn(d) && { Cliente: esc(d.client) }), Saída: when(d.start), 'Volta prevista': when(d.due), 'Tempo na rua': dur(Date.now() - d.start)
    }) + ret + extra);
  }
  const l = openLoan(id);
  if (l && (started(l) || mode === 'loan')) return sheetLoan(l.id);
  if (c.blocked) {
    const h = c.hold ?? {};
    return sheet.open(c.model, tag(c) + facts({
      Situação: holdName(c), ...(isBoss() && h.who && { 'Com quem está': esc(h.who) }),
      ...(h.since && { Desde: when(h.since) }), ...(h.until && { 'Volta prevista': brDate(h.until) })
    }) + '<p style="margin:1rem 0">Este carro está indisponível para test drive.</p>'
      + (isBoss() ? `<div class="stack"><button class="btn main" data-act="unblock" data-id="${esc(id)}">Liberar carro</button><button class="btn" data-act="hold" data-id="${esc(id)}">Informar motivo ou volta</button></div>` : '') + extra);
  }

  if (mode === 'loan') return sheetLoanForm(id);
  /* No computador, o gestor cuida do carro; a saída é feita no celular */
  if (desk()) return sheet.open(c.model, tag(c) + facts({ Situação: '<span class="ok">Disponível</span>', ...(c.color && { Cor: esc(c.color) }), ...(l && { 'Comodato agendado': brDate(l.from) }) })
    + `<p class="err" role="alert"></p><div class="stack">${offBtn(id, true)}<button class="btn" data-act="${l ? 'loan' : 'loan-new'}" data-id="${esc(l ? l.id : id)}">${l ? 'Ver comodato' : 'Registrar comodato'}</button></div>` + extra);
  const team = S.users.filter(u => u.active).sort(byName);
  openCnhSheet(c.model, `${tag(c)}${l ? `<p class="note" style="margin-top:.8rem">Este carro vai para comodato em ${brDate(l.from)}.</p>` : ''}${isBoss() ? `<div class="stack">${offBtn(id)}<p class="err" role="alert"></p></div><h3>Novo test drive</h3>` : ''}<form data-form="start" data-id="${esc(id)}" novalidate style="margin-top:1rem">
    ${cnhFields()}
    <label class="f"><span>Quem acompanha</span><select name="withId">${team.map(u => `<option value="${esc(u.id)}" ${u.id === me.id ? 'selected' : ''}>${esc(u.name)}${u.id === me.id ? ' (eu)' : ''}, ${ROLES[u.role].toLowerCase()}</option>`).join('')}</select></label>
    <fieldset><legend>Volta em</legend><div class="seg">${[15, 30, 45, 60].map(m => `<label><input type="radio" name="min" value="${m}" ${m === 30 ? 'checked' : ''}><span>${m} min</span></label>`).join('')}</div></fieldset>
    <label class="check auto"><input type="checkbox" name="cnh" tabindex="-1" aria-disabled="true"><span role="status">CNH dentro da validade: marcado automaticamente pela data</span></label>
    <p class="err" role="alert"></p><button class="btn main">Ir para a assinatura do cliente</button></form>${extra}`);
}

/* Novo comodato, ou alteração de um aberto. Depois da entrega, a data dela não muda mais */
function sheetLoanForm(carId, l) {
  const c = car(carId);
  openCnhSheet(l ? 'Alterar comodato' : 'Novo comodato', `<p style="margin-bottom:.6rem"><b>${esc(c.model)}</b></p>${tag(c)}
    <form data-form="${l ? 'loan-edit' : 'loan'}" data-id="${esc(l ? l.id : carId)}" novalidate>
    ${cnhFields(l, 'O sistema lê a CNH e preenche os dados do contrato. A foto não fica guardada.')}
    <div class="pair"><label class="f"><span>CPF ou CNPJ</span><input name="doc" required inputmode="numeric" maxlength="18" autocomplete="off" value="${esc(fmtDoc(l?.doc ?? ''))}"></label>
    <label class="f"><span>Telefone</span><input name="phone" type="tel" required maxlength="16" autocomplete="off" placeholder="(27) 99999-9999" value="${esc(fmtPhone(l?.phone ?? ''))}"></label></div>
    <label class="f"><span>Endereço no contrato</span><input name="address" required maxlength="120" autocomplete="off" value="${esc(l?.address ?? Contrato.ADDRESS)}"></label>
    <div class="pair"><label class="f"><span>Representante, se for outra pessoa</span><input name="rep" maxlength="80" autocomplete="off" autocapitalize="words" value="${esc(l?.rep)}"></label>
    <label class="f"><span>CPF do representante</span><input name="repDoc" inputmode="numeric" maxlength="14" autocomplete="off" value="${esc(fmtDoc(l?.repDoc ?? ''))}"></label></div>
    <div class="pair"><label class="f"><span>Entrega ao cliente</span><input name="from" type="date" required value="${esc(l?.from ?? today())}" ${l && started(l) ? 'disabled' : ''}></label>
    <label class="f"><span>Recebimento do carro</span><input name="to" type="date" required value="${esc(l?.to)}"></label></div>
    <p class="note" style="margin-bottom:1rem">Do dia da entrega até alguém registrar o recebimento, o carro fica indisponível para test drive.</p>
    <p class="err" role="alert"></p><button class="btn main">${l ? 'Salvar' : 'Registrar comodato'}</button></form>`);
}

function sheetLoan(id) {
  const l = S.loans.find(x => x.id === id), c = car(l.carId), on = !l.end && started(l), mine = canReturn(l);
  sheet.open(c?.model ?? 'Carro removido', (c ? tag(c) : '') + facts({
    Situação: l.end ? 'Comodato encerrado' : on ? 'Em comodato' : 'Comodato agendado', ...(mine && { Cliente: esc(l.client), ...(l.doc && { [l.doc.length === 14 ? 'CNPJ' : 'CPF']: esc(fmtDoc(l.doc)), Telefone: esc(fmtPhone(l.phone)) }) }), Vendedor: esc(uname(l.userId)),
    'Entrega ao cliente': brDate(l.from), 'Recebimento previsto': !l.end && expired(l.to) ? `<span class="late">${brDate(l.to)}</span>` : brDate(l.to),
    ...(l.end && { 'Recebido em': when(l.end), 'Registrado por': esc(uname(l.endedBy)) })
  }) + (!mine || l.canceled ? '' : l.doc ? `<div class="stack"><button class="btn" data-act="contract" data-id="${esc(id)}">Gerar contrato</button></div>` : l.end ? '' : '<p class="note" style="margin-top:1rem">Para gerar o contrato, complete os dados do cliente em Alterar dados.</p>')
  + (l.end ? '' : `<p style="margin:1rem 0">${on ? 'Este carro está indisponível para test drive até o recebimento ser registrado.' : 'Até o dia da entrega, o carro continua disponível para test drive.'}</p><p class="err" role="alert"></p>
    ${mine ? `<div class="stack"><button class="btn ${on ? 'main' : 'danger'}" data-act="loan-end" data-id="${esc(id)}">${on ? 'Carro recebido, encerrar' : 'Cancelar comodato'}</button><button class="btn" data-act="loan-edit" data-id="${esc(id)}">Alterar dados</button></div>`
      : `<p class="note">Só ${esc(uname(l.userId))} ou o gestor podem alterar este comodato.</p>`}`));
}

/* ---------- Contrato de comodato ----------
   Os dados do carro vêm do cadastro, os do cliente vêm do comodato e quem assina pela empresa vem de Ajustes */
function sheetContract(id, fresh) {
  const l = S.loans.find(x => x.id === id), c = car(l.carId);
  if (!canReturn(l) || !l.doc) return;
  const miss = [!c?.chassis && 'o chassi', !c?.year && 'o ano/modelo', !S.firm && 'o gestor que assina'].filter(Boolean);
  sheet.open('Contrato de comodato', `<p>${fresh ? `Comodato registrado, de ${brDate(l.from)} a ${brDate(l.to)}. ` : ''}${esc(l.client)}, ${esc(c?.model ?? 'Carro removido')}.</p>
    ${miss.length ? `<p class="late" style="margin-top:.7rem">Vai sair em branco: ${miss.join(', ').replace(/, ([^,]*)$/, ' e $1')}. ${isBoss() ? 'Preencha em Ajustes' : 'Peça ao gestor para preencher em Ajustes'} ou complete à mão.</p>` : ''}
    <form data-form="contract" data-id="${esc(id)}" style="margin-top:1rem">
    <fieldset><legend>Veículo</legend><div class="seg">${[['novo', 'Novo'], ['seminovo', 'Seminovo'], ['', 'Sem marcar']].map(([k, t], i) => `<label><input type="radio" name="kind" value="${k}" ${i ? '' : 'checked'}><span>${t}</span></label>`).join('')}</div></fieldset>
    <p class="note" style="margin-bottom:1rem">Em "Sem marcar", o vendedor faz o X à mão no papel.</p>
    <label class="f"><span>Data da assinatura</span><input name="date" type="date" required value="${started(l) ? l.from : today()}"></label>
    <p class="err" role="alert"></p><button class="btn main">Gerar contrato</button></form>`);
}
async function makeContract(id, kind, date) {
  const l = S.loans.find(x => x.id === id), c = car(l.carId) ?? {}, f = S.firm ?? {};
  const lib = await pdfLib().catch(() => { throw new Error('O gerador de PDF precisa de internet na primeira vez. Conecte e tente de novo.'); });
  const bytes = await Contrato.build(lib, {
    client: l.client, doc: fmtDoc(l.doc), address: l.address, rep: l.rep || l.client, repDoc: fmtDoc(l.repDoc || l.doc), cnhNum: l.cnhNum, cnhVal: brDate(l.cnhVal), phone: fmtPhone(l.phone),
    model: c.model ?? '', year: c.year, plate: fmtPlate(c.plate ?? ''), chassis: c.chassis, from: brDate(l.from), to: brDate(l.to), kind, signer: f.signer, signerDoc: fmtDoc(f.signerDoc ?? ''), date: brDate(date)
  });
  return new File([bytes], `comodato-${slug(l.client) || 'cliente'}-${c.plate ?? ''}.pdf`, { type: 'application/pdf' });
}
const sheetFirm = () => sheet.open('Gestor que assina', `<form data-form="firm">
    <p class="note" style="margin-bottom:1rem">Aparece no início do contrato de comodato e na assinatura da Kurumá. ${Demo.on() ? 'No modo teste, este nome é fixo.' : Equipe.on() ? 'Na simulação, vai para o banco da equipe: use nome e CPF fictícios.' : 'Fica guardado só neste aparelho.'}</p>
    <label class="f"><span>Nome completo</span><input name="signer" required maxlength="80" autocomplete="off" autocapitalize="words" value="${esc(S.firm?.signer)}"></label>
    <label class="f"><span>CPF</span><input name="signerDoc" required inputmode="numeric" maxlength="14" autocomplete="off" value="${esc(fmtDoc(S.firm?.signerDoc ?? ''))}"></label>
    <p class="err" role="alert"></p><button class="btn main">Salvar</button></form>`);

/* Um toque deixa o carro fora do test drive, até um gestor liberar. Motivo e volta são opcionais e vêm depois */
const offBtn = (id, main) => `<button class="btn ${main ? 'main' : ''}" data-act="off" data-id="${esc(id)}">Deixar indisponível</button>`;
function sheetHold(id) {
  const c = car(id), h = c.hold ?? {};
  sheet.open('Carro indisponível', `<p style="margin-bottom:1rem">${esc(c.model)}, ${esc(fmtPlate(c.plate))}</p><form data-form="hold" data-id="${esc(id)}">
    <label class="f"><span>Motivo (opcional)</span><select name="reason"><option value="">Não informar</option>${Object.entries(HOLDS).map(([k, t]) => `<option value="${k}" ${h.reason === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="f"><span>Com quem está (opcional)</span><input name="who" maxlength="80" autocomplete="off" autocapitalize="words" value="${esc(h.who)}"></label>
    <label class="f"><span>Volta prevista (opcional)</span><input name="until" type="date" value="${esc(h.until)}"></label>
    <p class="note" style="margin-bottom:1rem">O carro fica fora do test drive até um gestor liberar, mesmo depois da data prevista. Só gestores veem com quem ele está.</p>
    <p class="err" role="alert"></p><button class="btn main">Salvar</button></form>`);
}

function sheetEditCar(id) {
  const c = car(id) ?? {};
  sheet.open(id ? c.model : 'Cadastrar carro', `${id ? `${tag(c)}<div class="stack"><button class="btn main" data-act="qr" data-id="${esc(id)}">Gerar QR Code</button>${c.blocked ? `<button class="btn" data-act="unblock" data-id="${esc(id)}">Liberar carro</button>` : offBtn(id)}<p class="err" role="alert"></p></div><h3>Dados do carro</h3>` : ''}<form data-form="car" data-id="${esc(id ?? '')}">
    <label class="f"><span>Modelo e versão</span><input name="model" required maxlength="60" value="${esc(c.model)}" autocomplete="off"></label>
    <div class="pair"><label class="f"><span>Placa</span><input name="plate" required maxlength="8" value="${esc(c.plate)}" autocapitalize="characters" autocomplete="off"></label>
    <label class="f"><span>Cor</span><input name="color" maxlength="30" value="${esc(c.color)}" autocomplete="off"></label></div>
    <label class="f"><span>Chassi (opcional)</span><input name="chassis" maxlength="24" value="${esc(c.chassis)}" autocapitalize="characters" autocomplete="off" spellcheck="false"></label>
    <label class="f"><span>Ano/modelo (opcional)</span><input name="year" maxlength="9" placeholder="26/27" value="${esc(c.year)}" autocomplete="off"></label>
    <p class="note" style="margin-bottom:1rem">O chassi e o ano/modelo entram sozinhos no contrato de comodato.</p>
    <p class="err" role="alert"></p><button class="btn main">Salvar</button></form>
    ${id ? `<div class="stack">${c.blocked ? `<button class="btn" data-act="hold" data-id="${esc(id)}">Informar motivo ou volta</button>` : ''}<button class="btn danger" data-act="archive-car" data-id="${esc(id)}">Retirar da frota</button></div>` : ''}`);
}

const PLATE = /^[A-Z]{3}\d[A-Z0-9]\d{2}$/;
const sheetCarList = () => sheet.open('Cadastrar por lista', `<form data-form="cars">
    <p class="note" style="margin-bottom:1rem">Cole a lista com um carro por linha: modelo e, no fim, a placa. Placas já cadastradas são puladas.</p>
    <label class="f"><span>Lista de carros</span><textarea name="list" rows="9" required autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="MODELO E VERSÃO - ABC1D23"></textarea></label>
    <p class="err" role="alert"></p><button class="btn main">Cadastrar carros</button></form>`);
/* "COROLLA XEI - 27 - ABC1D23" vira modelo "COROLLA XEI 27" e placa "ABC1D23" */
function parseCars(text) {
  const cars = [], bad = [];
  for (const line of text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const m = /^(.*?)[\s\-–—,;|:]+([A-Za-z]{3}[-\s]?\d[A-Za-z0-9]\d{2})$/.exec(line);
    const model = m?.[1].replace(/\s*[\-–—,;|]\s+|\s+[\-–—,;|]\s*|\s+/g, ' ').trim(), plate = m?.[2].toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (model && model.length <= 60 && PLATE.test(plate)) cars.push({ model, plate }); else bad.push(line);
  }
  return { cars, bad };
}

function sheetEditUser(id) {
  const u = user(id) ?? { role: 'vendedor' };
  sheet.open(id ? 'Editar pessoa' : 'Cadastrar pessoa', `<form data-form="user" data-id="${esc(id ?? '')}">
    <label class="f"><span>Nome</span><input name="name" required maxlength="60" value="${esc(u.name)}" autocomplete="off"></label>
    <label class="f"><span>Função</span><select name="role">${Object.entries(ROLES).map(([k, t]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    ${id ? '' : '<p class="note" style="margin-bottom:1rem">A pessoa cria o próprio PIN na primeira vez que entrar.</p>'}
    <p class="err" role="alert"></p><button class="btn main">Salvar</button></form>
    ${id ? `<div class="stack"><button class="btn" data-act="reset-pin" data-id="${esc(id)}">Pedir um novo PIN</button>${id !== me.id ? `<button class="btn danger" data-act="off-user" data-id="${esc(id)}">Desativar acesso</button>` : ''}</div>` : ''}`);
}

function sheetQr(id) {
  const c = car(id);
  sheet.open('QR Code do carro', `<div class="qr">${QR.svg(qrText(c))}<b>${esc(c.model)}, ${esc(fmtPlate(c.plate))}</b><div class="code">${esc(c.code)}</div></div>
    <p class="note" style="margin-top:.8rem">Imprima e cole no carro. Para usar, toque em <b>Ler QR</b>, na barra de baixo, e aponte a câmera: o carro abre na hora. O mesmo código serve para a saída e a devolução e não muda.</p>
    <div class="stack"><button class="btn main" data-act="png" data-id="${esc(id)}">Baixar imagem</button><div class="pair"><button class="btn" data-act="copy" data-id="${esc(id)}">Copiar conteúdo</button><button class="btn" data-act="print" data-id="${esc(id)}">Imprimir</button></div></div>`);
}

/* Lista para guardar os documentos em sequência, com os que faltam primeiro */
function sheetDocs() {
  const l = S.cars.filter(c => !c.archived).sort((a, b) => Documento.has(a) - Documento.has(b) || byUse(a, b));
  sheet.open('Documentos dos carros', `<p class="note" style="margin-bottom:1rem">${Demo.on() ? 'No modo teste, todo carro tem um documento fictício.' : Equipe.on() ? 'Ficam no banco da equipe, e todos os aparelhos conectados abrem. Use só documentos fictícios.' : 'Ficam guardados só neste aparelho. Mantenha também o original em lugar seguro.'} Toque em um carro para ver, imprimir ou guardar.</p>
    <ul class="list">${l.map(c => `<li><button class="row" data-act="doc" data-id="${esc(c.id)}"><b>${esc(c.model)}</b><small>${esc(fmtPlate(c.plate))}</small><span class="side" data-doc-state="${esc(c.id)}">${Documento.state(c)}</span></button></li>`).join('')}</ul>`);
}

function printLabels(cars) {
  $('#print').className = '';
  $('#print').innerHTML = cars.map(c => `<div class="label">${QR.svg(qrText(c))}<b>${esc(c.model)}</b>${esc(fmtPlate(c.plate))} | ${esc(c.code)}</div>`).join('');
  print();
}

function confirmSheet(title, text, label, act, id = '') {
  sheet.open(title, `<p>${esc(text)}</p><p class="err" role="alert"></p><div class="stack"><button class="btn danger" data-act="${act}" data-id="${esc(id)}">${label}</button><button class="btn" data-act="close">Cancelar</button></div>`);
}

function openCode(code) {
  const c = S.cars.find(x => x.code === code && !x.archived);
  if (c) sheetCar(c.id);
  return !!c;
}

/* ---------- Leitura do QR Code ---------- */
async function decoder() {
  if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
    const bd = new BarcodeDetector({ formats: ['qr_code'] });
    return async video => (await bd.detect(video))[0]?.rawValue;
  }
  /* iPhone não tem leitor nativo no navegador: usa a biblioteca jsQR */
  if (!window.jsQR) await loadScript(JSQR, JSQR_SRI);
  const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true });
  return async video => {
    const k = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    cv.width = video.videoWidth * k; cv.height = video.videoHeight * k;
    g.drawImage(video, 0, 0, cv.width, cv.height);
    return window.jsQR(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height)?.data;
  };
}

async function sheetScan() {
  let live = true, stream = null;
  sheet.open('Ler QR Code', `<div class="cam"><video playsinline muted></video><p>Abrindo a câmera…</p></div>
    <form data-form="code"><label class="f"><span>Ou digite o código da etiqueta</span><input name="code" required maxlength="6" autocapitalize="characters" autocomplete="off" class="code"></label>
    <p class="err" role="alert"></p><button class="btn">Abrir carro</button></form>`,
    () => { live = false; stream?.getTracks().forEach(t => t.stop()); });
  const video = $('.cam video'), msg = $('.cam p');
  try {
    if (!navigator.mediaDevices) throw new Error('https');
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    if (!live) return stream.getTracks().forEach(t => t.stop());
    video.srcObject = stream;
    await video.play();
    const read = await decoder();
    msg.textContent = '';
    while (live) {
      const text = video.readyState >= 2 ? await read(video) : null;
      if (text && live) {
        const code = readCode(text);
        if (code && openCode(code)) return navigator.vibrate?.(40);
        msg.textContent = 'Este QR Code não é de um carro da frota.';
      }
      await new Promise(r => setTimeout(r, 180));
    }
  } catch (e) {
    stream?.getTracks().forEach(t => t.stop());
    if (!live) return;
    msg.textContent = e.name === 'NotAllowedError' ? 'Câmera bloqueada. Permita o acesso nos ajustes do navegador ou digite o código.'
      : e.message === 'leitor' ? 'O leitor precisa de internet na primeira vez. Digite o código abaixo.'
      : 'Câmera indisponível aqui. Digite o código abaixo.';
  }
}

/* ---------- Face ID, digital ou Windows Hello ----------
   O aparelho só confirma que é alguém cadastrado nele, sem dizer quem. Por isso vale para uma pessoa por
   aparelho: com duas, uma entraria no nome da outra. O rosto e a digital nunca chegam ao site. */
const BIO_KEY = 'testdrive.bio';
let bioReady = false, bioStop = null;
if (window.PublicKeyCredential && window.self === window.top) PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(r => { bioReady = r; }, () => {});
const bioName = /iPhone|iPad/.test(navigator.userAgent) ? 'Face ID ou Touch ID' : /Android/.test(navigator.userAgent) ? 'digital ou rosto' : /Windows/.test(navigator.userAgent) ? 'Windows Hello' : /Mac/.test(navigator.userAgent) ? 'Touch ID' : 'biometria';
const bioGet = () => { try { return JSON.parse(localStorage.getItem(BIO_KEY)) || {}; } catch { return {}; } };
const bioSet = o => { try { localStorage.setItem(BIO_KEY, JSON.stringify(o)); return true; } catch { return false; } };
const bioOn = u => bioReady && !!u?.pin && bioGet().id === u.id;
const bioDrop = id => { const b = bioGet(); if (!id || b.id === id) bioSet({ asked: b.asked }); };
const verified = data => !!(new Uint8Array(data)[32] & 4); // o aparelho confirmou rosto, digital ou senha dele
const random = n => crypto.getRandomValues(new Uint8Array(n));

async function bioCreate() {
  const id = me.id, c = await navigator.credentials.create({ publicKey: {
    rp: { name: 'Test Drive' }, user: { id: random(16), name: me.name, displayName: me.name }, challenge: random(32),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 60e3
  } });
  if (me?.id !== id) throw new Error('A sessão foi bloqueada. Entre de novo.');
  if (!bioSet({ ...bioGet(), id, cred: btoa(String.fromCharCode(...new Uint8Array(c.rawId))) })) throw new Error('Não foi possível salvar neste aparelho.');
}
async function bioEnter(id) {
  bioStop?.abort();
  const stop = bioStop = new AbortController();
  try {
    const c = await navigator.credentials.get({ signal: stop.signal, publicKey: {
      challenge: random(32), userVerification: 'required', timeout: 60e3,
      allowCredentials: [{ type: 'public-key', id: Uint8Array.from(atob(bioGet().cred), x => x.charCodeAt(0)), transports: ['internal'] }]
    } });
    if (stop.signal.aborted) return;
    if (!verified(c.response.authenticatorData) || !bioOn(user(id)) || !user(id).active) throw new Error('bio');
    enter(user(id));
  } catch (e) {
    if (!stop.signal.aborted) { console.error(e); sheetErr('Não foi possível confirmar. Tente de novo ou use o PIN.'); }
  }
}
function sheetBio() {
  const b = bioGet(), other = b.id && b.id !== me.id && user(b.id)?.active ? user(b.id) : null;
  bioSet({ ...b, asked: [...new Set([...(b.asked ?? []), me.id])] });
  sheet.open('Entrar mais rápido', `<p>Entre com ${bioName}, sem digitar o PIN. O PIN continua valendo.</p>
    <p class="note" style="margin-top:.7rem">Ative só se este aparelho é seu: quem tiver o rosto, a digital ou a senha dele cadastrados entra no seu nome.</p>
    ${other ? `<p class="note" style="margin-top:.7rem">Hoje está ativado para ${esc(other.name)}. Ao ativar para você, essa pessoa volta a usar o PIN.</p>` : ''}
    <p class="err" role="alert"></p><div class="stack"><button class="btn main" data-act="bio-on">Ativar</button><button class="btn" data-act="close">Agora não</button></div>`);
}

/* ---------- Simulação em equipe ---------- */
const sheetTeam = () => sheet.open('Simulação em equipe', `<p>Vários aparelhos passam a ver os mesmos carros, saídas e comodatos.</p>
    <p class="late" style="margin-top:.7rem"><b>Use só dados fictícios.</b> O que for digitado vai para um banco de testes na internet, fora do Brasil.</p>
    <form data-form="team" style="margin-top:1rem"><label class="f"><span>E-mail da equipe</span><input name="email" type="email" required maxlength="120" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
    <label class="f"><span>Senha da equipe</span><input name="password" type="password" required maxlength="120" autocomplete="current-password"></label>
    <p class="note" style="margin-bottom:1rem">Só na primeira vez neste aparelho. Depois, cada pessoa entra com o próprio nome e PIN.</p>
    <p class="err" role="alert"></p><button class="btn main">Entrar na simulação</button></form>`);
/* Chegou novidade de outro aparelho: atualiza sem fechar painel nem atrapalhar quem está digitando */
function showNews() {
  if (sheet.isOpen()) return; // ao fechar, o painel já redesenha a tela
  if (document.activeElement?.id === 'q') $('#carlist').innerHTML = carLists();
  else if (![...document.querySelectorAll('#view input:not([type=radio])')].some(i => i === document.activeElement || (!me && i.value))) render();
}

/* ---------- Ações ---------- */
function enter(u, offer) {
  me = u; tab = isBoss() && WIDE.matches ? 'gestor' : 'carros'; mode = 'drive'; query = ''; lastUse = Date.now();
  sheet.shut(); render(true); keep();
  if (pending) { const c = pending; pending = null; if (!openCode(c)) toast('Carro não encontrado neste aparelho'); }
  else if (offer && bioReady && !bioGet().id && !bioGet().asked?.includes(u.id)) sheetBio();
}
const leave = () => { me = null; Assinatura.cancel(); Documento.close(); $('#toast').classList.remove('on'); sheet.shut(); render(true); };
const sheetErr = t => { const e = $('#sheet-body .err'); if (e) e.textContent = t; };
const done = (err, msg, undo) => { if (err) return sheetErr(err); sheet.close(); render(); toast(msg, undo); };

/* CNHs e termos feitos durante o modo teste: saem do aparelho junto com ele */
async function dropFiles(drives) {
  for (const k of drives.flatMap(d => [d.id, ...(d.terms ?? []).flatMap(t => [t.k, `${t.k}.pdf`])])) await CNH.del(k).catch(console.error);
}
/* Entra no modo teste junto com os outros aparelhos. Sem internet, abre um teste só daqui */
let opening = false;
async function openDemo(fresh) {
  if (opening || (Equipe.on() && !Equipe.test())) return;
  opening = true;
  const old = Demo.on() ? S.drives : [], oldCars = Demo.on() ? S.cars : [];
  let msg = fresh ? 'O teste começou de novo para todos' : 'Modo teste pronto. Toque em um nome';
  try { await Equipe.openTest(fresh); Demo.stop(); }
  catch (e) {
    console.error(e);
    if (Equipe.test()) { opening = false; return sheetErr('Sem conexão. O teste não recomeçou. Tente de novo.'); }
    const err = Demo.start();
    if (err) { opening = false; return toast(err); }
    msg = 'Sem conexão com os outros aparelhos: este teste fica só aqui';
  }
  opening = false;
  S = load(); leave(); toast(msg);
  Documento.drop(oldCars, S.cars);
  await dropFiles(old.filter(d => Demo.alone() || !S.drives.some(x => x.id === d.id)));
}

let report = null; // relatório aberto por último: [ação, id]
const ACT = {
  close: () => sheet.close(),
  tab: id => { tab = id; mode = 'drive'; render(true); }, // test drive é sempre o padrão
  mode: id => { mode = id; query = ''; render(true); },
  loan: id => sheetLoan(id),
  alerts: sheetAlerts,
  alert: id => { report = ['alert', id]; sheetAlert(id); },
  'alert-take': id => done(handle(id, a => { if (a.takenBy) return `${uname(a.takenBy)} já assumiu este alerta.`; Object.assign(a, { takenBy: me.id, takenAt: Date.now() }); }), 'Você assumiu este alerta'),
  demo: async (_, btn) => {
    if (btn) { btn.disabled = true; btn.textContent = 'Abrindo…'; }
    await openDemo(false);
    if (btn?.isConnected) render();
  },
  'demo-new': () => Equipe.test() ? confirmSheet('Começar o teste de novo?', 'O cenário volta ao início em todos os aparelhos que estão no modo teste. O que foi registrado no teste se perde.', 'Começar de novo', 'demo-new-ok') : openDemo(true),
  'demo-new-ok': () => openDemo(true),
  'demo-out': async () => {
    const old = S.drives, oldCars = S.cars, err = Equipe.test() ? Equipe.disconnect() : '';
    if (err) return toast(err);
    Documento.drop(oldCars);
    Demo.stop(); S = load(); addFleet(); leave(); toast('Você saiu do modo teste');
    await dropFiles(old);
  },
  'demo-cnh': async (_, btn) => {
    const form = btn.closest('form'), f = form.elements, x = await Demo.cnh(), dt = new DataTransfer();
    dt.items.add(x.file); f.file.files = dt.files;
    for (const k of ['client', 'cnhNum', 'cnhVal', 'doc', 'phone']) if (f[k]) f[k].value = x[k];
    markCnh(form); form.querySelector('.cnh-msg').textContent = 'CNH fictícia anexada e dados preenchidos.';
  },
  contract: id => sheetContract(id),
  firm: sheetFirm,
  team: sheetTeam,
  'team-out': () => confirmSheet('Sair da simulação?', 'Este aparelho volta a mostrar os dados que já tinha antes. A simulação continua para os outros aparelhos. Para voltar, será preciso o e-mail e a senha da equipe.', 'Sair da simulação', 'team-out-ok'),
  'team-out-ok': () => { const old = S.cars, e = Equipe.disconnect(); if (e) return sheetErr(e); Documento.drop(old); S = load(); addFleet(); leave(); toast('Você saiu da simulação'); },
  'loan-edit': id => { const l = S.loans.find(x => x.id === id); sheetLoanForm(l.carId, l); },
  'loan-end': id => {
    const now = Date.now(), by = me.id;
    let canceled = false;
    const err = change(s => {
      const l = s.loans.find(x => x.id === id);
      if (l.end) return 'Este comodato já foi encerrado.';
      if (!canReturn(l)) return 'Só o vendedor responsável ou o gestor podem encerrar.';
      canceled = !started(l);
      Object.assign(l, { end: now, endedBy: by, canceled });
    });
    done(err, canceled ? 'Comodato cancelado' : 'Carro recebido. Já está disponível', () => {
      const e = change(s => {
        const l = s.loans.find(x => x.id === id);
        if (openLoan(l.carId, s) || openDrive(l.carId, s) || s.cars.find(c => c.id === l.carId).blocked) return 'O carro já foi usado de novo.';
        Object.assign(l, { end: null, endedBy: null, canceled: false });
      });
      render(); toast(e || 'Comodato reaberto');
    });
  },
  scan: sheetScan,
  doc: id => Documento.open(id),
  docs: sheetDocs,
  car: id => { report = null; sheetCar(id); },
  /* Aberto de dentro de um relatório, oferece a volta para ele */
  drive: (id, btn) => sheetDrive(id, btn?.closest('#sheet') ? report : null),
  term: id => sheetTerm(id),
  'term-old': k => sheetTerm(k.split('.')[0], false, k),
  sign: async (id, btn) => {
    const by = me.id, data = termData(S.drives.find(d => d.id === id));
    btn.disabled = true;
    try {
      const pic = await askSign(data);
      if (!pic || me?.id !== by) return;
      const n = (S.drives.find(d => d.id === id).terms ?? []).length + 1, k = `${id}.s${n}`, at = Date.now();
      await CNH.put(k, { ...pic, at, by, data });
      const err = change(s => { const d = s.drives.find(x => x.id === id); d.terms = [...(d.terms ?? []), { k, at }]; d.sign = k; });
      if (err) return sheetErr(err);
      render(); sheetTerm(id);
    } catch (e) { console.error(e); sheetErr(e.message || 'Não foi possível guardar a assinatura.'); }
    finally { btn.disabled = false; }
  },
  'edit-cnh': sheetCnh,
  login: id => {
    if (Demo.on()) return enter(user(id)); // na demonstração, basta tocar no nome
    /* No celular os números ficam no próprio painel: o teclado do sistema não abre nem cobre o campo */
    const u = user(id), pad = matchMedia('(pointer: coarse)').matches, bio = bioOn(u);
    const key = (n, label = n) => `<button type="button" data-act="key" data-id="${n}" ${n === 'x' ? 'aria-label="Apagar"' : ''}>${label}</button>`;
    sheet.open(`Olá, ${u.name.split(' ')[0]}`, `<form data-form="pin" data-id="${esc(id)}"><label class="f"><span>${u.pin ? 'Digite seu PIN' : 'Primeiro acesso: crie um PIN de 4 números'}</span>
      <input class="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autocomplete="off" title="4 números" ${pad ? 'readonly' : ''}></label>
      <p class="err" role="alert"></p>
      ${pad ? `<div class="pad" ${u.pin ? 'data-auto-send' : ''}>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => key(n)).join('')}<i></i>${key(0)}${key('x', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11v12H9l-6-6zM12 10l4 4M16 10l-4 4"/></svg>')}</div>` : ''}
      <button class="btn main" ${pad && u.pin ? 'hidden' : ''}>Entrar</button></form>
      ${bio ? `<div class="stack"><button class="btn" data-act="bio" data-id="${esc(id)}">Entrar com ${bioName}</button></div>` : ''}`, () => bioStop?.abort());
    if (!pad) $('#sheet-body input').focus({ preventScroll: true });
    if (bio) bioEnter(id);
  },
  key: (n, btn) => {
    const f = btn.closest('form'), pin = f.elements.pin;
    f.querySelector('.err').textContent = '';
    pin.value = n === 'x' ? pin.value.slice(0, -1) : (pin.value + n).slice(0, 4);
    if (n !== 'x' && pin.value.length === 4 && f.querySelector('[data-auto-send]')) f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  },
  bio: id => { sheetErr(''); bioEnter(id); },
  'bio-ask': sheetBio,
  'bio-on': async (_, btn) => {
    btn.disabled = true; sheetErr('');
    try { await bioCreate(); done('', 'Pronto. Na próxima vez, é só tocar no seu nome'); }
    catch (e) { console.error(e); btn.disabled = false; sheetErr(/sessão|salvar/.test(e.message) ? e.message : 'Não foi ativado. Confira se o bloqueio por rosto ou digital está ligado no aparelho e tente de novo.'); }
  },
  'bio-off': () => { bioDrop(me.id); done('', 'Entrada rápida desativada'); },
  account: () => sheet.open(me.name, `<p>${ROLES[me.role]}</p><div class="stack">${Demo.on() ? DEMO_OUT : !bioReady ? '' : bioOn(me) ? `<button class="btn" data-act="bio-off">Desativar ${bioName}</button>` : `<button class="btn" data-act="bio-ask">Entrar com ${bioName}</button>`}<button class="btn main" data-act="logout">Trocar de usuário</button></div>`),
  logout: leave,
  'edit-car': sheetEditCar,
  'car-list': sheetCarList,
  'edit-user': sheetEditUser,
  qr: sheetQr,
  png: id => { const c = car(id); QR.canvas(qrText(c), [c.model, `${fmtPlate(c.plate)} | ${c.code}`]).toBlob(b => saveFile(`qr-${c.plate}.png`, b)); },
  copy: async (id, btn) => {
    try { await navigator.clipboard.writeText(qrText(car(id))); btn.textContent = 'Copiado'; }
    catch { btn.textContent = 'Não foi possível copiar'; }
  },
  print: id => printLabels([car(id)]),
  'print-all': () => printLabels(S.cars.filter(c => !c.archived).sort(byUse)),
  hold: sheetHold,
  off: id => {
    const since = Date.now();
    done(change(s => {
      const c = s.cars.find(x => x.id === id);
      if (!isBoss()) return 'Só o gestor pode mudar isto.';
      if (openDrive(id, s)) return 'Este carro está em test drive. Registre a devolução antes.';
      if (openLoan(id, s)) return 'Este carro tem um comodato aberto. Encerre antes.';
      if (c.blocked) return 'Este carro já está indisponível.';
      Object.assign(c, { blocked: true, hold: { reason: '', who: '', until: '', since, by: me.id } });
    }), 'Carro indisponível', () => {
      const e = change(s => { const c = s.cars.find(x => x.id === id); if (c.hold?.since !== since) return 'O carro já foi mudado de novo.'; Object.assign(c, { blocked: false, hold: null }); });
      render(); toast(e || 'Carro liberado');
    });
  },
  'loan-new': id => sheetLoanForm(id),
  unblock: id => { done(change(s => { if (!isBoss()) return 'Só o gestor pode mudar isto.'; Object.assign(s.cars.find(c => c.id === id), { blocked: false, hold: null }); }), 'Carro liberado'); },
  'archive-car': id => confirmSheet('Retirar da frota?', 'O carro some das listas, mas o histórico continua nos relatórios.', 'Retirar da frota', 'archive-car-ok', id),
  'archive-car-ok': id => done(change(s => { if (openDrive(id, s)) return 'Este carro está em test drive. Registre a devolução antes.'; if (openLoan(id, s)) return 'Este carro tem um comodato aberto. Encerre antes.'; s.cars.find(c => c.id === id).archived = true; }), 'Carro retirado da frota'),
  'reset-pin': id => { const e = change(s => { s.users.find(u => u.id === id).pin = null; }); if (!e) bioDrop(id); if (!e && id === me.id) return leave(); done(e, 'A pessoa criará um novo PIN ao entrar'); },
  'off-user': id => done(change(s => { if (s.drives.some(d => !d.end && (d.userId === id || d.withId === id))) return 'Esta pessoa está em um test drive. Registre a devolução antes.'; s.users.find(u => u.id === id).active = false; }), 'Acesso desativado'),
  sample: () => {
    const err = change(s => {
      if (s.cars.length) return 'Já existem carros cadastrados.';
      [['Hatch 1.0 (exemplo)', 'EXE0A01', 'Branco'], ['Sedan Automático (exemplo)', 'EXE0A02', 'Prata'], ['SUV Turbo (exemplo)', 'EXE0A03', 'Cinza'], ['Picape Diesel (exemplo)', 'EXE0A04', 'Preto']]
        .forEach(([model, plate, color]) => s.cars.push({ id: newId(), code: newCode(), model, plate, color, blocked: false, archived: false }));
    });
    render(); toast(err || 'Carros de exemplo adicionados');
  },
  'car-report': id => {
    report = ['car-report', id];
    const c = car(id), { list, rows } = stats(), l = list.filter(d => d.carId === id);
    sheet.open(c.model, plate(c.plate) + facts({ Período: periodName(), 'Tempo ocupado': dur(rows.find(r => r.c.id === id)?.ms ?? 0), 'Test drives': l.length }) + (driveGroups(l) || '<p class="note">Nenhuma saída neste período.</p>'));
  },
  seller: id => { report = ['seller', id]; sheetSeller(id); },
  export: id => sheetExport(id),
  'export-ok': (id, btn) => {
    if (id && !isBoss()) return;
    const file = new File([buildSheets(exportList(id), !!btn.dataset.cnh)], `test-drives-${id ? slug(uname(id)) + '-' : ''}${today()}.xlsx`, { type: Planilha.TYPE });
    /* No celular, a tela de compartilhar deixa salvar em Arquivos ou enviar; no computador, baixa direto */
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      return navigator.share({ files: [file] }).then(() => done('', 'Planilha pronta'), e => { if (e.name !== 'AbortError') { saveFile(file.name, file); done('', 'Planilha baixada'); } });
    }
    saveFile(file.name, file); done('', 'Planilha baixada');
  },
  backup: () => { saveFile(`test-drive-copia-${localInput(Date.now()).slice(0, 10)}.json`, new Blob([JSON.stringify({ app: 'testdrive', version: 1, data: S })], { type: 'application/json' })); toast('Cópia gerada, sem as CNHs e os termos assinados. Guarde em local seguro: ela tem dados de clientes.'); },
  restore: () => sheet.open('Restaurar cópia', `<p>${S.users.length ? 'A cópia substitui os carros, pessoas, saídas e comodatos deste aparelho. Só as saídas com termo assinado continuam aqui.' : 'Escolha o arquivo baixado em Ajustes.'}</p>
    <form data-form="restore" style="margin-top:1rem"><label class="f"><span>Arquivo da cópia</span><input type="file" name="file" accept=".json,application/json" required></label><p class="err" role="alert"></p><button class="btn ${S.users.length ? 'danger' : 'main'}">Restaurar</button></form>`)
};

const FORM = {
  team: async f => {
    await Equipe.connect(f.email.value.trim(), f.password.value);
    f.password.value = '';
    S = load(); leave(); toast('Aparelho conectado à equipe');
  },
  setup: async f => {
    const name = f.name.value.trim(); if (!name) return 'Informe seu nome.';
    const id = newId(), pin = await hashPin(f.pin.value, id);
    const err = change(s => { if (s.users.length) return 'Já existe um acesso criado.'; s.users.push({ id, name, role: 'gestor', pin, active: true }); }) || await Equipe.saved();
    if (err) return err;
    enter(user(id));
  },
  pin: async (f, id) => {
    if (!/^\d{4}$/.test(f.pin.value)) return 'O PIN tem 4 números.';
    const u = user(id), h = await hashPin(f.pin.value, id);
    if (u.pin && u.pin !== h) { f.pin.value = ''; f.pin.focus(); return 'PIN incorreto. Tente de novo ou peça um novo ao gestor.'; }
    if (!u.pin) { const err = change(s => { s.users.find(x => x.id === id).pin = h; }); if (err) return err; }
    enter(user(id), true);
  },
  start: async (f, id) => {
    const data = readCnh(f, Date.now()), did = newId(), by = me.id, withId = f.withId.value, min = f.min.value;
    if (!f.file.files[0]) return 'Anexe a foto ou o PDF da CNH.';
    const refuse = s => {
      const c = s.cars.find(x => x.id === id), busy = openDrive(id, s);
      if (busy) return `Este carro já saiu com ${s.users.find(u => u.id === busy.userId)?.name ?? 'outra pessoa'}.`;
      if (loanOn(id, s)) return 'Este carro está em comodato, indisponível para test drive.';
      if (!c || c.blocked || c.archived) return 'Este carro ficou indisponível.';
    };
    const no = refuse(load());
    if (no) return no;
    const file = await readCnhFile(f.file.files[0]);
    const times = () => { const now = Date.now(); return { start: now, due: now + min * 60e3 }; };
    const pic = await askSign(termData({ carId: id, userId: by, ...data, ...times() }));
    if (!pic) return me ? 'O carro só sai depois que o cliente assinar o termo.' : '';
    if (me?.id !== by) return '';
    /* A saída conta a partir da assinatura; o termo guarda os mesmos horários */
    const drive = { id: did, carId: id, userId: by, withId, ...data, file: true, ...times(), end: null, cnh: true };
    const k = `${did}.s1`; drive.sign = k; drive.terms = [{ k, at: drive.start }];
    let err;
    try {
      await CNH.put(did, file);
      await CNH.put(k, { ...pic, at: drive.start, by, data: termData(drive) });
      err = change(s => refuse(s) || void s.drives.push(drive)) || await Equipe.saved();
      if (err && Equipe.unsure()) return err; // pode ter chegado ao banco: a CNH e a assinatura ficam guardadas
    } catch (e) { err = e.message; }
    if (err) { for (const x of [did, k]) await CNH.del(x).catch(console.error); return err; }
    navigator.vibrate?.(40);
    render();
    if (me) sheetTerm(did, true);
  },
  cnh: async (f, id) => {
    const old = S.drives.find(d => d.id === id), data = readCnh(f, old.start), file = f.file.files[0];
    if (old.sign && (file || ['client', 'cnhNum', 'cnhVal'].some(k => data[k] !== old[k]))) {
      await signedTerm(old.sign); // garante o termo assinado guardado, com a CNH da época, antes de trocar
      data.sign = null;
    }
    if (file) { await CNH.put(id, await readCnhFile(file)); data.file = true; }
    const err = change(s => { Object.assign(s.drives.find(d => d.id === id), data); });
    if (err) return err;
    render();
    if (me) sheetDrive(id);
  },
  return: (f, id) => {
    const now = Date.now();
    let end = now, adjusted = false, late = false;
    if (f.fuel && !f.fuel.value) return 'Toque no nível do combustível.';
    const check = f.fuel ? { fuel: f.fuel.value, issue: f.issue.value.trim(), checkBy: me.id, checkAt: now } : {};
    if (f.end) {
      const t = +new Date(f.end.value);
      if (!t) return 'Informe o horário da devolução.';
      if (localInput(now) !== f.end.value && now - t > 5 * 60e3) { end = t; adjusted = true; }
      if (t > now) return 'O horário não pode estar no futuro.';
    }
    const err = change(s => {
      const d = s.drives.find(x => x.id === id);
      /* O tempo acabou antes de alguém registrar: o horário não muda, mas o estado do carro ainda entra */
      if (d.auto && !d.fuel && f.fuel) { late = true; Object.assign(d, check); return; }
      if (d.end) return d.auto ? 'O tempo acabou e o sistema já registrou a devolução.' : 'Este carro já foi devolvido.';
      if (end < d.start) return `O horário precisa ser depois da saída, às ${when(d.start)}.`;
      Object.assign(d, { end, endedBy: me.id, adjusted, ...check });
    });
    if (err) return err;
    const d = S.drives.find(x => x.id === id);
    navigator.vibrate?.(40);
    if (late) return done('', 'Devolução confirmada');
    done('', `Devolvido após ${dur(d.end - d.start)}`, () => {
      const e = change(s => {
        const x = s.drives.find(y => y.id === id);
        if (openDrive(x.carId, s)) return 'O carro já saiu de novo.';
        Object.assign(x, { end: null, endedBy: null, adjusted: false, fuel: null, issue: '', checkBy: null, checkAt: null });
      });
      render(); toast(e || 'Devolução desfeita');
    });
  },
  alert: (f, id) => {
    const note = f.note.value.trim();
    done(handle(id, a => { Object.assign(a, { doneBy: me.id, doneAt: Date.now(), note }); }), 'Alerta resolvido', () => {
      const e = change(s => { Object.assign(s.alerts.find(a => a.id === id), { doneBy: null, doneAt: null, note: '' }); });
      render(); toast(e || 'Alerta aberto de novo');
    });
  },
  car: (f, id) => {
    const model = f.model.value.trim(), plate = f.plate.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), color = f.color.value.trim();
    if (!model) return 'Informe o modelo.';
    if (!PLATE.test(plate)) return 'Placa inválida. Use ABC1D23 ou ABC-1234.';
    const chassis = f.chassis.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), year = f.year.value.replace(/\s/g, '');
    if (chassis && !/^[A-HJ-NPR-Z0-9]{17}$/.test(chassis)) return 'Confira o chassi: são 17 letras e números, sem I, O nem Q.';
    if (year && !/^(\d{2}|\d{4})\/(\d{2}|\d{4})$/.test(year)) return 'Informe o ano/modelo assim: 26/27.';
    let nid = id;
    const err = change(s => {
      if (s.cars.some(c => c.plate === plate && c.id !== id && !c.archived)) return 'Já existe um carro com esta placa.';
      if (chassis && s.cars.some(c => c.chassis === chassis && c.id !== id && !c.archived)) return 'Já existe um carro com este chassi.';
      if (id) {
        Object.assign(s.cars.find(c => c.id === id), { model, plate, color, chassis, year });
      } else {
        let code; do code = newCode(); while (s.cars.some(c => c.code === code));
        nid = newId(); s.cars.push({ id: nid, code, model, plate, color, chassis, year, blocked: false, archived: false });
      }
    });
    if (err) return err;
    render();
    if (id) done('', 'Carro salvo'); else sheetQr(nid);
  },
  hold: (f, id) => {
    const reason = f.reason.value, who = f.who.value.trim(), until = f.until.value;
    if (!isBoss()) return 'Só o gestor pode mudar isto.';
    if (reason && !HOLDS[reason]) return 'Escolha um motivo da lista.';
    if (until && expired(until)) return 'A volta prevista não pode estar no passado.';
    const err = change(s => {
      if (openDrive(id, s)) return 'Este carro está em test drive. Registre a devolução antes.';
      if (openLoan(id, s)) return 'Este carro tem um comodato aberto. Encerre antes.';
      const c = s.cars.find(x => x.id === id), same = c.blocked && c.hold && (!c.hold.reason || c.hold.reason === reason);
      Object.assign(c, { blocked: true, hold: { reason, who, until, since: same ? c.hold.since : Date.now(), by: me.id } });
    });
    done(err, `Carro marcado: ${HOLDS[reason] ?? 'Indisponível'}`);
  },
  loan: async (f, carId) => {
    const data = readLoan(f), by = me.id, id = newId();
    const err = change(s => {
      const c = s.cars.find(x => x.id === carId);
      if (openDrive(carId, s)) return 'Este carro está em test drive. Registre a devolução antes.';
      if (openLoan(carId, s)) return 'Este carro já tem um comodato aberto.';
      if (!c || c.blocked || c.archived) return 'Este carro ficou indisponível.';
      s.loans.push({ id, carId, userId: by, ...data, at: Date.now(), end: null, endedBy: null });
    }) || await Equipe.saved();
    if (err) return err;
    render();
    if (me) sheetContract(id, true);
  },
  contract: async (f, id) => {
    const date = f.date.value;
    if (!date) return 'Informe a data da assinatura.';
    const file = await makeContract(id, f.kind.value, date);
    if (!me || !f.date.isConnected) return ''; // a pessoa fechou o painel enquanto o PDF era gerado
    sheet.open('Contrato de comodato', '<p role="status">O contrato está pronto. Imprima 2 vias: uma para a Kurumá e outra para o cliente.</p><p class="err" role="alert"></p><div class="stack" id="term-go"></div>');
    pdfButtons(file);
  },
  firm: f => {
    const signer = f.signer.value.trim(), signerDoc = onlyNumbers(f.signerDoc.value);
    if (!isBoss()) return 'Só o gestor pode mudar isto.';
    if (!signer) return 'Informe o nome completo.';
    if (signerDoc.length !== 11 || !Leitor.validDoc(signerDoc)) return 'Confira o CPF. O número não é válido.';
    done(change(s => { s.firm = { signer, signerDoc }; }), 'Gestor do contrato salvo');
  },
  'loan-edit': (f, id) => {
    const data = readLoan(f, S.loans.find(l => l.id === id));
    const err = change(s => {
      const l = s.loans.find(x => x.id === id);
      if (l.end) return 'Este comodato já foi encerrado.';
      if (!canReturn(l)) return 'Só o vendedor responsável ou o gestor podem alterar.';
      if (!started(l) && data.from <= today() && openDrive(l.carId, s)) return 'Este carro está em test drive. Registre a devolução antes.';
      Object.assign(l, data);
    });
    if (err) return err;
    done('', 'Comodato atualizado');
  },
  cars: f => {
    const { cars, bad } = parseCars(f.list.value);
    if (bad.length) return `Não entendi esta linha: "${bad[0].slice(0, 60)}". Ela precisa ter o modelo e terminar com a placa.`;
    if (!cars.length) return 'Cole pelo menos um carro.';
    let added = 0;
    const err = change(s => {
      for (const c of cars) {
        if (s.cars.some(x => x.plate === c.plate && !x.archived)) continue;
        let code; do code = newCode(); while (s.cars.some(x => x.code === code));
        s.cars.push({ id: newId(), code, ...c, color: '', blocked: false, archived: false }); added++;
      }
      if (!added) return 'Todos estes carros já estão cadastrados.';
    });
    if (err) return err;
    const skipped = cars.length - added;
    done('', plural(added, 'carro cadastrado', 'carros cadastrados') + (skipped ? `, ${plural(skipped, 'repetido pulado', 'repetidos pulados')}` : ''));
  },
  user: (f, id) => {
    const name = f.name.value.trim(), role = f.role.value;
    if (!name) return 'Informe o nome.';
    const err = change(s => {
      if (s.users.some(u => u.active && u.id !== id && u.name.toLowerCase() === name.toLowerCase())) return 'Já existe uma pessoa com este nome.';
      if (id) {
        if (role !== 'gestor' && !s.users.some(u => u.active && u.role === 'gestor' && u.id !== id)) return 'É preciso ter pelo menos um gestor.';
        Object.assign(s.users.find(u => u.id === id), { name, role });
      } else s.users.push({ id: newId(), name, role, pin: null, active: true });
    });
    if (err) return err;
    done('', 'Pessoa salva');
  },
  code: f => { const c = readCode(f.code.value); if (!c || !openCode(c)) return 'Nenhum carro com este código.'; },
  restore: async f => {
    if (Equipe.on()) return 'Saia da simulação em equipe antes de restaurar uma cópia.';
    let b; try { b = JSON.parse(await f.file.files[0].text()); } catch { return 'Arquivo inválido.'; }
    const d = b?.data;
    if (b?.app !== 'testdrive' || ![d?.users, d?.cars, d?.drives].every(Array.isArray) || !d.users.some(u => u.active && u.role === 'gestor')) return 'Este arquivo não é uma cópia do Test Drive.';
    /* Saídas com termo assinado que não estão na cópia continuam aqui, com o carro e as pessoas delas */
    const err = change(s => {
      const miss = (mine, theirs) => mine.filter(x => !theirs.some(y => y.id === x.id));
      const kept = miss(s.drives, d.drives).filter(x => x.terms?.length);
      const cars = miss(s.cars, d.cars).filter(c => kept.some(x => x.carId === c.id));
      const users = miss(s.users, d.users).filter(u => kept.some(x => x.userId === u.id || x.withId === u.id));
      /* Na mesma saída, uma cópia antiga não pode esconder termos assinados depois dela */
      const drives = d.drives.map(x => { const m = s.drives.find(y => y.id === x.id); return (m?.terms?.length ?? 0) > (x.terms?.length ?? 0) ? m : x; });
      Object.assign(s, { users: [...d.users, ...users], cars: [...d.cars, ...cars], drives: [...drives, ...kept], loans: Array.isArray(d.loans) ? d.loans : [], alerts: Array.isArray(d.alerts) ? d.alerts : [], fleet: d.fleet, firm: d.firm ?? s.firm });
    });
    if (err) return err;
    addFleet(); // cópia de antes da frota vir no site
    bioDrop(); leave(); toast('Cópia restaurada');
  }
};

/* Frota que já vem no site, com o mesmo QR Code em qualquer aparelho. Entra uma vez só: o que o gestor
   editar ou retirar depois fica como ele deixou. Este arquivo é público: não coloque dados de clientes aqui. */
const FLEET = [
  ['YARIS CROSS XRE', 'TOQ2B47', 'YXR2B4'], ['YARIS CROSS XRX', 'TOQ2B44', 'YXX2B7'],
  ['COROLLA CROSS XRE 27', 'RQV4F60', 'CCR4F6'], ['COROLLA XEI', 'TOK7H54', 'XEK7H5'],
  ['RAV4 SX', 'TOS3I20', 'RAV3S2'], ['HILUX SRX', 'TON0I57', 'HSX2K5'],
  ['SW4 PLATINUM', 'TON6C84', 'SWP6C8'], ['HILUX POWER PACK', 'TOM6B73', 'HPP6B7']
];
/* Nas listas, vale a ordem acima, do mais usado ao menos usado; os outros carros vêm depois, em ordem alfabética */
const useRank = c => { const i = FLEET.findIndex(f => f[1] === c.plate || f[2] === c.code); return i < 0 ? FLEET.length : i; };
const byUse = (a, b) => useRank(a) - useRank(b) || byName(a, b);
function addFleet() {
  if (S.fleet || Equipe.on()) return; // na simulação, os carros vêm do banco
  const err = change(s => {
    for (const [model, plate, own] of FLEET) {
      if (s.cars.some(c => c.plate === plate)) continue;
      let code = own; while (s.cars.some(c => c.code === code)) code = newCode();
      s.cars.push({ id: newId(), code, model, plate, color: '', blocked: false, archived: false });
    }
    s.fleet = 1;
  });
  if (err) console.error(err);
}

/* ---------- Eventos ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) ACT[b.dataset.act](b.dataset.id, b);
});
document.addEventListener('submit', async e => {
  const f = e.target;
  if (!f.dataset.form) return;
  e.preventDefault();
  const btn = f.querySelector('.btn'), box = f.querySelector('.err');
  if (btn.disabled) return;
  btn.disabled = true; box.textContent = '';
  try { box.textContent = await FORM[f.dataset.form](f.elements, f.dataset.id) || ''; }
  catch (err) { console.error(err); box.textContent = err.message || 'Algo deu errado. Tente de novo.'; }
  btn.disabled = false;
});
document.addEventListener('input', e => { if (e.target.id === 'q') { query = e.target.value; $('#carlist').innerHTML = carLists(); } delete e.target.dataset.auto; if (e.target.name === 'cnhVal') markCnh(e.target.form); });
document.addEventListener('change', e => {
  const t = e.target;
  if (t.name === 'shot' && t.files[0]) { t.form.elements.file.files = t.files; fillFromCnh(t.form); }
  if (t.name === 'file' && t.closest('.cnh-pick')) fillFromCnh(t.form);
  if (t.name === 'period') { period = t.value; if (period === 'x' && !range.length) range.push(today().slice(0, 8) + '01', today()); render(); $('[name=period]:checked').focus({ preventScroll: true }); }
  if (t.name === 'range' && t.value) { range[t.dataset.i] = t.value; showPeriod(); }
  if (t.name === 'pane') { pane = t.value; showPeriod(); $('[name=pane]:checked').focus({ preventScroll: true }); }
  if (t.name === 'board') { board = t.value; showPeriod(); $('[name=board]:checked').focus({ preventScroll: true }); }
});
for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, () => { lastUse = Date.now(); }, { passive: true, capture: true });

/* Test drive e Comodato só aparecem no topo da página */
let still = 0;
addEventListener('scroll', () => {
  $('#modes').classList.toggle('away', scrollY > 8);
  /* A barra de baixo encolhe enquanto a página rola e volta ao tamanho normal quando ela para */
  $('#dock').classList.add('mini');
  clearTimeout(still); still = setTimeout(() => $('#dock').classList.remove('mini'), 220);
}, { passive: true });

function tick() {
  if (!me) return;
  if (Date.now() - lastUse > LOCK) return leave();
  /* Encerrou agora: atualiza a tela mesmo com um item em foco, sem atrapalhar quem está buscando */
  if (closeDue(S) && !sheet.isOpen()) {
    if (document.activeElement?.id === 'q') $('#carlist').innerHTML = carLists(); else render();
  } else if (!sheet.isOpen() && !$('#view').contains(document.activeElement)) render();
}
setInterval(tick, 20e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
addEventListener('storage', () => { S = load(); if (!sheet.isOpen()) render(); });

function readHash() {
  const c = readCode(location.hash);
  if (!c) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (!me) pending = c; else if (!openCode(c)) toast('Carro não encontrado neste aparelho');
}
addEventListener('hashchange', readHash);

/* Ícone do atalho no iPhone, que não aceita SVG */
(() => {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = 180;
  g.fillStyle = '#eb0a1e'; g.fillRect(0, 0, 180, 180);
  g.setTransform(5.4, 0, 0, 5.4, 25, 23);
  g.strokeStyle = '#fff'; g.lineWidth = 1.7; g.lineCap = g.lineJoin = 'round';
  g.stroke(new Path2D('M4 16v-4l2-5h12l2 5v4M4 12h16M3.5 16h17M6 16v2.5M18 16v2.5M7.5 14h.01M16.5 14h.01'));
  const l = document.createElement('link');
  l.rel = 'apple-touch-icon'; l.href = c.toDataURL();
  document.head.append(l);
})();

addFleet();
readHash();
render(true);
/* Reabriu já no modo teste: junta-se ao teste dos outros aparelhos, que pode ter recomeçado */
if (Demo.on()) Equipe.openTest(false).then(() => { Demo.stop(); S = load(); showNews(); }, () => Equipe.poll());
else Equipe.poll();
/* O celular pode manter a página aberta por dias: procura versão nova ao abrir, ao voltar para a tela e a cada 15 minutos */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  let had = !!navigator.serviceWorker.controller; // a primeira instalação não é uma troca de versão
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { stale = true; refresh(); } had = true; });
  navigator.serviceWorker.register('sw.js').then(reg => {
    const look = () => { if (!document.hidden) reg.update().catch(() => {}); }; // sem internet, tenta na próxima
    document.addEventListener('visibilitychange', look);
    addEventListener('pageshow', look);
    setInterval(look, 15 * 60e3);
  }).catch(console.error);
}
