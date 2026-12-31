'use strict';

/* ---------- Modo teste ----------
   Cenário pronto para apresentar o sistema, igual e ao mesmo tempo em todos os aparelhos (ver openTest em
   equipe.js). Sem internet, funciona só neste aparelho. Os dados verdadeiros ficam guardados à parte e voltam
   ao sair. Tudo aqui é fictício: pessoas, clientes, placas e documentos. */
const Demo = (() => {
  const FLAG = 'testdrive.demo', CACHE = 'testdrive.demo.v1', MIN = 60e3, H = 60 * MIN, D = 24 * H;
  const CLIENTS = ['Ana Exemplo', 'Bruno Fictício', 'Carla Modelo', 'Diego Amostra', 'Elisa Teste', 'Fábio Ensaio', 'Gisele Exemplo', 'Heitor Fictício'];
  const DOC = { cnhNum: '02650306461', cnhVal: '2031-08-14' };
  const alone = () => { try { return localStorage.getItem(FLAG) === '1'; } catch { return false; } }; // só neste aparelho
  const on = () => Equipe.test() || alone();
  /* O modo teste é aberto a quem tem o site: o que for digitado sobre o cliente não sai do aparelho.
     O banco faz a mesma troca, para valer mesmo que esta falhe */
  function mask(tipo, d) {
    d = JSON.parse(JSON.stringify(d), (k, v) => typeof v === 'string' ? v.replace(/[<>"\\]/g, '') : v);
    if (d.hold?.who) d.hold.who = 'Pessoa Teste';
    if (tipo !== 'drives' && tipo !== 'loans') return d;
    if (!CLIENTS.includes(d.client) && d.client !== 'Cliente Demonstração') d.client = 'Cliente Teste';
    const fake = { ...DOC, doc: '11144477735', phone: '27999990000', rep: 'Pessoa Teste', repDoc: '52998224725', address: 'Endereço fictício, 100' };
    for (const k in fake) if (d[k]) d[k] = fake[k];
    return d;
  }
  const date = t => new Date(t - new Date(t).getTimezoneOffset() * MIN).toISOString().slice(0, 10);

  function build(now = Date.now()) {
    const people = ['demov1', 'demov2'], signed = d => ({ ...d, sign: `${d.id}.s1`, terms: [{ k: `${d.id}.s1`, at: d.start }] });
    const drive = (id, car, who, client, start, mins, took, more) => ({ id, carId: `democ${car}`, userId: people[who], withId: people[who], client, ...DOC, file: false, cnh: true,
      start, due: start + mins * MIN, end: took ? start + took * MIN : null, ...(took && { endedBy: people[who], fuel: 'cheio', issue: '', checkBy: people[who], checkAt: start + took * MIN }), ...more });
    const drives = [
      signed(drive('demod1', 1, 0, 'Ana Exemplo', now - 12 * MIN, 45)),
      signed(drive('demod2', 5, 1, 'Bruno Fictício', now - 5 * MIN, 60)),
      signed(drive('demod3', 2, 0, 'Carla Modelo', now - 100 * MIN, 45, 38, { fuel: 'reserva' })),
      signed(drive('demod4', 4, 1, 'Diego Amostra', now - 150 * MIN, 45, 41, { fuel: 'meio', issue: 'Risco pequeno na porta dianteira direita' })),
      signed(drive('demod5', 6, 0, 'Elisa Teste', now - 210 * MIN, 30, 30, { auto: true, endedBy: null, fuel: null, checkBy: null, checkAt: null })),
      drive('demod6', 7, 1, 'Fábio Ensaio', now - 270 * MIN, 30, 27, { sign: null, terms: [] }),
      signed(drive('demod7', 8, 0, 'Gisele Exemplo', now - 2 * D, 45, 40, { fuel: 'tres', issue: 'Pneu traseiro murcho' }))
    ];
    /* Um mês de movimento para os relatórios */
    for (let i = 0; i < 34; i++) {
      const t = new Date(now - (1 + i * 13 % 29) * D); t.setHours(9 + i * 5 % 8, i * 7 % 60, 0, 0);
      drives.push(signed(drive(`demoh${i}`, [1, 2, 3, 1, 4, 5, 2, 6, 7, 1, 8][i % 11], i % 5 < 3 ? 0 : 1, CLIENTS[i % 8], +t, 45, 18 + i * 11 % 27)));
    }
    const cars = [['YARIS CROSS XRE', 'YXR2B4', 'Branco'], ['YARIS CROSS XRX', 'YXX2B7', 'Cinza'], ['COROLLA CROSS XRE 27', 'CCR4F6', 'Prata'], ['COROLLA XEI', 'XEK7H5', 'Preto'],
      ['RAV4 SX', 'RAV3S2', 'Azul'], ['HILUX SRX', 'HSX2K5', 'Vermelho'], ['SW4 PLATINUM', 'SWP6C8', 'Branco'], ['HILUX POWER PACK', 'HPP6B7', 'Cinza']]
      .map(([model, code, color], i) => ({ id: `democ${i + 1}`, code, model, plate: `DEM0A0${i + 1}`, color, chassis: `9BRDEM0000000000${i + 1}`, year: '26/27', blocked: false, archived: false }));
    Object.assign(cars[7], { blocked: true, hold: { reason: 'manutencao', who: '', since: now - 2 * D, until: date(now + D), by: 'demog' } });
    const loan = (id, car, client, from, to, more) => ({ id, carId: `democ${car}`, userId: 'demov2', client, ...DOC, doc: '11144477735', phone: '27999990000', rep: '', repDoc: '', address: 'Endereço fictício, 100', from: date(from), to: date(to), at: from, end: null, endedBy: null, ...more });
    return {
      fleet: 1, cars, drives, firm: { signer: 'Helena Prado', signerDoc: '52998224725' },
      users: [['demog', 'Helena Prado', 'gestor'], ['demov1', 'Rafael Nunes', 'vendedor'], ['demov2', 'Bianca Lopes', 'vendedor']].map(([id, name, role]) => ({ id, name, role, pin: null, active: true })),
      loans: [loan('demol1', 3, 'Heitor Fictício', now - 4 * D, now + D), loan('demol2', 1, 'Carla Modelo', now - 20 * D, now - 15 * D, { end: now - 15 * D, endedBy: 'demov2' })],
      alerts: [{ id: 'pdemod7', kind: 'issue', carId: 'democ8', ref: 'demod7', info: 'Pneu traseiro murcho', by: 'demov1', at: now - 2 * D + 40 * MIN,
        takenBy: 'demog', takenAt: now - 2 * D + 55 * MIN, doneBy: 'demog', doneAt: now - 2 * D + 3 * H, note: 'Carro levado para a manutenção' }]
    };
  }
  /* Também é o "voltar ao começo": monta tudo de novo, com os horários contados a partir de agora */
  function start() {
    try { localStorage.setItem(CACHE, JSON.stringify(build())); localStorage.setItem(FLAG, '1'); return ''; }
    catch { return 'Não foi possível abrir o modo teste neste aparelho. Verifique o espaço livre.'; }
  }
  const stop = () => { localStorage.removeItem(FLAG); localStorage.removeItem(CACHE); };

  /* CNH de mentira, para registrar uma saída ou um comodato sem usar documento de ninguém */
  async function cnh() {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = 1000; c.height = 640;
    g.fillStyle = '#d9e8dc'; g.fillRect(0, 0, 1000, 640);
    g.fillStyle = '#1c3b2b'; g.font = '700 44px sans-serif'; g.fillText('CNH FICTÍCIA PARA DEMONSTRAÇÃO', 60, 100);
    g.font = '34px sans-serif';
    ['Cliente Demonstração', `Registro ${DOC.cnhNum}`, 'Validade 14/08/2031', 'Sem valor como documento'].forEach((t, i) => g.fillText(t, 60, 220 + i * 90));
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85));
    return { file: new File([blob], 'cnh-ficticia.jpg', { type: 'image/jpeg' }), client: 'Cliente Demonstração', ...DOC, doc: '111.444.777-35', phone: '(27) 99999-0000' };
  }
  return { CACHE, on, alone, start, stop, build, mask, cnh };
})();
