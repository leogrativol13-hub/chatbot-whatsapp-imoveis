// Chatbot WhatsApp — Leonardo Grativol Imóveis (Búzios)
// Servidor do bot — WhatsApp Cloud API (Meta)
// Número do bot: (22) 99796-6325
// Phone Number ID: 944215075433429 | App ID: 1141422195193576
// Versão com IA (Gemini): conversa natural usando o catálogo real
// (data/catalogo.json), sem roteiro fixo de menu/perguntas.
//
// Zero dependências externas: usa apenas módulos nativos do Node.js.
// Nenhum token/senha está fixo no código: tudo vem de variáveis de ambiente.
// Sem WHATSAPP_TOKEN, o envio apenas LOGA o que enviaria — nenhuma
// mensagem real é enviada.

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || '';
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || '';
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || '944215075433429';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
const GEMINI_MODEL_FALLBACK = process.env.GEMINI_MODEL_FALLBACK || 'gemini-3.5-flash-lite';
const LEADS_LOG = path.join(__dirname, 'logs', 'leads.log');

if (!VERIFY_TOKEN) {
  console.warn('[AVISO] VERIFY_TOKEN não definido — a verificação GET /webhook vai falhar até você defini-lo.');
}

// ---------------------------------------------------------------------------
// Catálogo (data/catalogo.json)
// ---------------------------------------------------------------------------
function carregarCatalogo() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'data', 'catalogo.json'), 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : data.imoveis || [];
  } catch (e) {
    console.error('[catalogo] não foi possível carregar data/catalogo.json:', e.message);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Envio pela Graph API — função isolada
// Sem token real, apenas loga o que enviaria (modo simulado).
// ---------------------------------------------------------------------------
async function enviarWhatsApp(para, texto) {
  if (!WHATSAPP_TOKEN) {
    console.log(`[SIMULADO — sem WHATSAPP_TOKEN] Para ${para}:\n${texto}`);
    return { simulado: true };
  }
  const url = `https://graph.facebook.com/v19.0/${PHONE_NUMBER_ID}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: para,
      type: 'text',
      text: { body: texto },
    }),
  });
  const body = await res.text();
  console.log(`[envio] status ${res.status} para ${para}: ${body}`);
  return { status: res.status, body };
}

// ---------------------------------------------------------------------------
// Resumo de lead — log + arquivo (pronto para ser enviado a Leonardo depois)
// ---------------------------------------------------------------------------
function registrarLead(resumo) {
  fs.mkdirSync(path.dirname(LEADS_LOG), { recursive: true });
  const linha = `[${new Date().toISOString()}] ${resumo}\n`;
  fs.appendFileSync(LEADS_LOG, linha);
  console.log('[LEAD]', resumo);
}

// ---------------------------------------------------------------------------
// Conversa com IA (Gemini) — substitui o roteiro fixo de menu/perguntas.
// O bot conversa de forma natural, usando SOMENTE o catálogo real
// (data/catalogo.json) injetado nas instruções do sistema.
// ---------------------------------------------------------------------------
const SAUDACAO = 'Olá! Aqui é o atendimento da Leonardo Grativol Imóveis, em Búzios. Como posso te ajudar? Você está procurando um imóvel para comprar, quer vender o seu, ou prefere falar direto com o Leonardo?';

const FALLBACK = 'Oi! Tivemos uma instabilidade aqui no atendimento automático. O Leonardo pode te atender diretamente — me manda seu nome e o que você procura que ele te responde assim que puder. Obrigado pela paciência!';

// Histórico por remetente (EM MEMÓRIA): telefone -> contents no formato
// da API do Gemini [{ role: 'user'|'model', parts: [{ text }] }].
// Em produção, o ideal seria persistente (banco/Redis), para o histórico
// sobreviver a reinícios do servidor. Aqui é em memória por simplicidade.
const historicos = new Map();
const HISTORICO_MAX = 20; // últimas 20 mensagens por conversa

// Pausa por conversa: quando o Leonardo responde manualmente pelo app
// WhatsApp Business (webhook smb_message_echoes, coexistência), o bot
// fica em silêncio naquela conversa por PAUSA_HORAS, para não atropelar
// o atendimento dele. Cada mensagem manual dele renova a pausa.
// A pausa é guardada no Upstash (Redis gratuito via REST) para sobreviver
// ao servidor dormindo/reiniciando no plano gratuito do Render; sem as
// variáveis do Upstash, cai para a memória (perde ao reiniciar).
const pausas = new Map(); // telefone -> timestamp (ms) até quando está pausado
const PAUSA_HORAS = Number(process.env.PAUSA_HORAS || 12);
const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';

async function upstash(comando) {
  const res = await fetch(`${UPSTASH_URL}/${comando}`, {
    headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` },
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
  return res.json();
}

