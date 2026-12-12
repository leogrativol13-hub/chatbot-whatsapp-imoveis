# Servidor do chatbot WhatsApp — Leonardo Grativol Imóveis (Búzios)

Servidor do bot do WhatsApp Business **(22) 99796-6325**, aplicativo Meta
**Bot Atendimento Búzios Casas** (App ID `1141422195193576`, Phone Number ID
`944215075433429`).

**Versão com IA (Gemini):** o bot não segue mais um roteiro fixo de
menu/perguntas. Ele conversa de forma natural com o cliente usando o
Gemini (Google), com o catálogo real de imóveis
(`data/catalogo.json`, 12 imóveis) injetado nas instruções do sistema.
A palavra `MENU` limpa o histórico da conversa e recomeça com uma
saudação curta.

Stack: **Node.js, zero dependências externas** (só módulos nativos `http` e
`fs`). Nenhum token ou chave está no código — tudo vem de variáveis de
ambiente. Sem `WHATSAPP_TOKEN`, o envio apenas loga o que enviaria. Sem
`GEMINI_API_KEY`, o bot responde só a mensagem de fallback (ver abaixo).

## Como funciona a conversa com IA

- Cada mensagem de texto recebida no `POST /webhook` vai para o Gemini
  (`POST https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent`,
  chave no header `x-goog-api-key`), junto com:
  - **Instruções do sistema**: identidade do atendimento (Leonardo
    Grativol Imóveis, Búzios/RJ, CRECI-RJ 105912), tom de conversa de
    WhatsApp (curto, natural, uma pergunta por vez), regras de nunca
    inventar imóvel/preço/disponibilidade fora do catálogo, nunca
    prometer visita confirmada/preço fechado/desconto, nunca negociar
    comissão — e o catálogo completo formatado (título, bairro, tipo,
    preço, área, quartos, descrição).
  - **Histórico da conversa** daquele telefone (em memória, últimas 20
    mensagens), para a IA lembrar do contexto.
- A resposta da IA é enviada ao cliente pelo WhatsApp (Graph API).
- **Lead**: quando o cliente demonstra interesse concreto (quer visitar,
  quer vender ou quer falar com o Leonardo) e informa o nome, a IA
  termina a resposta com um marcador interno no formato exato
  `[LEAD: nome=<nome>; interesse=<resumo curto>]`. O servidor detecta o
  marcador, **remove** a linha antes de enviar ao cliente e registra o
  lead em `logs/leads.log` (e no console) com o telefone do remetente:
  `NOVO LEAD — IA | Nome: ... | Interesse: ... | Telefone: ...`
- **Fallback**: se `GEMINI_API_KEY` não estiver definida ou a chamada à
  IA falhar (erro HTTP, timeout de 25s, resposta vazia), o cliente recebe
  uma mensagem amigável de instabilidade dizendo que o Leonardo pode
  atender diretamente, e o erro é registrado no console (sem expor a
  chave).
- `MENU` (qualquer caixa) a qualquer momento limpa o histórico daquele
  telefone e responde com a saudação de apresentação do atendimento.

## Como rodar localmente

```bash
cd ~/workspace/chatbot-whatsapp-imoveis/servidor
cp .env.example .env   # edite e coloque um VERIFY_TOKEN secreto e a GEMINI_API_KEY
VERIFY_TOKEN=meu-token-teste GEMINI_API_KEY=<sua-chave> PORT=3000 node server.js
```

Ou, com o `.env` já criado, carregue as variáveis antes de rodar (o Node
não lê `.env` sozinho — não há dependência de dotenv de propósito):

```bash
set -a; source .env; set +a
node server.js
```

O servidor sobe em `http://localhost:3000`.

## Deploy no Render (grátis)

O plano free do Render hospeda este servidor com URL pública HTTPS, que é
o que a Meta exige para o webhook (a Meta não aceita `localhost`). O
repositório e as variáveis secretas são preenchidos no painel do Render —
nada disso vai em arquivo nem em commit.

**1) Subir o código para um repositório GitHub**
- Crie um repositório novo no GitHub (pode ser privado).
- Suba o conteúdo da pasta `servidor/` (incluindo `package.json`,
  `render.yaml`, `server.js`, `data/catalogo.json` e `README.md`).
