// Chatbot WhatsApp — Leonardo Grativol Imóveis (Búzios)
// Servidor do bot — WhatsApp Cloud API (Meta)
// Número do bot: (22) 99796-6325
// Phone Number ID: 944215075433429 | App ID: 1141422195193576
// Fluxo de referência: ~/workspace/your_files/chatbot-whatsapp-imoveis-fluxo.md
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
  const linha = `[${new Date().toISOString()}] ${resumo}\n`;
  fs.appendFileSync(LEADS_LOG, linha);
  console.log('[LEAD]', resumo);
}

// ---------------------------------------------------------------------------
// Textos do fluxo (exatamente como no documento de fluxo)
// ---------------------------------------------------------------------------
const MENU = `Olá! Aqui é o atendimento da Leonardo Grativol Imóveis, em Búzios. Como posso te ajudar?

1 — Quero comprar um imóvel
2 — Quero vender meu imóvel
3 — Falar com o Leonardo

Responda com o número da opção.`;

const PERGUNTAS = {
  comprar_bairro: 'Qual bairro você procura? Geribá, Pórtico, Tucuns, São José, Ossos, Centro, Manguinhos, Ferradura, João Fernandes, Praia da Armação ou outro?',
  comprar_tipo: 'Que tipo de imóvel? Casa, apartamento ou terreno?',
  comprar_faixa: 'Qual a faixa de preço? 1 — Até R$ 500 mil | 2 — R$ 500 mil a R$ 1 milhão | 3 — R$ 1 a 2 milhões | 4 — Acima de R$ 2 milhões',
  comprar_quartos: 'Quantos quartos você precisa?',
  comprar_finalidade: 'É para morar ou para investir / temporada?',
  comprar_nome: 'Qual o seu nome?',
  comprar_horario: 'Qual o melhor horário para o Leonardo te chamar e agendar uma visita?',
  vender_tipo: 'Que tipo de imóvel você quer vender? Casa, apartamento ou terreno?',
  vender_bairro: 'Em qual bairro fica? Geribá, Pórtico, Tucuns, São José, Ossos, Centro, Manguinhos, Ferradura, João Fernandes, Praia da Armação ou outro?',
  vender_endereco: 'Qual o endereço?',
  vender_metragem: 'Qual a metragem e quantos quartos?',
  vender_preco: 'Qual preço você pretende pedir?',
  vender_fotos: 'Você já tem fotos do imóvel? (Se sim, pode mandar aqui.)',
  vender_nome: 'Qual o seu nome?',
  vender_horario: 'Qual o melhor horário para o Leonardo te chamar e agendar uma avaliação?',
  contato_nome: 'Claro! Me diz só o seu nome e o assunto, que eu aviso o Leonardo e ele te responde assim que puder.',
  contato_assunto: 'E qual é o assunto?',
};

// ---------------------------------------------------------------------------
// Máquina de estados por remetente (EM MEMÓRIA)
// Em produção, o ideal seria persistente (banco/Redis), para o estado
// sobreviver a reinícios do servidor. Aqui é em memória por simplicidade.
// ---------------------------------------------------------------------------
const sessoes = new Map(); // telefone -> { estado, dados }

function novaSessao() {
  return { estado: 'menu', dados: {} };
}