async function pausarConversa(telefone) {
  pausas.set(telefone, Date.now() + PAUSA_HORAS * 60 * 60 * 1000);
  console.log(`[pausa] Leonardo assumiu a conversa com ${telefone} — bot em silêncio por ${PAUSA_HORAS}h`);
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    try {
      const segundos = Math.round(PAUSA_HORAS * 3600);
      await upstash(`set/pausa:${encodeURIComponent(telefone)}/1?EX=${segundos}`);
    } catch (e) {
      console.error('[pausa] falha ao guardar pausa no Upstash:', e.message);
    }
  }
}

async function estaPausada(telefone) {
  const ate = pausas.get(telefone);
  if (ate && Date.now() < ate) return true;
  if (ate) pausas.delete(telefone);
  if (UPSTASH_URL && UPSTASH_TOKEN) {
    try {
      const dados = await upstash(`get/pausa:${encodeURIComponent(telefone)}`);
      if (dados && dados.result) {
        // Recarrega na memória para as próximas mensagens.
        pausas.set(telefone, Date.now() + 60 * 1000);
        return true;
      }
    } catch (e) {
      console.error('[pausa] falha ao consultar pausa no Upstash:', e.message);
    }
  }
  return false;
}

function normalizar(s) {
  return (s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function formatarPreco(preco) {
  return Number(preco).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
}

// Catálogo formatado para injetar nas instruções do sistema da IA.
function formatarCatalogoParaIA() {
  const catalogo = carregarCatalogo();
  if (!catalogo.length) return '(catálogo vazio no momento)';
  return catalogo
    .map((im, i) => {
      const detalhes = [];
      if (im.area_m2) detalhes.push(`${im.area_m2} m²`);
      if (im.quartos) detalhes.push(`${im.quartos} quarto(s)`);
      const linhas = [
        `${i + 1}. ${im.titulo} — bairro: ${im.bairro}; tipo: ${im.tipo}; preço: ${formatarPreco(im.preco)}${detalhes.length ? `; ${detalhes.join(', ')}` : ''}`,
      ];
      if (im.descricao) linhas.push(`   ${im.descricao}`);
      if (im.link) linhas.push(`   Link: ${im.link}`);
      return linhas.join('\n');
    })
    .join('\n');
}

function instrucoesSistema() {
  return `Você é o atendimento da Leonardo Grativol Imóveis, em Armação dos Búzios/RJ. O corretor é o Leonardo Grativol (CRECI-RJ 105912) e este é o WhatsApp de atendimento dele: (22) 99796-6325.

Como conversar:
- Converse em português, de forma natural, curta e direta, em estilo de WhatsApp. Sem tabelas markdown, sem textos longos, sem listas enormes.
- Atenda quem quer comprar um imóvel, quem quer vender o imóvel e quem quer falar direto com o Leonardo.
- Faça uma pergunta por vez e só quando ela ajudar a entender o que a pessoa procura (bairro, tipo, orçamento, quartos, morar ou investir). Não interrogue: responda primeiro ao que a pessoa perguntou.
- Apresente no máximo 3 imóveis por vez, os que mais combinam com o que a pessoa pediu, com bairro, preço e um detalhe que importa. Se nenhum imóvel do catálogo combinar, diga isso com honestidade e ofereça deixar o contato para o Leonardo buscar.
- IMPORTANTE: você só consegue enviar texto. Você NÃO consegue enviar fotos, anexos, cartões de produto nem o catálogo do WhatsApp. Por isso, quando apresentar um imóvel, escreva TODOS os detalhes na própria mensagem: título, bairro, preço, área, quartos e a descrição. Nunca diga "segue a opção", "te mando o imóvel" ou "olha esse" sem escrever os detalhes logo em seguida na mesma mensagem.
- Para a pessoa ver fotos dos imóveis, inclua o link do catálogo ao apresentar imóveis: https://wa.me/c/5522997966325

Regras que você nunca pode quebrar:
- Use SOMENTE os imóveis do catálogo abaixo. Nunca invente imóvel, preço, disponibilidade, metragem, condição de pagamento ou qualquer detalhe que não esteja no catálogo.
- Nunca prometa visita confirmada, preço fechado, desconto ou condição especial — quem confirma tudo isso é o Leonardo.
- Nunca negocie comissão nem feche negócio.
- Se a pessoa perguntar algo fora do atendimento imobiliário, responda de forma breve e traga a conversa de volta, sem ser grosseiro.

Captação do contato (lead):
- Quando a pessoa demonstrar interesse concreto — quer visitar um imóvel, quer vender o imóvel dela ou quer falar com o Leonardo — colete, de forma natural, o nome dela e o melhor dia e horário para o Leonardo chamar.
- Quando você tiver o nome da pessoa E um interesse concreto, termine a sua resposta com uma linha separada, exatamente neste formato:
[LEAD: nome=<nome da pessoa>; interesse=<resumo curto do interesse, incluindo melhor dia/horário se ela informou>]
- Essa linha é um marcador interno: o servidor a remove antes de enviar a mensagem, então nunca a mencione nem a explique para a pessoa. Emita o marcador uma única vez por conversa.

Catálogo de imóveis disponíveis:
${formatarCatalogoParaIA()}`;
}

// Chamada à API do Gemini (generateContent) num modelo específico.
// Lança erro com .status em falha HTTP. A chave vai só no header; nunca é logada.
async function chamarGeminiModelo(modelo, contents) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'x-goog-api-key': GEMINI_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instrucoesSistema() }] },
        contents,
        generationConfig: { temperature: 0.7, maxOutputTokens: 2000 },
      }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  const body = await res.text();
  if (!res.ok) {
    const erro = new Error(`Gemini HTTP ${res.status} (${modelo}): ${body.slice(0, 300)}`);
    erro.status = res.status;
    throw erro;
  }
  let data;
  try {
    data = JSON.parse(body);
  } catch (e) {
    throw new Error('Gemini retornou JSON inválido');
  }
  const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
  const texto = Array.isArray(parts) ? parts.map((p) => p.text || '').join('').trim() : '';
  if (!texto) {
    throw new Error('Gemini retornou resposta vazia');
  }
  return texto;
}

