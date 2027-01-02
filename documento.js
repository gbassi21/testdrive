'use strict';

/* ---------- Documento do carro ----------
   Cada carro guarda um documento, em foto ou PDF. No registro do carro vai só { k, type, at, by }; o arquivo fica:
   - no uso normal, neste aparelho, junto das CNHs (chave "doc.k");
   - na simulação em equipe, na pasta fechada do banco, com uma cópia aqui para abrir rápido;
   - no modo teste, só neste aparelho. Os outros veem o documento fictício do carro.
   Abre por cima do que estiver na tela: quem está preenchendo um comodato não perde o que digitou. */
const Documento = (() => {
  const key = k => `doc.${k}`, real = () => Equipe.on() && !Equipe.test();
  const dlg = document.createElement('dialog');
  dlg.id = 'doc'; dlg.setAttribute('aria-labelledby', 'doc-title');
  dlg.innerHTML = `<header><div><h2 id="doc-title" tabindex="-1" autofocus></h2><p class="note"></p></div><button class="x" data-doc="close" aria-label="Fechar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg></button></header>
    <div class="doc-page"></div><p class="err" role="alert"></p><p class="note doc-msg" role="status"></p><footer></footer>`;
  document.body.append(dlg);
  const el = s => dlg.querySelector(s), say = t => { el('.doc-msg').textContent = t; }, fail = t => { el('.err').textContent = t; };
  let id = null, turn = 0, busy = false; // turn muda a cada abertura: o que ainda estava carregando não aparece no carro errado

  /* No modo teste, carro sem nada anexado mostra o documento fictício; null é o que o gestor removeu */
  const fake = c => Demo.on() && c.doc === undefined;
  const has = c => !!c.doc || fake(c);
  async function read(c) {
    if (fake(c)) return { ...await Demo.carDoc(c), demo: true };
    const { k, type } = c.doc, pdf = type === 'application/pdf' ? type : 'image/jpeg';
    let f = await CNH.get(key(k)).catch(() => null);
    if (!f && Demo.on()) return { ...await Demo.carDoc(c), demo: true };
    if (!f && real()) { f = { type: pdf, bytes: await Equipe.file('GET', k) }; await CNH.put(key(k), f).catch(console.error); }
    if (!f) throw new Error(`O arquivo não está neste aparelho. ${isBoss() ? 'Guarde o documento de novo.' : 'Peça ao gestor para guardar de novo.'}`);
    return { type: pdf, bytes: f.bytes };
  }
  const asFile = (c, f) => new File([f.bytes], `documento-${slug(c.model)}-${c.plate}.${f.type === 'application/pdf' ? 'pdf' : 'jpg'}`, { type: f.type });
  /* Apaga deste aparelho os documentos que nenhum carro usa mais */
  const drop = (old, now = []) => { for (const c of old) if (c.doc?.k && !now.some(x => x.doc?.k === c.doc.k)) CNH.del(key(c.doc.k)).catch(console.error); };

  const pick = main => `<label class="btn ${main ? 'main' : ''}">Fotografar<input type="file" accept="image/*" capture="environment"></label><label class="btn">Galeria ou PDF<input type="file" accept="image/*,application/pdf"></label>`;
  const btn = (act, label, main) => `<button class="btn ${main ? 'main' : ''}" data-doc="${act}">${label}</button>`;
  let file = null;

  async function open(carId) {
    const c = car(carId), now = ++turn;
    if (!me || !c) return;
    id = carId; file = null; busy = false;
    el('h2').textContent = 'Documento do carro';
    el('header .note').textContent = `${c.model}, ${fmtPlate(c.plate)}`;
    el('.doc-page').replaceChildren(); el('footer').innerHTML = ''; fail(''); say('');
    if (!dlg.open) dlg.showModal();
    if (!has(c)) {
      el('.doc-page').innerHTML = `<div class="empty"><b>Falta o documento</b>${isBoss() ? 'Tire uma foto do documento ou escolha o PDF. Depois, qualquer vendedor abre e imprime.' : 'Peça ao gestor para guardar o documento deste carro.'}</div>`;
      if (isBoss()) el('footer').innerHTML = pick(true);
      return;
    }
    say('Abrindo…');
    try {
      const f = await read(c);
      if (now !== turn) return;
      file = asFile(c, f);
      const share = !!navigator.canShare?.({ files: [file] });
      el('footer').innerHTML = btn('print', 'Imprimir', true) + (share ? btn('share', 'Enviar') : '') + btn('save', 'Baixar') + (isBoss() ? btn('swap', 'Trocar') + btn('remove', 'Remover') : '');
      say(f.demo ? c.doc ? 'O arquivo anexado no teste fica só no aparelho de quem anexou. Este é o documento fictício.' : 'Documento fictício do modo teste.'
        : `Guardado por ${uname(c.doc.by)}, ${when(c.doc.at)}`);
      const l = await Leitor.pages(file, 2000).catch(e => { console.error(e); return null; });
      if (now !== turn) return;
      if (l) el('.doc-page').replaceChildren(...l); else el('.doc-page').innerHTML = '<div class="empty"><b>Sem prévia agora</b>Para ver o PDF na tela, é preciso internet na primeira vez. Você ainda pode baixar.</div>';
    } catch (e) {
      console.error(e);
      if (now !== turn) return;
      say(''); fail(e.message || 'Não foi possível abrir o documento.');
      el('footer').innerHTML = btn('again', 'Tentar de novo', !isBoss()) + (isBoss() ? pick(true) : '');
    }
  }

  /* Guarda primeiro o arquivo e só depois anota no carro. Se algo falhar, o documento antigo continua valendo */
  async function keep(f) {
    const carId = id, now = turn, old = car(carId)?.doc, k = newId();
    if (busy || !isBoss()) return;
    busy = true; fail(''); say('Guardando…'); dlg.classList.add('busy');
    let err = '', sent = false;
    try {
      const x = await readCnhFile(f, 'do documento', 2600);
      if (real()) { await Equipe.file('POST', k, x); sent = true; }
      await CNH.put(key(k), x);
      err = change(s => {
        const c = s.cars.find(y => y.id === carId);
        if (!isBoss()) return 'Só o gestor guarda o documento.';
        if (c.doc?.k !== old?.k) return 'Outra pessoa acabou de trocar este documento. Abra de novo para conferir.';
        c.doc = { k, type: x.type, at: Date.now(), by: me.id };
      }) || await Equipe.saved();
    } catch (e) { console.error(e); err = e.message || 'Não foi possível guardar o documento.'; }
    if (err && !(sent && Equipe.unsure())) { await CNH.del(key(k)).catch(console.error); if (sent) await Equipe.file('DELETE', k).catch(console.error); }
    if (!err) await forget(old);
    dlg.classList.remove('busy'); busy = false;
    after();
    if (now !== turn || !me) return;
    if (err) { say(''); return fail(err); }
    await open(carId);
  }
  async function forget(old) {
    if (!old) return;
    await CNH.del(key(old.k)).catch(console.error);
    if (real()) await Equipe.file('DELETE', old.k).catch(console.error);
  }
  async function remove() {
    const carId = id, now = turn, old = car(carId)?.doc;
    if (busy) return;
    busy = true;
    const err = change(s => { if (!isBoss()) return 'Só o gestor remove o documento.'; s.cars.find(y => y.id === carId).doc = null; }) || await Equipe.saved();
    if (!err) await forget(old);
    busy = false; after();
    if (now !== turn || !me) return;
    if (err) return fail(err);
    open(carId);
  }
  /* Atualiza o aviso de "falta" em quem estiver atrás, sem refazer um formulário em uso */
  function after() {
    for (const s of document.querySelectorAll('[data-doc-state]')) { const c = car(s.dataset.docState); if (c) s.innerHTML = state(c); }
    if (!sheet.isOpen()) render();
  }
  const state = c => has(c) ? '<span class="state ok">Guardado</span>' : '<span class="state late">Falta</span>';

  async function printDoc() {
    const box = $('#print'), l = [...el('.doc-page').querySelectorAll('canvas')];
    if (!l.length) return fail('A prévia ainda não abriu. Espere um instante ou use Baixar.');
    box.className = 'doc';
    box.replaceChildren(...l.map(c => { const i = new Image(); i.src = c.toDataURL('image/jpeg', .92); return i; }));
    await Promise.all([...box.children].map(i => i.decode().catch(() => {})));
    print();
  }
  const DO = {
    close: () => close(), again: () => open(id), print: printDoc,
    save: () => saveFile(file.name, file),
    share: () => navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') fail('Não foi possível abrir o envio. Use Baixar.'); }),
    swap: () => { say('Escolha o novo documento. O atual só sai depois que o novo estiver guardado.'); el('footer').innerHTML = pick(true) + btn('again', 'Cancelar'); },
    remove: () => { say('Remover o documento deste carro? Não dá para desfazer.'); el('footer').innerHTML = '<button class="btn danger" data-doc="remove-ok">Remover</button>' + btn('again', 'Cancelar'); },
    'remove-ok': remove
  };
  const close = () => { turn++; file = null; if (dlg.open) dlg.close(); el('.doc-page').replaceChildren(); };
  dlg.addEventListener('click', e => { const b = e.target.closest('[data-doc]'); if (b && !busy) DO[b.dataset.doc](); });
  dlg.addEventListener('change', e => { const f = e.target.files?.[0]; if (f) keep(f); });
  dlg.addEventListener('cancel', e => { if (e.target !== dlg) return; e.preventDefault(); if (!busy) close(); });
  return { open, close, has, state, drop, isOpen: () => dlg.open };
})();