- O `.env` **não** vai para o repositório: ele está no `.gitignore`.
  Confira antes de subir com `git status` — o `.env` não pode aparecer.

**2) Criar o Web Service no Render**
- No painel do Render, crie um **Web Service** a partir do repositório.
- O Render detecta o `render.yaml` e sugere o serviço
  `chatbot-whatsapp-imoveis` (plano free, runtime Node, `npm install` e
  `node server.js`). Confirme o plano **Free**.
- A URL pública do serviço será algo como
  `https://chatbot-whatsapp-imoveis.onrender.com` — é essa URL que vai
  para o webhook da Meta, com `/webhook` no final.

**3) Preencher as variáveis secretas no painel do Render**
- Em **Environment** do serviço, preencha:
  - `VERIFY_TOKEN` — o **mesmo** valor que está no `.env` local. Tem que
    ser idêntico ao cadastrado na Meta no campo "Token de verificação".
  - `WHATSAPP_TOKEN` — o token permanente do WhatsApp Cloud API. Nunca
    cole token no chat nem em arquivo; cole-o só no campo de variável
    do painel do Render.
  - `GEMINI_API_KEY` — a chave do Gemini criada no Google AI Studio
    (nível gratuito). Mesmo cuidado: só no campo de variável do painel
    do Render, nunca no chat nem em arquivo/commit.
  - `GEMINI_MODEL` — opcional; padrão `gemini-3.6-flash`.
  - `PHONE_NUMBER_ID` já vem como `944215075433429` no `render.yaml`.
  - `PORT` é definido pelo próprio Render — não precisa preencher.
- Salve e aguarde o deploy terminar (o Render reinicia o serviço).

**4) Testar a URL pública**
- Saúde: `curl https://chatbot-whatsapp-imoveis.onrender.com/` — esperado
  `{"ok":true,...}`.
- Verificação do webhook (troque a URL pela sua e o token pelo seu
  `VERIFY_TOKEN`):
  `curl "https://chatbot-whatsapp-imoveis.onrender.com/webhook?hub.mode=subscribe&hub.verify_token=<seu-verify-token>&hub.challenge=DESAFIO123"`
  — esperado: `DESAFIO123`.

**5) Cadastrar o webhook na Meta**
- No aplicativo Meta, em Configuração da API do WhatsApp, cadastre a URL
  `https://chatbot-whatsapp-imoveis.onrender.com/webhook` com o mesmo
  `VERIFY_TOKEN` e inscreva os eventos de mensagens (`messages`).
- Para o bot responder de verdade, o interruptor **"Assinar webhooks"**
  do número precisa estar **ligado** na Etapa 2 da Meta.

**Atenção ao plano free:** o Render dorme o serviço após inatividade e a
primeira resposta pode demorar ~30–60s enquanto ele acorda. Isso é
aceitável para o bot — a Meta pode demorar um pouco na primeira mensagem,
mas a conversa continua funcionando. O histórico das conversas é em
memória, então um reinício do serviço zera as conversas em andamento (o
ideal, no futuro, é persistir o estado).

## Variáveis de ambiente

| Variável | Obrigatória | Descrição |
|---|---|---|
| `VERIFY_TOKEN` | sim (para o webhook) | String secreta criada por você; deve ser a **mesma** cadastrada na Meta no campo "Token de verificação" do webhook. |
| `WHATSAPP_TOKEN` | só para ir ao vivo | Token de acesso permanente do WhatsApp Cloud API. Sem ele, os envios são apenas logados. |
| `GEMINI_API_KEY` | sim (para a IA responder) | Chave do Gemini (Google AI Studio, nível gratuito). Sem ela, o bot responde só o fallback de instabilidade. |
| `GEMINI_MODEL` | não (padrão `gemini-3.6-flash`) | Modelo do Gemini usado nas respostas. |
| `PHONE_NUMBER_ID` | não (padrão `944215075433429`) | ID do número do bot. |
| `PORT` | não (padrão `3000`) | Porta local. |

## Endpoints