// Tenta o modelo principal; em alta demanda (429/5xx, ex.: 503 do Google),
// espera 2s, tenta de novo e, se continuar falhando, usa o modelo reserva.
// Só lança erro se tudo falhar — quem chama trata com o fallback.
async function chamarGemini(contents) {
  const tentativas = [GEMINI_MODEL, GEMINI_MODEL, GEMINI_MODEL_FALLBACK];
  let ultimoErro;
  for (let i = 0; i < tentativas.length; i++) {
    try {
      return await chamarGeminiModelo(tentativas[i], contents);
    } catch (e) {
      ultimoErro = e;
      const temporario = e.status === 429 || (e.status >= 500 && e.status < 600);
      console.error(`[gemini] tentativa ${i + 1} (${tentativas[i]}) falhou:`, e.message);
      if (!temporario || i === tentativas.length - 1) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw ultimoErro;
}

// Mantém só as últimas HISTORICO_MAX mensagens e garante que o histórico
// comece com uma mensagem do cliente (role 'user').
function limitarHistorico(historico) {
  let limitado = historico.slice(-HISTORICO_MAX);
  while (limitado.length && limitado[0].role !== 'user') {
    limitado = limitado.slice(1);
  }
  return limitado;
}

// ---------------------------------------------------------------------------
// Processamento de uma mensagem recebida
// ---------------------------------------------------------------------------
async function processarMensagem(remetente, textoRecebido) {
  const texto = (textoRecebido || '').trim();
  if (!texto) return;

  // Se o Leonardo assumiu a conversa pelo app, o bot não responde.
  // A mensagem entra no histórico para o bot ter contexto quando voltar.
  if (await estaPausada(remetente)) {
    const historico = historicos.get(remetente) || [];
    historico.push({ role: 'user', parts: [{ text: texto }] });
    historicos.set(remetente, limitarHistorico(historico));
    console.log(`[pausa] mensagem de ${remetente} sem resposta do bot (Leonardo no atendimento)`);
    return;
  }

  // MENU a qualquer momento limpa o histórico e recomeça a conversa.
  if (normalizar(texto) === 'menu') {
    historicos.delete(remetente);
    await enviarWhatsApp(remetente, SAUDACAO);
    return;
  }

  const historico = historicos.get(remetente) || [];
  historico.push({ role: 'user', parts: [{ text: texto }] });

  // Sem chave da IA, ou se a chamada falhar: fallback amigável.
  if (!GEMINI_API_KEY) {
    console.error('[gemini] GEMINI_API_KEY não definida — respondendo com fallback');
    historico.push({ role: 'model', parts: [{ text: FALLBACK }] });
    historicos.set(remetente, limitarHistorico(historico));
    await enviarWhatsApp(remetente, FALLBACK);
    return;
  }

  let respostaIA;
  try {
    respostaIA = await chamarGemini(limitarHistorico(historico));
  } catch (e) {
    console.error('[gemini] erro ao gerar resposta:', e.message);
    historico.push({ role: 'model', parts: [{ text: FALLBACK }] });
    historicos.set(remetente, limitarHistorico(historico));
    await enviarWhatsApp(remetente, FALLBACK);
    return;
  }

  // Detecta o marcador de lead, registra e remove antes de enviar.
  let textoParaCliente = respostaIA;
  const marcadorLead = /\[LEAD:\s*nome=([^;\]]*);\s*interesse=([^\]]*)\]/g;
  let m;
  while ((m = marcadorLead.exec(respostaIA)) !== null) {
    registrarLead(`NOVO LEAD — IA | Nome: ${m[1].trim()} | Interesse: ${m[2].trim()} | Telefone: ${remetente}`);
  }
  textoParaCliente = textoParaCliente.replace(marcadorLead, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!textoParaCliente) {
    textoParaCliente = 'Perfeito, já anotei aqui! O Leonardo vai te chamar. Obrigado!';
  }

  historico.push({ role: 'model', parts: [{ text: respostaIA }] });
  historicos.set(remetente, limitarHistorico(historico));
  await enviarWhatsApp(remetente, textoParaCliente);
}

