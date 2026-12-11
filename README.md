# Servidor do chatbot WhatsApp — Leonardo Grativol Imóveis (Búzios)

Servidor do bot do WhatsApp Business **(22) 99796-6325**, aplicativo Meta
**Bot Atendimento Búzios Casas** (App ID `1141422195193576`, Phone Number ID
`944215075433429`). Implementa exatamente o fluxo em
`~/workspace/your_files/chatbot-whatsapp-imoveis-fluxo.md`: menu 1 comprar /
2 vender / 3 falar com Leonardo, palavra `MENU` volta ao início, triagem de
compra e de venda, contato direto, e até 3 imóveis do catálogo.

Stack: **Node.js, zero dependências externas** (só módulos nativos `http` e
`fs`). Nenhum token ou senha está no código — tudo vem de variáveis de
ambiente. Sem `WHATSAPP_TOKEN`, o envio apenas loga o que enviaria.

## Como rodar localmente

```bash
cd ~/workspace/chatbot-whatsapp-imoveis/servidor
cp .env.example .env   # edite e coloque um VERIFY_TOKEN secreto
VERIFY_TOKEN=meu-token-teste PORT=3000 node server.js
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
  - `WHATSAPP_TOKEN` — o token permanente do WhatsApp Cloud API, guardado
    no conector `custom.whatsapp-graph`. Nunca cole token no chat nem em
    arquivo; cole-o só no campo de variável do painel do Render.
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

**Atenção ao plano free:** o Render dorme o serviço após inatividade e a
primeira resposta pode demorar ~30–60s enquanto ele acorda. Isso é
aceitável para o bot — a Meta pode demorar um pouco na primeira mensagem,
mas o fluxo continua funcionando. O estado das conversas é em memória,
então um reinício do serviço zera as conversas em andamento (o ideal, no
futuro, é persistir o estado).

## Variáveis de ambiente

| Variável | Obrigatória | Descrição |
|---|---|---|
| `VERIFY_TOKEN` | sim (para o webhook) | String secreta criada por você; deve ser a **mesma** cadastrada na Meta no campo "Token de verificação" do webhook. |
| `WHATSAPP_TOKEN` | só para ir ao vivo | Token de acesso permanente do WhatsApp Cloud API, gerado **após** a verificação da empresa. Sem ele, os envios são apenas logados. |
| `PHONE_NUMBER_ID` | não (padrão `944215075433429`) | ID do número do bot. |
| `PORT` | não (padrão `3000`) | Porta local. |

## Endpoints

- `GET /` — saúde: `{ "ok": true, ... }`
- `GET /webhook?hub.mode=subscribe&hub.verify_token=<VERIFY_TOKEN>&hub.challenge=<desafio>` — verificação da Meta. Retorna o `hub.challenge` se o token conferir; senão, 403.
- `POST /webhook` — recebe eventos do WhatsApp Cloud API. Responde `200 OK` rápido e processa as mensagens em seguida.

## Catálogo — `data/catalogo.json`

O arquivo traz **apenas 2 imóveis de exemplo**, marcados com
`"exemplo": true` e título `EXEMPLO`. **Não são imóveis reais de Leonardo.**

Os itens reais do Catálogo do WhatsApp Business ainda precisam ser
exportados/cadastrados nesse arquivo, um objeto por imóvel:

```json
{
  "id": "id-do-item-no-catalogo",
  "titulo": "Casa em Geribá",
  "tipo": "casa",
  "bairro": "Geribá",
  "area_m2": 120,
  "quartos": 3,
  "preco": 950000,
  "foto": "https://.../foto.jpg",
  "link": "https://.../detalhes"
}
```

A busca casa por bairro exato (ou "outro" = qualquer bairro), tipo exato,
preço dentro da faixa escolhida e quartos >= o pedido, limitada a 3.

## Leads

Todo lead finalizado é registrado em `logs/leads.log` (e no console) no
formato do fluxo:

- `NOVO LEAD — COMPRA | Nome | Bairro | Tipo | Faixa de preço | Quartos | Morar/Investir | Melhor horário | Visita | Telefone`
- `NOVA CAPTAÇÃO — VENDA | Nome | Tipo | Bairro | Endereço | Metragem/Quartos | Preço pretendido | Fotos | Melhor horário | Telefone`
- `CONTATO DIRETO | Nome | Assunto | Telefone`

Depois, esses resumos são o que o bot envia a Leonardo (hoje ficam no log;
o envio ao Leonardo ainda precisa ser definido — WhatsApp dele ou painel).

## Estado das conversas

Em memória (`Map` por telefone, em `server.js`). Em produção, o ideal é
persistente (banco/Redis), para o estado sobreviver a reinícios.

## Regras do fluxo (implementadas)

- O bot **nunca** promete preço, disponibilidade ou visita confirmada — só coleta os dados e diz que o Leonardo vai chamar para agendar.
- O bot **nunca** negocia comissão nem fecha negócio.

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

# 3) Simular uma mensagem de WhatsApp (trilha de compra)
curl -X POST http://localhost:3000/webhook -H 'Content-Type: application/json' -d '{
  "entry": [{ "changes": [{ "value": { "messages": [
    { "from": "5522999999999", "type": "text", "text": { "body": "1" } }
  ] } }] }]
}'
# Repita com "Geribá", "casa", "2", "3", "morar", "Maria", "19h", "amanhã 15h"
# e veja as respostas simuladas no log do servidor + o lead em logs/leads.log
```

## O que ainda falta para o bot ficar ao vivo

1. **Verificação da empresa da Meta** — ✅ aprovada em 09/12/2026 (conferido em 11/12/2026).
2. **Token de acesso permanente** — ✅ gerado em 11/12/2026, guardado no conector `custom.whatsapp-graph` — nunca no chat nem no código.
3. **URL pública HTTPS** — fazer o deploy no Render (seção acima).
4. **Cadastrar o webhook na Meta** (URL pública + o mesmo `VERIFY_TOKEN`).
5. **Exportar/cadastrar o catálogo real** do WhatsApp Business em `data/catalogo.json`, substituindo os 2 exemplos.
6. **Teste ao vivo** com uma mensagem real enviada por um cliente para (22) 99796-6325, conferindo o fluxo e o lead.
