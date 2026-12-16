# Painel Foco

App pessoal de rotina, hábitos, suplementos, pendências, timer, finanças e saúde.
Publicado em https://pernosal-dashboard.vercel.app/ (cada push em `main` publica na Vercel).

## Assistente de IA

A aba **Assistente IA** conversa com o Google Gemini (plano gratuito) pela função `api/ia.js`.
Precisa estar logado no app. Variáveis de ambiente na Vercel:

- `GEMINI_API_KEY` (obrigatória): chave criada em https://aistudio.google.com/apikey
- `IA_EMAILS` (opcional): e-mails autorizados a usar o assistente, separados por vírgula
- `GEMINI_MODEL` (opcional): força um modelo; o padrão é `gemini-flash-latest`

Depois de mudar uma variável, é preciso publicar de novo (Redeploy ou um push em `main`).