function normalizar(s) {
  return (s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const FAIXAS = {
  1: { rotulo: 'Até R$ 500 mil', min: 0, max: 500000 },
  2: { rotulo: 'R$ 500 mil a R$ 1 milhão', min: 500000, max: 1000000 },
  3: { rotulo: 'R$ 1 a 2 milhões', min: 1000000, max: 2000000 },
  4: { rotulo: 'Acima de R$ 2 milhões', min: 2000000, max: Infinity },
};

function buscarImoveis(dados) {
  const catalogo = carregarCatalogo();
  const bairro = normalizar(dados.bairro);
  const tipo = normalizar(dados.tipo);
  const faixa = FAIXAS[dados.faixa] || null;
  const quartos = parseInt(dados.quartos, 10) || 0;
  return catalogo
    .filter((im) => {
      // Bairro: aceita correspondência parcial ("Pórtico" casa com "Pórtico de Búzios").
      if (bairro && bairro !== 'outro' && !(normalizar(im.bairro).includes(bairro) || bairro.includes(normalizar(im.bairro)))) return false;
      if (tipo && normalizar(im.tipo) !== tipo) return false;
      if (faixa && (im.preco < faixa.min || im.preco > faixa.max)) return false;
      if (quartos && (im.quartos || 0) < quartos) return false;
      return true;
    })
    .slice(0, 3);
}

function formatarImovel(im) {
  const preco = Number(im.preco).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  const detalhes = [];
  if (im.area_m2) detalhes.push(`${im.area_m2} m²`);
  if (im.quartos) detalhes.push(`${im.quartos} quarto(s)`);
  detalhes.push(preco);
  const linhas = [`${im.titulo} — ${im.bairro}`, detalhes.join(', ')];
  if (im.descricao) linhas.push(im.descricao);
  if (im.link) linhas.push(`Ver mais: ${im.link}`);
  return linhas.join('\n');
}

// ---------------------------------------------------------------------------
// Processamento de uma mensagem recebida
// ---------------------------------------------------------------------------
async function processarMensagem(remetente, textoRecebido) {
  const texto = (textoRecebido || '').trim();
  const textoNorm = normalizar(texto);

  let sessao = sessoes.get(remetente);
  if (!sessao) {
    sessao = novaSessao();
    sessoes.set(remetente, sessao);
  }

  // MENU a qualquer momento volta ao início.
  if (textoNorm === 'menu') {
    sessoes.set(remetente, novaSessao());
    await enviarWhatsApp(remetente, MENU);
    return;
  }

  const { estado, dados } = sessao;
  const responder = (msg) => enviarWhatsApp(remetente, msg);
  const avancar = (proximoEstado) => {
    sessao.estado = proximoEstado;
    return responder(PERGUNTAS[proximoEstado]);
  };

  switch (estado) {
    case 'menu': {
      // Primeira mensagem (oi, bom dia, qualquer saudação) mostra o menu.
      // Também aceita "1 — quero comprar" e afins: procura o dígito 1, 2 ou 3.
      const opcao = textoNorm.match(/^[123]\b/) ? textoNorm[0] : (['1', '2', '3'].find((d) => textoNorm === d) || null);
      if (opcao === '1') {
        sessao.estado = 'comprar_bairro';
        await responder(PERGUNTAS.comprar_bairro);
      } else if (opcao === '2') {
        sessao.estado = 'vender_tipo';
        await responder(PERGUNTAS.vender_tipo);
      } else if (opcao === '3') {
        sessao.estado = 'contato_nome';
        await responder(PERGUNTAS.contato_nome);
      } else {
        await responder(MENU);
      }
      return;
    }

    // ---- Trilha de compra ----
    case 'comprar_bairro':
      dados.bairro = texto;
      await avancar('comprar_tipo');
      return;
    case 'comprar_tipo':
      dados.tipo = texto;
      await avancar('comprar_faixa');
      return;
    case 'comprar_faixa': {
      const n = parseInt(textoNorm, 10);
      if (!FAIXAS[n]) {
        await responder('Por favor, responda com o número da faixa: 1 — Até R$ 500 mil | 2 — R$ 500 mil a R$ 1 milhão | 3 — R$ 1 a 2 milhões | 4 — Acima de R$ 2 milhões');
        return;
      }
      dados.faixa = n;
      dados.faixa_rotulo = FAIXAS[n].rotulo;
      await avancar('comprar_quartos');
      return;
    }
    case 'comprar_quartos':
      dados.quartos = texto;
      await avancar('comprar_finalidade');
      return;
    case 'comprar_finalidade':
      dados.finalidade = texto;
      await avancar('comprar_nome');
      return;
    case 'comprar_nome':
      dados.nome = texto;
      await avancar('comprar_horario');
      return;
    case 'comprar_horario': {
      dados.horario = texto;
      // Catálogo: até 3 imóveis compatíveis (bairro, tipo, faixa, quartos).
      const matches = buscarImoveis(dados);
      if (matches.length > 0) {
        const lista = matches.map(formatarImovel).join('\n\n');
        await responder(`Encontrei estes imóveis que combinam com o que você procura:\n\n${lista}\n\nÓtimo! Quer agendar uma visita em algum deles? Me diz o melhor dia e horário, e o Leonardo confirma com você.`);
      } else {
        await responder('Sem problema — não tenho um imóvel exatamente assim no catálogo agora, mas o Leonardo vai te chamar e pode buscar um para você. Quer deixar o melhor dia e horário para a visita?');
      }
      sessao.estado = 'comprar_visita';
      return;
    }
    case 'comprar_visita': {
      dados.visita = texto;
      await responder(`Perfeito, ${dados.nome}! Já anotei tudo e o Leonardo vai te chamar para agendar a visita. Obrigado!`);
      registrarLead(
        `NOVO LEAD — COMPRA | Nome: ${dados.nome} | Bairro: ${dados.bairro} | Tipo: ${dados.tipo} | Faixa de preço: ${dados.faixa_rotulo} | Quartos: ${dados.quartos} | Morar/Investir: ${dados.finalidade} | Melhor horário: ${dados.horario} | Visita: ${dados.visita} | Telefone: ${remetente}`
      );
      sessoes.delete(remetente);
      return;
    }

    // ---- Trilha de venda ----
    case 'vender_tipo':
      dados.tipo = texto;
      await avancar('vender_bairro');
      return;
    case 'vender_bairro':
      dados.bairro = texto;
      await avancar('vender_endereco');
      return;
    case 'vender_endereco':
      dados.endereco = texto;
      await avancar('vender_metragem');
      return;
    case 'vender_metragem':
      dados.metragem = texto;
      await avancar('vender_preco');
      return;
    case 'vender_preco':
      dados.preco = texto;
      await avancar('vender_fotos');
      return;
    case 'vender_fotos':
      dados.fotos = texto;
      await avancar('vender_nome');
      return;
    case 'vender_nome':
      dados.nome = texto;
      await avancar('vender_horario');
      return;
    case 'vender_horario': {
      dados.horario = texto;
      await responder(`Perfeito, ${dados.nome}! Já anotei tudo. O Leonardo vai te chamar para agendar a avaliação — visita, fotos e vídeo com drone. Obrigado!`);
      registrarLead(
        `NOVA CAPTAÇÃO — VENDA | Nome: ${dados.nome} | Tipo: ${dados.tipo} | Bairro: ${dados.bairro} | Endereço: ${dados.endereco} | Metragem/Quartos: ${dados.metragem} | Preço pretendido: ${dados.preco} | Fotos: ${dados.fotos} | Melhor horário: ${dados.horario} | Telefone: ${remetente}`
      );
      sessoes.delete(remetente);
      return;
    }

    // ---- Contato direto ----
    case 'contato_nome':
      dados.nome = texto;
      sessao.estado = 'contato_assunto';
      await responder(PERGUNTAS.contato_assunto);
      return;
    case 'contato_assunto': {
      dados.assunto = texto;
      await responder(`Obrigado, ${dados.nome}! Já avisei o Leonardo e ele te responde assim que puder.`);
      registrarLead(
        `CONTATO DIRETO | Nome: ${dados.nome} | Assunto: ${dados.assunto} | Telefone: ${remetente}`
      );
      sessoes.delete(remetente);
      return;
    }

    default:
      sessoes.set(remetente, novaSessao());
      await responder(MENU);
  }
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
});
