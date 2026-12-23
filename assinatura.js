'use strict';

/* Assinatura do cliente em tela cheia: primeiro ele lê o termo, depois assina com o dedo ou caneta.
   Funciona com o celular em pé ou deitado; "Virar" gira a tela quando a rotação do aparelho está travada. */
const Assinatura = (() => {
  const INK = '#10131a', LINE = 2.6;
  let dlg, box, pad, g, settle = null, strokes = [], live = null, turned = false;
  const q = s => dlg.querySelector(s);

  function make() {
    dlg = document.createElement('dialog');
    dlg.id = 'sign';
    dlg.setAttribute('aria-labelledby', 'sign-title');
    dlg.innerHTML = `<div class="sign-box">
      <header><button type="button" class="btn" data-sign="back">Voltar</button><h2 id="sign-title" tabindex="-1" autofocus></h2></header>
      <div class="sign-read"></div>
      <div class="sign-pad"><canvas aria-label="Espaço para assinar"></canvas><i aria-hidden="true"></i></div>
      <p class="err" role="alert"></p>
      <footer><button type="button" class="btn" data-sign="clear">Limpar</button><button type="button" class="btn" data-sign="turn">Virar</button><button type="button" class="btn main" data-sign="next"></button></footer></div>`;
    document.body.append(dlg);
    box = q('.sign-box'); pad = q('canvas'); g = pad.getContext('2d');
    dlg.addEventListener('click', e => { const b = e.target.closest('[data-sign]'); if (b) DO[b.dataset.sign](); });
    dlg.addEventListener('cancel', e => { e.preventDefault(); DO.back(); });
    pad.addEventListener('pointerdown', down);
    pad.addEventListener('pointermove', move);
    for (const t of ['pointerup', 'pointercancel']) pad.addEventListener(t, up);
    for (const t of ['touchstart', 'touchmove']) pad.addEventListener(t, e => e.preventDefault(), { passive: false }); // o iPhone tentaria rolar ou ampliar
    addEventListener('resize', () => { if (dlg.open) layout(); });
    new ResizeObserver(() => { if (dlg.open) layout(); }).observe(q('.sign-pad'));
  }

  const signing = () => dlg.classList.contains('signing');
  const say = t => { q('.err').textContent = t; };
  function step(sign) {
    dlg.classList.toggle('signing', sign);
    if (!sign) turned = false;
    q('#sign-title').textContent = sign ? 'Assine no espaço abaixo' : 'Leia o termo';
    q('[data-sign=next]').textContent = sign ? 'Confirmar' : 'Li e vou assinar';
    say(''); layout(); q('#sign-title').focus();
  }
  function end(result) {
    const f = settle; settle = null; strokes = []; live = null;
    if (dlg?.open) dlg.close();
    f?.(result);
  }

  const DO = {
    back: () => { if (signing()) step(false); else end(null); },
    clear: () => { strokes = []; live = null; say(''); draw(); },
    turn: () => { turned = !turned; layout(); },
    next: async () => {
      if (!signing()) return step(true);
      const b = bounds();
      let length = 0;
      for (const s of strokes) for (let i = 1; i < s.length; i++) length += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
      if (!b || length < 80 || Math.max(b.w, b.h) < 40) return say('Falta a assinatura do cliente.');
      end(await picture(b));
    }
  };

  /* Os pontos são contados a partir do centro do espaço: ao girar o celular a assinatura continua no lugar */
  function layout() {
    const W = dlg.clientWidth, H = dlg.clientHeight, tall = H > W;
    if (!tall) turned = false;
    dlg.classList.toggle('turned', turned);
    q('[data-sign=turn]').hidden = !tall;
    box.style.width = turned ? `${H}px` : ''; box.style.height = turned ? `${W}px` : '';
    if (!signing()) return;
    const w = pad.clientWidth, h = pad.clientHeight, k = Math.min(3, window.devicePixelRatio || 1);
    if (!w || !h) return;
    pad.width = Math.round(w * k); pad.height = Math.round(h * k);
    const b = bounds(), room = b && Math.min(1, (w - 24) / b.w, (h - 24) / b.h);
    if (b && (b.x < -w / 2 || b.y < -h / 2 || b.x + b.w > w / 2 || b.y + b.h > h / 2)) {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      for (const s of strokes) for (const p of s) { p[0] = (p[0] - cx) * room; p[1] = (p[1] - cy) * room; }
    }
    draw();
  }
  function bounds() {
    const all = strokes.flat();
    if (!all.length) return null;
    let x = Infinity, y = Infinity, X = -Infinity, Y = -Infinity;
    for (const [a, b] of all) { x = Math.min(x, a); y = Math.min(y, b); X = Math.max(X, a); Y = Math.max(Y, b); }
    return { x, y, w: X - x || 1, h: Y - y || 1 };
  }

  const at = e => {
    const r = pad.getBoundingClientRect();
    return turned ? [e.clientY - r.top - r.height / 2, r.left + r.width / 2 - e.clientX] : [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
  };
  function down(e) {
    if (live || e.button > 0) return; // um dedo por vez: ignora a palma da mão
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
    live = { id: e.pointerId, s: [at(e)] };
    strokes.push(live.s); say(''); draw();
  }
  function move(e) {
    if (live?.id !== e.pointerId) return;
    const l = e.getCoalescedEvents?.() ?? [];
    for (const p of l.length ? l : [e]) live.s.push(at(p));
    draw();
  }
  function up(e) { if (live?.id === e.pointerId) live = null; }

  function paint(c) {
    c.strokeStyle = c.fillStyle = INK; c.lineWidth = LINE; c.lineCap = c.lineJoin = 'round';
    for (const s of strokes) {
      c.beginPath();
      if (s.length < 3) { c.arc(s[0][0], s[0][1], LINE * .7, 0, 7); c.fill(); if (s.length < 2) continue; c.beginPath(); }
      c.moveTo(...s[0]);
      for (let i = 1; i < s.length - 1; i++) c.quadraticCurveTo(...s[i], (s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2);
      c.lineTo(...s.at(-1)); c.stroke();
    }
  }
  function draw() {
    const k = pad.width / (pad.clientWidth || 1);
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, pad.width, pad.height);
    g.setTransform(k, 0, 0, k, pad.width / 2, pad.height / 2);
    paint(g);
    q('.sign-pad').classList.toggle('used', !!strokes.length);
  }
  /* Só a assinatura, recortada e com fundo transparente */
  async function picture(b) {
    const m = LINE * 2, k = Math.min(4, 1200 / b.w, 800 / b.h), c = document.createElement('canvas'), p = c.getContext('2d');
    c.width = Math.ceil((b.w + 2 * m) * k); c.height = Math.ceil((b.h + 2 * m) * k);
    p.setTransform(k, 0, 0, k, (m - b.x) * k, (m - b.y) * k);
    paint(p);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    return { type: 'image/png', bytes: await blob.arrayBuffer() };
  }

  return {
    /* html: o termo que o cliente vai ler. Devolve a imagem da assinatura, ou null se desistir */
    ask(html) {
      if (!dlg) make();
      end(null);
      q('.sign-read').innerHTML = html;
      dlg.showModal(); step(false); q('.sign-read').scrollTop = 0;
      return new Promise(r => { settle = r; });
    },
    cancel: () => end(null),
    isOpen: () => !!dlg?.open
  };
})();