// ---------------------------------------------------------------------------
// Servidor HTTP
// ---------------------------------------------------------------------------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // Saúde / checagem rápida
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, servico: 'chatbot-whatsapp-imoveis', phone_number_id: PHONE_NUMBER_ID }));
    return;
  }

  // GET /privacidade — Política de Privacidade do atendimento via WhatsApp
  // (URL exigida pela Meta para publicar o app; servida pelo próprio bot)
  if (req.method === 'GET' && url.pathname === '/privacidade') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Política de Privacidade — Leonardo Grativol Imóveis</title>
</head>
<body>
<h1>Política de Privacidade</h1>
<p><strong>Última atualização:</strong> 11 de dezembro de 2026.</p>

<h2>1. Quem é o responsável</h2>
<p>Leonardo Grativol de Carvalho — Leonardo Grativol Imóveis, corretor de imóveis em Armação dos Búzios/RJ, CRECI-RJ 105912. Site: https://leonardogrativolimoveis.com/. E-mail de contato: leogrativol13@gmail.com. Atendimento pelo WhatsApp: (22) 99796-6325.</p>

<h2>2. Quais dados coletamos</h2>
<p>Quando você conversa com nosso atendimento pelo WhatsApp, coletamos apenas as informações que você informa na conversa: número de WhatsApp, nome, bairro e tipo de imóvel procurado ou ofertado, faixa de preço, quantidade de quartos, finalidade (morar ou investir/temporada) e, no caso de quem quer vender, endereço do imóvel, metragem e fotos, quando enviadas.</p>

