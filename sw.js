/**
 * Service Worker - Cultura Castro
 *
 * Caminhos: todos relativos ("./..."), resolvidos a partir do local deste arquivo.
 * Assim o mesmo código funciona em http://localhost:8000/ e em
 * https://usuario.github.io/repositorio/ (GitHub Pages em subcaminho).
 *
 * Estratégias de cache:
 *  - Arquivos em ./data/ (JSON de notícias, eventos etc.): NETWORK-FIRST
 *    Tenta sempre a rede para mostrar o conteúdo mais recente; se não houver
 *    internet, usa a última cópia salva em cache.
 *  - Demais arquivos (HTML, CSS, JS, ícones, imagens): CACHE-FIRST
 *    Responde instantaneamente do cache; só vai à rede se o arquivo não estiver salvo.
 *
 * IMPORTANTE: ao alterar HTML/CSS/JS, aumente a VERSAO abaixo para que os
 * usuários recebam os arquivos novos (o cache antigo é apagado na ativação).
 */

const VERSAO = 'v32';

// Endereços absolutos calculados a partir do escopo do Service Worker
// (ex.: "https://usuario.github.io/repositorio/"). Nada depende da raiz do domínio.
const ESCOPO = new URL('./', self.registration ? self.registration.scope : self.location.href).href;
const PASTA_DADOS = new URL('./data/', ESCOPO).href;
const PAGINA_INICIAL = new URL('./index.html', ESCOPO).href;
const CACHE_ESTATICO = `cultura-castro-estatico-${VERSAO}`;
const CACHE_DADOS = `cultura-castro-dados-${VERSAO}`;

// "Casca" do aplicativo: salva na instalação para funcionar offline desde o início.
// Caminhos relativos ao local do sw.js (funciona também em subpastas, ex.: GitHub Pages).
const ARQUIVOS_ESTATICOS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/galeria.js',
  './js/pdf-folha.js',
  './js/passatempos.js',
  './js/leitor-sapolandia.js',
  './js/aventura-sapolandia.js',
  './js/app.js',
  './sapolandia-campos-gerais.html',
  './jogos/trilha-do-tropeiro/index.html',
  './jogos/trilha-do-tropeiro/three.min.js',
  './jogos/trilha-do-tropeiro/sapolandia-tropeiro.png',
  './jogos/salto-rio-iapo/index.html',
  './jogos/salto-rio-iapo/manifest.json',
  './jogos/salto-rio-iapo/sw.js',
  './jogos/salto-rio-iapo/css/style.css',
  './jogos/salto-rio-iapo/data/game-data.json',
  './jogos/salto-rio-iapo/js/main.js',
  './jogos/salto-rio-iapo/js/state.js',
  './jogos/salto-rio-iapo/js/physics.js',
  './jogos/salto-rio-iapo/js/renderer.js',
  './jogos/salto-rio-iapo/js/audio.js',
  './jogos/salto-rio-iapo/js/ui.js',
  './jogos/salto-rio-iapo/assets/icons/icon.svg',
  './jogos/salto-rio-iapo/assets/icons/icon-192.png',
  './jogos/salto-rio-iapo/assets/icons/icon-512.png',
  './jogos/salto-rio-iapo/assets/icons/icon-maskable-512.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './img/turminha-letreiro.webp',
  './img/placeholder.svg',
  './img/turma/capivara.webp',
  './img/turma/capivara-boia.webp',
  './img/turma/capitao.webp',
  './img/turma/chico.webp',
  './img/turma/seo-nene.webp',
  './img/turma/turminha-logo.webp',
  './fonts/bebas-neue.woff2',
  './fonts/poppins-400.woff2',
  './fonts/poppins-400-italico.woff2',
  './fonts/poppins-600.woff2',
  './fonts/poppins-700.woff2'
];

// Dados iniciais: também salvos na instalação, para que o primeiro uso offline tenha conteúdo.
const ARQUIVOS_DADOS = [
  './data/noticias.json',
  './data/eventos.json',
  './data/galeria.json',
  './data/sapolandia.json'
];

/* ---------- Instalação: pré-carrega os arquivos ---------- */
// cache: 'reload' busca direto no servidor, sem passar pelo cache do navegador
// (o GitHub Pages manda guardar por 10 min; sem isso, a versão nova podia salvar arquivos velhos)
const buscarNovos = (lista) => lista.map((url) => new Request(url, { cache: 'reload' }));

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    Promise.all([
      caches.open(CACHE_ESTATICO).then((cache) => cache.addAll(buscarNovos(ARQUIVOS_ESTATICOS))),
      caches.open(CACHE_DADOS).then((cache) => cache.addAll(buscarNovos(ARQUIVOS_DADOS)))
    ]).then(() => self.skipWaiting()) // ativa a nova versão sem esperar fechar as abas
  );
});

/* ---------- Ativação: remove caches de versões antigas ---------- */
self.addEventListener('activate', (evento) => {
  const cachesValidos = [CACHE_ESTATICO, CACHE_DADOS];
  evento.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(
        nomes
          .filter((nome) => nome.startsWith('cultura-castro-') && !cachesValidos.includes(nome))
          .map((nome) => caches.delete(nome))
      ))
      .then(() => self.clients.claim()) // passa a controlar as páginas já abertas
  );
});

/* ---------- Interceptação das requisições ---------- */
self.addEventListener('fetch', (evento) => {
  const requisicao = evento.request;

  // Só tratamos GET dentro da pasta do app; o resto (outros sites, outros
  // repositórios no mesmo domínio github.io) segue direto para a rede.
  if (requisicao.method !== 'GET') return;
  if (!requisicao.url.startsWith(ESCOPO)) return;

  if (requisicao.url.startsWith(PASTA_DADOS)) {
    evento.respondWith(networkFirst(requisicao));
  } else {
    evento.respondWith(cacheFirst(requisicao));
  }
});

/**
 * Network-First: rede primeiro; em caso de falha, usa o cache.
 * A resposta da rede atualiza o cache para o próximo acesso offline.
 */
async function networkFirst(requisicao) {
  const cache = await caches.open(CACHE_DADOS);
  try {
    // cache: 'no-store' evita que o cache HTTP do navegador devolva um JSON antigo
    const resposta = await fetch(requisicao, { cache: 'no-store' });
    if (resposta.ok) {
      cache.put(requisicao, resposta.clone());
    }
    return resposta;
  } catch (erro) {
    // ignoreSearch: encontra o arquivo mesmo se a URL tiver parâmetros (ex.: ?t=123)
    const emCache = await cache.match(requisicao, { ignoreSearch: true });
    if (emCache) return emCache;
    return new Response(
      JSON.stringify({ erro: 'Sem conexão e sem dados salvos.' }),
      { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
    );
  }
}

/**
 * Cache-First: cache primeiro; se não houver, busca na rede e salva.
 * Para navegação offline sem cache, devolve o index.html (app de página única).
 */
async function cacheFirst(requisicao) {
  const emCache = await caches.match(requisicao, { ignoreSearch: requisicao.mode === 'navigate' });
  if (emCache) return emCache;

  try {
    const resposta = await fetch(requisicao);
    if (resposta.ok && resposta.type === 'basic') {
      const cache = await caches.open(CACHE_ESTATICO);
      cache.put(requisicao, resposta.clone());
    }
    return resposta;
  } catch (erro) {
    if (requisicao.mode === 'navigate') {
      const paginaInicial = await caches.match(PAGINA_INICIAL);
      if (paginaInicial) return paginaInicial;
    }
    return new Response('Conteúdo indisponível offline.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}
