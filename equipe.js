'use strict';

/* ---------- Simulação em equipe ----------
   Opcional, ligada em cada aparelho: os registros passam a vir do banco da equipe (Supabase) em vez do aparelho.
   Os dados que já estavam no aparelho não são enviados e voltam ao sair da simulação.
   CNH, assinatura e termo assinado nunca saem do aparelho. O documento do carro sai: a equipe toda precisa dele.
   A chave abaixo é pública por natureza: sem o login da equipe, o banco não mostra nem grava nada.
   Nunca coloque aqui a senha da equipe nem a chave secreta (sb_secret ou service_role).
   O modo teste usa o mesmo caminho, sem login, em uma tabela separada que só tem dados fictícios. */
const Equipe = (() => {
  const BASE = 'https://evejhtmvgnfibewvifkk.supabase.co', PUBLIC = 'sb_publishable_aoACy5TFk_iQtrcpkO-Q_w_-fPmyHyY';
  const CACHE = 'testdrive.equipe.v1', SESSION = 'testdrive.equipe.sessao', LISTS = ['users', 'cars', 'drives', 'loans', 'alerts'], PAGE = 500;
  const empty = () => Object.fromEntries(LISTS.map(t => [t, []]));
  const OFF = 'Sem conexão com os outros aparelhos. Nada foi registrado. Tente de novo quando a internet voltar.';
  const UNSURE = 'A conexão caiu e o último registro não foi confirmado. Confira a lista antes de tentar de novo.';
  const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const cached = () => ({ ...empty(), ...read(CACHE) });

  let session = read(SESSION), offline = false, unsure = false, renewing = null, last = Promise.resolve('');
  let jobs = [], chain = Promise.resolve(); // envios e buscas acontecem um de cada vez, na ordem
  const serial = fn => (chain = chain.then(fn, fn));
  const on = () => !!session?.on, test = () => on() && !!session.test;
  const setSession = s => { session = s; if (s?.on) write(SESSION, s); };

  async function http(path, body, token) {
    let r;
    try {
      r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(15e3),
        headers: { apikey: PUBLIC, ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
    } catch { throw Object.assign(new Error(OFF), { net: true }); }
    const data = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.message ?? data?.msg ?? ''), { status: r.status, code: data?.error_code ?? data?.code, net: r.status >= 500 });
    return data;
  }
  const keepLogin = d => setSession({ on: session?.on, access: d.access_token, refresh: d.refresh_token, until: Date.now() + d.expires_in * 1e3 });
  /* O login vale por pouco tempo e se renova sozinho, sem guardar a senha */
  const renew = () => renewing ??= (async () => {
    const other = read(SESSION); // outra aba pode ter renovado antes
    if (other && session.on && other.refresh !== session.refresh && other.until > Date.now() + 60e3) { session = other; return; }
    try { keepLogin(await http('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh })); }
    catch (e) { if (!e.net && e.status !== 429) { setSession({ ...session, dead: true }); throw new Error('O acesso da equipe expirou. Conecte de novo.'); } throw e; }
  })().finally(() => { renewing = null; });
  async function call(path, body) {
    if (session.test) return http(path, body);
    if (session.until < Date.now() + 60e3) await renew();
    try { return await http(path, body, session.access); }
    catch (e) { if (e.status !== 401) throw e; await renew(); return http(path, body, session.access); }
  }

  /* Documento do carro: fica em uma pasta fechada do banco, que só abre com o login da equipe.
     method é GET, POST ou DELETE; f é { type, bytes } */
  async function file(method, k, f) {
    if (!on() || session.test) throw new Error('O modo teste não envia arquivos.');
    if (session.until < Date.now() + 60e3) await renew();
    let r;
    try {
      r = await fetch(`${BASE}/storage/v1/object/${method === 'GET' ? 'authenticated/' : ''}documentos/${encodeURIComponent(k)}`, { method, cache: 'no-store', signal: AbortSignal.timeout(60e3),
        headers: { apikey: PUBLIC, Authorization: `Bearer ${session.access}`, ...(f && { 'Content-Type': f.type }) }, ...(f && { body: f.bytes }) });
    } catch { throw new Error('Sem conexão com o banco da equipe. Confira a internet e tente de novo.'); }
    if (!r.ok) throw new Error(method === 'GET' ? 'O documento não foi encontrado no banco da equipe. Peça ao gestor para guardar de novo.' : 'O banco da equipe não aceitou o documento. Tente de novo.');
    return method === 'GET' ? r.arrayBuffer() : null;
  }

  /* Traz só o que mudou desde a última busca. Devolve true quando algo mudou */
  async function pull(all) {
    const now = cached();
    all ||= !now.sync || (now.sync.dirty && !jobs.length); // página fechada no meio de um envio: confere tudo
    let max = all ? 0 : now.sync.max;
    const got = [];
    for (;;) {
      const l = await call(`/rest/v1/${session.test ? 'teste' : 'registros'}?select=tipo,id,dados,rev&rev=gt.${max}&order=rev&limit=${PAGE}`);
      got.push(...l);
      if (l.length) max = l.at(-1).rev;
      if (l.length < PAGE) break;
    }
    if (!session) return false; // saiu da simulação enquanto buscava
    if (all && !got.length) throw new Error(session.test ? 'Não foi possível abrir o modo teste.' : 'Este acesso ainda não foi liberado para a equipe.');
    if (!all && session.test && got.some(r => r.id === 'inicio')) return pull(true); // alguém começou o teste de novo
    const s = all ? { ...empty(), sync: { revs: {} } } : cached();
    const mine = new Set(jobs.flatMap(j => j.rows.map(r => `${r.tipo}/${r.id}`)));
    let news = all;
    for (const { tipo, id, dados, rev } of got) {
      const k = `${tipo}/${id}`;
      if (mine.has(k) || s.sync.revs[k] === rev) continue; // o que está sendo enviado é conferido pelo banco
      s.sync.revs[k] = rev; news = true;
      if (tipo === 'conf') { if (id === 'firm') s.firm = dados; else s.fleet = 1; continue; }
      const i = s[tipo].findIndex(x => x.id === id);
      if (i < 0) s[tipo].push(dados); else s[tipo][i] = dados;
    }
    s.sync.max = max;
    if (all && session.test) dropFiles(now.drives.filter(d => !s.drives.some(x => x.id === d.id)));
    if (all || news) Documento.drop(now.cars, s.cars);
    write(CACHE, s);
    if (news && on()) S = load();
    return news;
  }

  const rows = s => new Map([...LISTS.flatMap(t => s[t].map(x => [`${t}/${x.id}`, x])), ...(s.firm ? [['conf/firm', s.firm]] : [])].map(([k, x]) => [k, JSON.stringify(x)]));

  /* Chamado por change(): compara antes e depois e envia só os registros que mudaram */
  function begin(s) {
    if (session.dead) return { no: 'O acesso da equipe expirou. Saia da simulação e conecte de novo.' };
    if (offline) return { no: OFF }; // vale a última resposta do banco: navigator.onLine erra em alguns aparelhos
    const before = localStorage.getItem(CACHE), old = rows(s);
    return {
      refuse: x => session.test && [...rows(x)].some(([k, v]) => /^(users|conf)\//.test(k) && old.get(k) !== v) ? 'No modo teste, a equipe e o gestor do contrato são fixos.' : '',
      stamp: x => { x.sync.dirty = true; },
      send: x => {
        const list = [...rows(x)].filter(([k, v]) => old.get(k) !== v).map(([k, v]) => { const [tipo, id] = k.split('/'); return { tipo, id, rev: x.sync.revs[k] ?? 0, dados: session.test ? Demo.mask(tipo, JSON.parse(v)) : JSON.parse(v) }; });
        const job = { rows: list, before };
        if (list.length) { jobs.push(job); last = serial(() => push(job)); }
      }
    };
  }
  async function push(job) {
    if (job.err) return job.err;
    try {
      const ret = await call(`/rest/v1/rpc/${session.test ? 'gravar_teste' : 'gravar'}`, { mudancas: job.rows });
      jobs = jobs.filter(j => j !== job);
      const s = cached();
      for (const { tipo, id, rev } of ret) {
        s.sync.revs[`${tipo}/${id}`] = rev;
        for (const j of jobs) for (const r of j.rows) if (r.tipo === tipo && r.id === id) r.rev = rev;
      }
      s.sync.dirty = jobs.length > 0;
      write(CACHE, s); S = load(); unsure = false;
      return '';
    } catch (e) {
      console.error(e);
      unsure = !!e.net; offline = !!e.net;
      const err = e.net ? UNSURE : e.message || 'Não foi possível gravar. Tente de novo.';
      for (const j of jobs) j.err = err;
      jobs = [];
      localStorage.setItem(CACHE, job.before); // desfaz na tela o que o banco não aceitou
      await pull(true).then(() => { offline = false; }, console.error);
      S = load(); showNews(); toast(err);
      return err;
    }
  }

  let polling = false;
  async function poll() {
    if (!on() || session.dead || document.hidden || polling) return;
    polling = true;
    const was = offline;
    let news = false;
    try { news = await serial(() => pull()); offline = false; }
    catch (e) { console.error(e); offline = !!e.net; news = !!session?.dead; }
    polling = false;
    if (news || was !== offline) showNews();
  }
  /* Busca novidades a cada 5 s em uso e a cada 20 s parado, para caber no plano gratuito. No modo teste, com um
     aparelho parado ao lado do outro, a cada 3 s nos primeiros 10 minutos */
  function pace() {
    let idle = 0;
    try { idle = Date.now() - lastUse; } catch { /* app.js ainda não carregou */ }
    return test() ? idle < 600e3 ? 3e3 : 20e3 : idle < 60e3 ? 5e3 : 20e3;
  }
  const loop = () => setTimeout(() => poll().finally(loop), pace());
  loop();
  document.addEventListener('visibilitychange', poll);
  addEventListener('online', poll);
  addEventListener('storage', () => { session = read(SESSION); });

  async function connect(email, password) {
    const old = session;
    let d;
    try { d = await http('/auth/v1/token?grant_type=password', { email, password }); }
    catch (e) {
      if (e.net) throw new Error('Sem conexão com o banco da equipe. Confira a internet e tente de novo.');
      throw new Error(e.code === 'email_not_confirmed' ? 'Este e-mail ainda não foi confirmado no Supabase.' : e.status === 429 ? 'Muitas tentativas. Espere um minuto.' : 'E-mail ou senha incorretos.');
    }
    await chain.catch(() => {});
    session = null; keepLogin(d);
    const before = localStorage.getItem(CACHE);
    try { await pull(true); } catch (e) { session = old; if (before) localStorage.setItem(CACHE, before); else localStorage.removeItem(CACHE); throw e; }
    offline = false; setSession({ ...session, on: true });
  }
  /* Entra no teste que já estiver acontecendo. O banco monta o cenário de novo com fresh ou depois de 30 min sem uso */
  const openTest = fresh => serial(async () => {
    if (on() && !session.test) return;
    const old = session, before = localStorage.getItem(CACHE), s = Demo.build();
    const cenario = ['cars', 'drives', 'loans', 'alerts'].flatMap(tipo => s[tipo].map(x => ({ tipo, id: x.id, dados: Demo.mask(tipo, x) })));
    session = { test: true, on: !!old?.on };
    try { await call('/rest/v1/rpc/abrir_teste', { cenario, novo: !!fresh }); await pull(true); }
    catch (e) { session = old; if (before) localStorage.setItem(CACHE, before); else localStorage.removeItem(CACHE); throw e; }
    offline = unsure = false; last = Promise.resolve('');
    setSession({ test: true, on: true });
  });
  function disconnect() {
    if (jobs.length) return 'Ainda há um registro sendo enviado. Espere um instante.';
    if (!session.dead && !session.test) http('/auth/v1/logout?scope=local', {}, session.access).catch(() => {});
    session = null; offline = false;
    localStorage.removeItem(SESSION); localStorage.removeItem(CACHE);
    return '';
  }
  return { CACHE, BASE, on, test, begin, connect, openTest, disconnect, poll, file, saved: () => on() ? last : '', unsure: () => on() && unsure, busy: () => jobs.length > 0,
    state: () => session?.dead ? 'dead' : offline ? 'off' : 'on' };
})();