<h2>3. Para que usamos os dados</h2>
<p>Os dados são usados exclusivamente para o atendimento: entender o que você procura ou oferta, apresentar imóveis compatíveis, agendar visitas ou avaliações e permitir o retorno do corretor. Não usamos os dados para nenhuma outra finalidade.</p>

<h2>4. Compartilhamento</h2>
<p>Não vendemos, alugamos nem compartilhamos seus dados com terceiros. A única exceção é a Meta/WhatsApp, que opera o envio e o recebimento das mensagens, conforme os termos e a política de privacidade do próprio WhatsApp.</p>

<h2>5. Retenção</h2>
<p>Os dados das conversas ficam guardados apenas pelo tempo necessário ao atendimento e ao acompanhamento da negociação. Depois disso, podem ser apagados, a pedido do titular, conforme o item 6.</p>

<h2>6. Seus direitos (LGPD)</h2>
<p>Conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018), você pode pedir acesso, correção ou exclusão dos seus dados, bem como a confirmação de que eles existem. Para isso, basta mandar uma mensagem pelo próprio WhatsApp (22) 99796-6325 ou enviar um e-mail para leogrativol13@gmail.com.</p>

<h2>7. Alterações</h2>
<p>Esta política pode ser atualizada. A data da última atualização está no início desta página.</p>
</body>
</html>`);
    return;
  }

  // GET /webhook — verificação da Meta
  if (req.method === 'GET' && url.pathname === '/webhook') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    if (mode === 'subscribe' && token && VERIFY_TOKEN && token === VERIFY_TOKEN) {
      console.log('[webhook] verificação OK');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(challenge);
    } else {
      console.warn('[webhook] verificação falhou (mode/token inválido ou VERIFY_TOKEN não configurado)');
      res.writeHead(403);
      res.end('Forbidden');
    }
    return;
  }

  // POST /webhook — mensagens do WhatsApp Cloud API
  if (req.method === 'POST' && url.pathname === '/webhook') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      // Responder 200 rápido, antes de processar.
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('OK');
      let payload;
      try {
        payload = JSON.parse(body || '{}');
      } catch (e) {
        console.error('[webhook] JSON inválido:', e.message);
        return;
      }
      // Percorre as mensagens recebidas (texto).
      const entries = payload.entry || [];
      for (const entry of entries) {
        for (const change of entry.changes || []) {
          const value = change.value || {};
          // Mensagem que o Leonardo enviou manualmente pelo app
          // WhatsApp Business: pausa o bot naquela conversa e guarda
          // o texto dele no histórico como contexto.
          if (change.field === 'smb_message_echoes') {
            for (const echo of value.message_echoes || []) {
              if (echo.to) {
                pausarConversa(echo.to);
                const textoManual = echo.text && echo.text.body;
                if (textoManual) {
                  const historico = historicos.get(echo.to) || [];
                  historico.push({ role: 'model', parts: [{ text: textoManual }] });
                  historicos.set(echo.to, limitarHistorico(historico));
                }
              }
            }
            continue;
          }
          for (const msg of value.messages || []) {
            if (msg.type === 'text' && msg.text && msg.text.body) {
              processarMensagem(msg.from, msg.text.body).catch((e) =>
                console.error('[processar] erro:', e)
              );
            } else {
              console.log('[webhook] mensagem não-texto ignorada:', msg.type, 'de', msg.from);
            }
          }
        }
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`Chatbot WhatsApp — Leonardo Grativol Imóveis`);
  console.log(`Ouvindo em http://localhost:${PORT} (GET /webhook, POST /webhook)`);
  console.log(`VERIFY_TOKEN configurado: ${VERIFY_TOKEN ? 'sim' : 'NÃO — defina a variável de ambiente'}`);
  console.log(`WHATSAPP_TOKEN configurado: ${WHATSAPP_TOKEN ? 'sim' : 'não — envios serão apenas logados (simulado)'}`);
  console.log(`GEMINI_API_KEY configurada: ${GEMINI_API_KEY ? 'sim' : 'NÃO — respostas serão o fallback de instabilidade'} (modelo: ${GEMINI_MODEL})`);
});