- `GET /` — saúde: `{ "ok": true, ... }`
- `GET /privacidade` — Política de Privacidade do atendimento (URL exigida pela Meta para publicar o app).
- `GET /webhook?hub.mode=subscribe&hub.verify_token=<VERIFY_TOKEN>&hub.challenge=<desafio>` — verificação da Meta. Retorna o `hub.challenge` se o token conferir; senão, 403.
- `POST /webhook` — recebe eventos do WhatsApp Cloud API. Responde `200 OK` rápido e processa as mensagens em seguida.

## Catálogo — `data/catalogo.json`

Contém os **12 imóveis reais** do catálogo do WhatsApp Business de
Leonardo (Pórtico de Búzios, Tucuns, Geribá, São José, Ossos, Centro,
Ponta do Pai Vitório). O passeio de lancha do catálogo ficou de fora — o
bot só atende imóveis.

O arquivo é injetado nas instruções do sistema da IA a cada chamada,
formatado com título, bairro, tipo, preço, área, quartos e descrição.
Para atualizar os imóveis do bot, edite esse arquivo (um objeto por
imóvel) e faça o deploy:

```json
{
  "id": "casa-geriba-exemplo",
  "titulo": "Casa em Geribá",
  "tipo": "casa",
  "bairro": "Geribá",
  "area_m2": 120,
  "quartos": 3,
  "preco": 950000,
  "descricao": "Descrição curta do imóvel.",
  "foto": "https://.../foto.jpg",
  "link": "https://.../detalhes"
}
```

## Leads

Quando a IA capta nome + interesse concreto, o lead é registrado em
`logs/leads.log` (e no console):

- `NOVO LEAD — IA | Nome: ... | Interesse: ... | Telefone: ...`

Hoje os leads ficam no log do servidor; o envio automático ao Leonardo
ainda precisa ser definido (WhatsApp dele ou painel).

## Histórico das conversas

Em memória (`Map` por telefone, em `server.js`, últimas 20 mensagens por
conversa). Em produção, o ideal é persistente (banco/Redis), para o
histórico sobreviver a reinícios.

## Regras do atendimento (nas instruções da IA)

- A IA usa **somente** os imóveis do catálogo — nunca inventa imóvel,
  preço, disponibilidade ou condição.
- A IA **nunca** promete visita confirmada, preço fechado ou desconto —
  quem confirma é o Leonardo.
- A IA **nunca** negocia comissão nem fecha negócio.

## Testar localmente (sem Meta, sem token)

Com o servidor rodando, em outro terminal:

```bash
# 1) Saúde
curl http://localhost:3000/

# 2) Verificação do webhook (troque o token pelo seu VERIFY_TOKEN)
curl "http://localhost:3000/webhook?hub.mode=subscribe&hub.verify_token=meu-token-teste&hub.challenge=DESAFIO123"
# esperado: DESAFIO123

# 2b) Token errado -> 403
curl -i "http://localhost:3000/webhook?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=X"

# 3) Simular uma mensagem de WhatsApp
curl -X POST http://localhost:3000/webhook -H 'Content-Type: application/json' -d '{
  "entry": [{ "changes": [{ "value": { "messages": [
    { "from": "5522999999999", "type": "text", "text": { "body": "Oi, procuro casa em Tucuns" } }
  ] } }] }]
}'
# Sem GEMINI_API_KEY: a resposta logada é o fallback de instabilidade.
# Com GEMINI_API_KEY: a resposta da IA aparece no log (envio simulado,
# sem WHATSAPP_TOKEN). "MENU" limpa o histórico e mostra a saudação.
```

## O que ainda falta para a versão com IA ficar ao vivo

1. **Chave do Gemini** — criar no Google AI Studio (nível gratuito) e
   preencher `GEMINI_API_KEY` no painel do Render (nunca no chat/arquivo).
2. **Deploy** desta versão no Render (commit no GitHub + deploy; o
   redeploy automático pode não disparar — fazer deploy manual se preciso).
3. **Religar o bot na Meta** — interruptor "Assinar webhooks" do número
   (22) 99796-6325 ligado na Etapa 2 (hoje está desligado; o bot foi
   desativado em 11/12/2026 a pedido de Leonardo).
4. **Teste ao vivo** com uma mensagem real para (22) 99796-6325,
   conferindo a conversa da IA e o registro de lead.
