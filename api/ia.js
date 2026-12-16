// Painel Foco · assistente de IA (Google Gemini, plano gratuito).
// A chave fica só aqui no servidor, na variável GEMINI_API_KEY da Vercel.
// Só responde para quem está logado no app (token do Firebase).
// IA_EMAILS (opcional): e-mails autorizados, separados por vírgula.
// GEMINI_MODEL (opcional): força um modelo específico.

const FIREBASE_API_KEY = 'AIzaSyBC3OujBqc5W4gIaFI8PrYZ_oOkTUm7x4M'; // chave pública do app (a mesma do index.html)
const MODELOS = ['gemini-flash-latest', 'gemini-flash-lite-latest'];

const FERRAMENTAS = [{
  functionDeclarations: [
    { name: 'criar_pendencia', description: 'Adiciona uma pendência (tarefa) na lista de pendências.',
      parameters: { type: 'OBJECT', properties: { texto: { type: 'STRING' } }, required: ['texto'] } },
    { name: 'concluir_pendencia', description: 'Marca como feita uma pendência que já existe. Use o id da lista do contexto.',
      parameters: { type: 'OBJECT', properties: { id: { type: 'NUMBER' } }, required: ['id'] } },
    { name: 'lancar_gasto', description: 'Lança uma saída (gasto) em finanças. Tira o valor do saldo da conta e soma no envelope.',
      parameters: { type: 'OBJECT', properties: {
        descricao: { type: 'STRING' }, valor: { type: 'NUMBER', description: 'Em reais' },
        contaId: { type: 'NUMBER', description: 'id da conta do contexto. Se o usuário não disser, use a primeira conta.' },
        envelopeId: { type: 'NUMBER', description: 'id do envelope (categoria) do contexto que melhor combina' } },
        required: ['descricao', 'valor', 'contaId'] } },
    { name: 'lancar_entrada', description: 'Lança uma entrada de dinheiro em uma conta.',
      parameters: { type: 'OBJECT', properties: {
        descricao: { type: 'STRING' }, valor: { type: 'NUMBER' }, contaId: { type: 'NUMBER' } },
        required: ['descricao', 'valor', 'contaId'] } },
    { name: 'adicionar_bloco', description: 'Adiciona um bloco na rotina (linha do dia) de hoje ou de amanhã.',
      parameters: { type: 'OBJECT', properties: {
        hora: { type: 'STRING', description: 'HH:MM' }, titulo: { type: 'STRING' },
        categoria: { type: 'STRING', enum: ['trabalho', 'treino', 'refeicao', 'estudo', 'compromisso', 'pessoal', 'descanso'] },
        dia: { type: 'STRING', enum: ['hoje', 'amanha'] } },
        required: ['hora', 'titulo', 'categoria'] } },
    { name: 'registrar_agua', description: 'Soma água bebida hoje, em ml.',
      parameters: { type: 'OBJECT', properties: { ml: { type: 'NUMBER' } }, required: ['ml'] } },
    { name: 'registrar_peso', description: 'Registra o peso de hoje em kg.',
      parameters: { type: 'OBJECT', properties: { kg: { type: 'NUMBER' } }, required: ['kg'] } },
    { name: 'marcar_habito', description: 'Marca um hábito como feito hoje. Use o id do contexto.',
      parameters: { type: 'OBJECT', properties: { id: { type: 'NUMBER' } }, required: ['id'] } },
    { name: 'marcar_suplemento', description: 'Marca um suplemento/remédio como tomado hoje. Use o id do contexto.',
      parameters: { type: 'OBJECT', properties: { id: { type: 'NUMBER' } }, required: ['id'] } }
  ]
}];

const INSTRUCOES = `Você é o assistente do Painel Foco, o app pessoal de rotina, hábitos, finanças e saúde do usuário.
Responda sempre em português do Brasil, curto e direto, como um amigo organizado. Use valores em R$.
Abaixo vêm os dados atuais do app. Baseie as respostas neles e não invente números.
Quando o usuário pedir para criar, lançar, marcar ou registrar algo, use as ferramentas (o app pede confirmação antes de aplicar).
Para montar uma rotina, sugira os blocos e use adicionar_bloco para cada um só se o usuário pedir para colocar no app.
Não dê diagnóstico médico. Em dúvidas de saúde ou dinheiro sérias, sugira procurar um profissional.`;

async function usuarioDoToken(token) {
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_API_KEY, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token })
  });
  if (!r.ok) return null;
  const d = await r.json();
  return d.users && d.users[0] ? d.users[0] : null;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  // o app também roda pelo GitHub Pages: libera chamadas vindas de lá
  const origem = req.headers.origin || '';
  if (/^https:\/\/(pedroceribelli\.github\.io|[a-z0-9-]+\.vercel\.app)$/i.test(origem)) {
    res.setHeader('Access-Control-Allow-Origin', origem);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Use POST.' });
  const chave = process.env.GEMINI_API_KEY;
  if (!chave) return res.status(503).json({ erro: 'A chave do Gemini ainda não foi configurada na Vercel (GEMINI_API_KEY).' });

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ erro: 'Entre na sua conta (Conta & Backup) para usar o assistente.' });
  let user = null;
  try { user = await usuarioDoToken(token); } catch (_) {}
  if (!user) return res.status(401).json({ erro: 'Sessão expirada. Saia e entre de novo na conta.' });
  const permitidos = (process.env.IA_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (permitidos.length && !permitidos.includes(String(user.email || '').toLowerCase()))
    return res.status(403).json({ erro: 'Esta conta não tem acesso ao assistente.' });

  let corpo = req.body;
  if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch (_) { corpo = {}; } }
  const historico = Array.isArray(corpo && corpo.historico) ? corpo.historico.slice(-30) : [];
  const contexto = String((corpo && corpo.contexto) || '').slice(0, 60000);
  if (!historico.length) return res.status(400).json({ erro: 'Mensagem vazia.' });

  const payload = {
    systemInstruction: { parts: [{ text: INSTRUCOES + '\n\nDADOS DO APP AGORA:\n' + contexto }] },
    contents: historico,
    tools: FERRAMENTAS,
    generationConfig: { temperature: 0.6, maxOutputTokens: 2048 }
  };
  const modelos = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : MODELOS;
  let ultimoErro = 'Não consegui falar com o Gemini.';
  for (const modelo of modelos) {
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + modelo + ':generateContent', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify(payload)
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        const cand = d.candidates && d.candidates[0];
        const parts = (cand && cand.content && cand.content.parts) || [];
        return res.status(200).json({ modelo, parts });
      }
      ultimoErro = (d.error && d.error.message) || ('Erro ' + r.status);
      if (r.status === 429) ultimoErro = 'O limite grátis do Gemini acabou por agora. Tente de novo mais tarde.';
      if (r.status === 400 || r.status === 401 || r.status === 403) break; // erro de pedido ou de chave: trocar de modelo não ajuda
    } catch (e) { ultimoErro = String(e.message || e); }
  }
  return res.status(502).json({ erro: ultimoErro });
};
