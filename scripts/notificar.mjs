// Painel Foco · envia notificações push com o app fechado.
// Roda no GitHub Actions a cada ~5 min (.github/workflows/notificar.yml).
// Lê cada documento da coleção painelfoco_v2 que tem aparelhos inscritos (push.subs),
// calcula os avisos devidos (mesma regra do app) e manda pra cada aparelho.
import admin from 'firebase-admin';
import webpush from 'web-push';

const COLECAO = 'painelfoco_v2';
const JANELA_BLOCO_MIN = 30; // o agendador do GitHub pode atrasar; avisa até 30 min depois do horário
const PADRAO = { blocos: true, blocosAntes: 0, suplementos: true, supHora: '09:00', contas: true, contasHora: '08:00', contasDias: 3 };
const CAT = { trabalho: '💼', treino: '🏋️', refeicao: '🍽️', estudo: '📚', compromisso: '📌', pessoal: '🧍', descanso: '😴' };

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
if (!sa.project_id) { console.warn('Falta o segredo FIREBASE_SERVICE_ACCOUNT: nada enviado.'); process.exit(0); }
if (!process.env.VAPID_PRIVATE) { console.warn('Falta o segredo VAPID_PRIVATE: nada enviado.'); process.exit(0); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://pernosal-dashboard.vercel.app', process.env.VAPID_PUBLIC, process.env.VAPID_PRIVATE);
const db = admin.firestore();

// data e hora "de parede" no fuso do usuário
function relogio(tz, agora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(agora).map(x => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, mes: `${p.year}-${p.month}`, ano: +p.year, m: +p.month - 1, d: +p.day, min: +p.hour * 60 + +p.minute };
}
const horaParaMin = h => { if (!h) return 0; const [a, b] = String(h).split(':').map(Number); return a * 60 + (b || 0); };
const diasNoMes = (a, m) => new Date(a, m + 1, 0).getDate();
const ehCartao = d => d.tipo === 'cartao';
const quitada = d => ehCartao(d) ? d.saldo <= 0 : d.restantes <= 0;

export function avisosDevidos(e, r) {
  const n = Object.assign({}, PADRAO, e.notif || {}); const out = [];
  if (n.blocos) {
    for (const b of (e.blocosPorDia || {})[r.dia] || []) {
      if (b.feito) continue;
      const alvo = horaParaMin(b.hora) - (n.blocosAntes || 0);
      if (r.min >= alvo && r.min < alvo + JANELA_BLOCO_MIN)
        out.push({ chave: `bloco:${r.dia}:${b.id}`, title: `${CAT[b.cat] || '🧍'} ${b.hora} · ${b.titulo}`, body: n.blocosAntes ? `Começa em ${n.blocosAntes} min.` : 'Hora de começar.' });
    }
  }
  if (n.suplementos && r.min >= horaParaMin(n.supHora)) {
    const falta = (e.suplementos || []).filter(s => !(s.historico || []).includes(r.dia)).map(s => s.nome);
    if (falta.length) out.push({ chave: `sup:${r.dia}`, title: '💊 Já tomou hoje?', body: 'Falta marcar: ' + falta.join(', ') });
  }
  if (n.contas && r.min >= horaParaMin(n.contasHora)) {
    const f = e.financas || {}; const lim = n.contasDias || 3; const itens = [];
    const dd = dia => Math.min(dia, diasNoMes(r.ano, r.m)) - r.d;
    const txt = (x, dia) => x < 0 ? `(venceu dia ${dia})` : x === 0 ? '(hoje)' : `(em ${x}d)`;
    for (const fx of f.fixas || []) if (fx.pagoMes !== r.mes) { const x = dd(fx.dia); if (x <= lim) itens.push(`${fx.nome} ${txt(x, fx.dia)}`); }
    for (const d of f.dividas || []) if (!quitada(d) && d.pagoMes !== r.mes) { const x = dd(d.dia); if (x <= lim) itens.push(`${ehCartao(d) ? 'Fatura' : 'Parcela'} ${d.nome} ${txt(x, d.dia)}`); }
    if (itens.length) out.push({ chave: `contas:${r.dia}`, title: '🏦 Contas a vencer', body: itens.join(' · ') });
  }
  return out;
}

async function main() {
  const snap = await db.collection(COLECAO).get();
  let enviados = 0;
  for (const doc of snap.docs) {
    const d = doc.data(); const push = d.push || {}; const subs = push.subs || {};
    if (!Object.keys(subs).length || !d.payload) continue;
    let estado; try { estado = JSON.parse(d.payload); } catch { continue; }
    const r = relogio(push.tz || 'America/Sao_Paulo');
    const ja = push.enviados || {};
    const novos = avisosDevidos(estado, r).filter(a => !ja[a.chave]);
    if (!novos.length) continue;
    const update = {};
    for (const a of novos) {
      for (const [id, s] of Object.entries(subs)) {
        try { await webpush.sendNotification(s.sub, JSON.stringify({ title: a.title, body: a.body, tag: a.chave }), { TTL: 3600 }); enviados++; }
        catch (err) {
          if (err.statusCode === 404 || err.statusCode === 410) update[`push.subs.${id}`] = admin.firestore.FieldValue.delete(); // aparelho desinscrito
          else console.error('falha ao enviar', id, err.statusCode || err.message);
        }
      }
      update[`push.enviados.${a.chave}`] = Date.now();
    }
    for (const [k, t] of Object.entries(ja)) if (Date.now() - t > 3 * 864e5) update[`push.enviados.${k}`] = admin.firestore.FieldValue.delete();
    await doc.ref.update(update);
  }
  console.log(`ok · ${enviados} notificação(ões) enviada(s)`);
}
if (process.argv[1] && process.argv[1].endsWith('notificar.mjs')) main().catch(e => { console.error(e); process.exit(1); });
