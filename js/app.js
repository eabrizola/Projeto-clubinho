/**
 * Cultura Castro - Lógica principal do aplicativo (JavaScript puro)
 *
 * Responsabilidades:
 *  1. Navegação por abas (padrão ARIA "tabs", com suporte a teclado e #hash na URL)
 *  2. Carregamento dos dados JSON de /data/ (sob demanda, na primeira visita a cada aba)
 *  3. Renderização segura do conteúdo (sem innerHTML com dados externos, evitando XSS)
 *  4. Ajuste de tamanho de fonte (salvo no aparelho)
 *  5. Aviso de modo offline e registro do Service Worker
 */
(function () {
  'use strict';

  /* ======================================================================
     Configurações
     ====================================================================== */

  // Arquivos de dados de cada aba.
  // Caminhos relativos ("./"), nunca "/data/...": no GitHub Pages o site fica em
  // um subcaminho (https://usuario.github.io/repositorio/) e "/" apontaria para o lugar errado.
  const ARQUIVOS = {
    jornalzinho: './data/noticias.json',
    eventos: './data/eventos.json',
    galeria: './data/galeria.json',
    clubinho: './data/sapolandia.json'
  };

  // Como cada conteúdo é chamado nas mensagens de erro ("Não foi possível carregar …")
  const NOMES_CONTEUDO = {
    jornalzinho: 'as notícias do Jornalzinho',
    eventos: 'a agenda de eventos',
    galeria: 'as fotos da Galeria',
    clubinho: 'as historinhas de Sapolândia'
  };

  // Contêiner onde cada aba desenha seu conteúdo
  const CONTEINERES = {
    jornalzinho: 'lista-noticias',
    eventos: 'lista-eventos',
    galeria: 'lista-galeria',
    clubinho: 'conteudo-clubinho'
  };

  // Escala de fonte em % (100 = padrão do navegador, que já respeita a preferência do usuário)
  const ESCALAS_FONTE = [87.5, 100, 112.5, 125, 150, 175];
  const ESCALA_PADRAO_INDICE = 1;
  const CHAVE_FONTE = 'culturaCastro.escalaFonte';

  const IMAGEM_RESERVA = './img/placeholder.svg';

  // Abas cujos dados já foram carregados com sucesso
  const abasCarregadas = new Set();

  /* ======================================================================
     Utilitários
     ====================================================================== */

  /**
   * Cria um elemento HTML de forma segura.
   * @param {string} tag - nome da tag
   * @param {Object} [atributos] - atributos; "texto" define o textContent
   * @param {Array<Node|string>} [filhos] - nós filhos
   */
  function criar(tag, atributos, filhos) {
    const elemento = document.createElement(tag);
    Object.entries(atributos || {}).forEach(([nome, valor]) => {
      if (valor === undefined || valor === null || valor === false) return;
      if (nome === 'texto') elemento.textContent = valor;
      else if (nome === 'classe') elemento.className = valor;
      else elemento.setAttribute(nome, valor === true ? '' : valor);
    });
    (filhos || []).forEach((filho) => {
      if (filho) elemento.append(filho);
    });
    return elemento;
  }

  /** Envia uma mensagem para o leitor de tela pela região aria-live. */
  function anunciar(mensagem) {
    const regiao = document.getElementById('anuncio');
    regiao.textContent = '';
    // pequeno atraso garante que o leitor perceba a mudança mesmo com texto repetido
    window.setTimeout(() => { regiao.textContent = mensagem; }, 50);
  }

  /** Formata uma data ISO (AAAA-MM-DD ou com hora) em português. */
  function formatarData(iso, comHora) {
    // Datas sem hora são tratadas como meio-dia local para evitar mudar de dia pelo fuso
    const data = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
    if (Number.isNaN(data.getTime())) return iso;
    const opcoes = { day: 'numeric', month: 'long', year: 'numeric' };
    if (comHora) {
      opcoes.weekday = 'long';
      opcoes.hour = '2-digit';
      opcoes.minute = '2-digit';
    }
    return new Intl.DateTimeFormat('pt-BR', opcoes).format(data);
  }

  /** "sábado, 5 de dezembro de 2026" a partir de AAAA-MM-DD. */
  function formatarDataComDiaDaSemana(iso) {
    const data = new Date(iso + 'T12:00:00');
    if (Number.isNaN(data.getTime())) return iso;
    return new Intl.DateTimeFormat('pt-BR', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    }).format(data);
  }

  /** Cria uma imagem com texto alternativo e imagem reserva em caso de erro. */
  function criarImagem(src, alt, classe) {
    const imagem = criar('img', {
      src: src || IMAGEM_RESERVA,
      alt: alt || '',             // alt vazio = imagem decorativa (ignorada pelo leitor)
      classe: classe,
      loading: 'lazy',
      decoding: 'async'
    });
    // Se o arquivo ainda não existir, mostra a imagem reserva (inteira, sem cortes)
    imagem.addEventListener('error', function trocar() {
      imagem.removeEventListener('error', trocar);
      imagem.classList.add('imagem--reserva');
      imagem.src = IMAGEM_RESERVA;
    });
    return imagem;
  }

  /** Mostra uma mensagem (carregando, vazio ou erro) dentro do contêiner. */
  function mostrarMensagem(conteiner, texto, aoTentarNovamente) {
    const filhos = [criar('p', { texto: texto })];
    if (aoTentarNovamente) {
      const botao = criar('button', { type: 'button', classe: 'botao', texto: 'Tentar novamente' });
      botao.addEventListener('click', aoTentarNovamente);
      filhos.push(botao);
    }
    conteiner.replaceChildren(
      criar('div', {
        classe: 'mensagem' + (aoTentarNovamente ? ' mensagem--erro' : ''),
        role: aoTentarNovamente ? 'alert' : null
      }, filhos)
    );
  }

  /* ======================================================================
     Carregamento de dados
     ====================================================================== */

  /**
   * Busca um arquivo JSON e devolve os dados já convertidos.
   * - Lança erro se o servidor responder com falha (404, 500…): checagem de response.ok.
   * - resposta.json() lança SyntaxError se o arquivo tiver erro de digitação.
   * O Service Worker aplica Network-First: com internet vem a versão mais nova;
   * sem internet, vem a última versão salva.
   */
  async function buscarJson(caminho) {
    const resposta = await fetch(caminho);
    if (!resposta.ok) throw new Error('HTTP ' + resposta.status + ' ao buscar ' + caminho);
    return resposta.json();
  }

  /** Mostra "Carregando…" no contêiner da aba e o devolve. */
  function iniciarCarregamento(aba) {
    const conteiner = document.getElementById(CONTEINERES[aba]);
    conteiner.setAttribute('aria-busy', 'true');
    mostrarMensagem(conteiner, 'Carregando…');
    return conteiner;
  }

  /**
   * Mensagem amigável de erro, com botão "Tentar novamente".
   * O detalhe técnico vai só para o console (útil para a equipe que edita os JSON).
   */
  function mostrarErroDeCarregamento(aba, conteiner, erro) {
    const tipo = erro instanceof SyntaxError ? 'JSON com erro de formatação' : 'falha de rede ou arquivo ausente';
    console.error('[' + ARQUIVOS[aba] + '] ' + tipo + ':', erro);
    mostrarMensagem(
      conteiner,
      'Não foi possível carregar ' + NOMES_CONTEUDO[aba] + ' no momento. ' +
      'Verifique sua conexão e tente novamente daqui a pouco.',
      () => carregarAba(aba)
    );
  }

  /*
   * Quatro carregadores independentes: um erro em um arquivo afeta apenas a
   * própria aba. Cada um devolve true quando o conteúdo foi desenhado.
   */

  /** Jornalzinho: data/noticias.json */
  async function carregarNoticias() {
    const conteiner = iniciarCarregamento('jornalzinho');
    try {
      renderizarNoticias(conteiner, await buscarJson(ARQUIVOS.jornalzinho));
      return true;
    } catch (erro) {
      mostrarErroDeCarregamento('jornalzinho', conteiner, erro);
      return false;
    } finally {
      conteiner.setAttribute('aria-busy', 'false');
    }
  }

  /** Eventos: data/eventos.json */
  async function carregarEventos() {
    const conteiner = iniciarCarregamento('eventos');
    try {
      renderizarEventos(conteiner, await buscarJson(ARQUIVOS.eventos));
      return true;
    } catch (erro) {
      mostrarErroDeCarregamento('eventos', conteiner, erro);
      return false;
    } finally {
      conteiner.setAttribute('aria-busy', 'false');
    }
  }

  /** Galeria: data/galeria.json */
  async function carregarGaleria() {
    const conteiner = iniciarCarregamento('galeria');
    try {
      renderizarGaleria(conteiner, await buscarJson(ARQUIVOS.galeria));
      return true;
    } catch (erro) {
      mostrarErroDeCarregamento('galeria', conteiner, erro);
      return false;
    } finally {
      conteiner.setAttribute('aria-busy', 'false');
    }
  }

  /** Clubinho de Sapolândia: data/sapolandia.json */
  async function carregarSapolandia() {
    const conteiner = iniciarCarregamento('clubinho');
    try {
      renderizarClubinho(conteiner, await buscarJson(ARQUIVOS.clubinho));
      return true;
    } catch (erro) {
      mostrarErroDeCarregamento('clubinho', conteiner, erro);
      return false;
    } finally {
      conteiner.setAttribute('aria-busy', 'false');
    }
  }

  const CARREGADORES = {
    jornalzinho: carregarNoticias,
    eventos: carregarEventos,
    galeria: carregarGaleria,
    clubinho: carregarSapolandia
  };

  // Abas com carregamento em andamento (evita buscar o mesmo arquivo duas vezes)
  const abasCarregando = new Set();

  /** Carrega a aba só na primeira visita (ou de novo, se a anterior falhou). */
  async function carregarAba(aba) {
    if (abasCarregadas.has(aba) || abasCarregando.has(aba) || !CARREGADORES[aba]) return;
    abasCarregando.add(aba);
    const sucesso = await CARREGADORES[aba]();
    abasCarregando.delete(aba);
    if (sucesso) abasCarregadas.add(aba);
  }

  /* ======================================================================
     Renderização de cada aba
     ====================================================================== */

  /** Aceita o JSON como array (formato atual) ou como { itens: [...] } (formato antigo). */
  function listaDe(dados) {
    if (Array.isArray(dados)) return dados;
    return (dados && Array.isArray(dados.itens)) ? dados.itens : [];
  }

  /** Data de hoje no fuso do aparelho, no formato AAAA-MM-DD. */
  function hojeIso() {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  }

  /** Aba "Jornalzinho": lista de notícias, da mais recente para a mais antiga. */
  function renderizarNoticias(conteiner, dados) {
    const itens = listaDe(dados).slice().sort((a, b) => String(b.data).localeCompare(String(a.data)));
    if (!itens.length) return mostrarMensagem(conteiner, 'Nenhuma notícia publicada ainda.');

    const cartoes = itens.map((noticia) => {
      const idTitulo = 'noticia-' + noticia.id;
      const corpo = [
        noticia.categoria ? criar('span', { classe: 'etiqueta', texto: noticia.categoria }) : null,
        criar('h2', { classe: 'cartao__titulo', id: idTitulo, texto: noticia.titulo }),
        criar('p', { classe: 'cartao__meta' }, [
          'Publicado em ',
          criar('time', { datetime: noticia.data, texto: formatarData(noticia.data) })
        ]),
        criar('p', { classe: 'cartao__texto', texto: noticia.resumo })
      ];

      // Texto completo fica recolhido em <details> ("Ler mais")
      const conteudo = noticia.conteudo || noticia.texto;
      if (conteudo) {
        corpo.push(criar('details', { classe: 'ler-mais' }, [
          criar('summary', {}, [
            'Ler mais',
            criar('span', { classe: 'somente-leitor', texto: ': ' + noticia.titulo })
          ]),
          ...conteudo.split('\n\n').map((paragrafo) => criar('p', { texto: paragrafo }))
        ]));
      }

      return criar('article', { classe: 'cartao', 'aria-labelledby': idTitulo }, [
        noticia.imagem ? criarImagem(noticia.imagem, noticia.alt, 'cartao__imagem') : null,
        criar('div', { classe: 'cartao__corpo' }, corpo)
      ]);
    });

    conteiner.replaceChildren(...cartoes);
  }

  /** Aba "Eventos": somente eventos futuros, em ordem cronológica. */
  function renderizarEventos(conteiner, dados) {
    const hoje = hojeIso();
    // "inicio" combina dataInicio + horaInicio (ex.: 2026-12-05T10:00); eventos do dia de hoje continuam visíveis
    const itens = listaDe(dados)
      .map((evento) => Object.assign({}, evento, {
        inicio: evento.dataInicio ? evento.dataInicio + (evento.horaInicio ? 'T' + evento.horaInicio : '') : evento.inicio
      }))
      .filter((evento) => evento.inicio && evento.inicio.slice(0, 10) >= hoje)
      .sort((a, b) => a.inicio.localeCompare(b.inicio));

    if (!itens.length) return mostrarMensagem(conteiner, 'Nenhum evento agendado no momento. Volte em breve!');

    const cartoes = itens.map((evento) => {
      const idTitulo = 'evento-' + evento.id;
      const data = evento.inicio.slice(0, 10);
      const hora = evento.inicio.slice(11, 16); // "HH:MM" ou vazio
      // Data e horário em linhas separadas: mais fácil de ler e de ouvir no leitor de tela
      const dadosEvento = criar('dl', { classe: 'evento__dados' }, [
        criar('dt', { texto: 'Data' }),
        criar('dd', {}, [criar('time', { datetime: data, texto: formatarDataComDiaDaSemana(data) })]),
        hora ? criar('dt', { texto: 'Horário' }) : null,
        hora ? criar('dd', {}, [criar('time', { datetime: evento.inicio, texto: hora.replace(':', 'h') })]) : null,
        criar('dt', { texto: 'Onde' }),
        criar('dd', { texto: evento.local }),
        evento.classificacao ? criar('dt', { texto: 'Classificação' }) : null,
        evento.classificacao ? criar('dd', { texto: evento.classificacao }) : null
      ]);

      return criar('article', { classe: 'cartao', 'aria-labelledby': idTitulo }, [
        evento.imagem ? criarImagem(evento.imagem, evento.alt, 'cartao__imagem') : null,
        criar('div', { classe: 'cartao__corpo' }, [
          evento.categoria ? criar('span', { classe: 'etiqueta', texto: evento.categoria }) : null,
          evento.gratuito ? criar('span', { classe: 'etiqueta etiqueta--gratuito', texto: 'Gratuito' }) : null,
          criar('h2', { classe: 'cartao__titulo', id: idTitulo, texto: evento.titulo }),
          dadosEvento,
          criar('p', { classe: 'cartao__texto', texto: evento.descricao }),
          // Só aceita links https, para evitar URLs perigosas vindas do JSON
          /^https:\/\//.test(evento.linkAgenda || '')
            ? criar('a', {
              classe: 'botao botao--secundario',
              href: evento.linkAgenda,
              target: '_blank',
              rel: 'noopener noreferrer'
            }, [
              'Adicionar ao Google Agenda',
              criar('span', { classe: 'somente-leitor', texto: ': ' + evento.titulo + ' (abre em nova aba)' })
            ])
            : null
        ])
      ]);
    });

    conteiner.replaceChildren(...cartoes);
  }

  /**
   * Aba "Galeria": entrega as fotos ao módulo js/galeria.js (filtros, grade e
   * visualização ampliada). Se o módulo faltar, o erro cai no try/catch de
   * carregarGaleria(), que mostra a mensagem amigável sem afetar as outras abas.
   */
  function renderizarGaleria(conteiner, dados) {
    if (!window.GaleriaCastro) throw new Error('Módulo js/galeria.js não carregado.');
    window.GaleriaCastro.montar(conteiner, listaDe(dados));
  }

  /**
   * Aba "Clubinho": entrega os dados ao leitor interativo de Sapolândia
   * (js/leitor-sapolandia.js). Se o módulo não carregou ou o JSON não for uma
   * lista, o erro cai no try/catch de carregarSapolandia(), que mostra a
   * mensagem amigável sem afetar as outras abas.
   */
  function renderizarClubinho(conteiner, dados) {
    if (!window.LeitorSapolandia) throw new Error('Módulo js/leitor-sapolandia.js não carregado.');
    if (!Array.isArray(dados)) throw new Error('data/sapolandia.json deve ser uma lista de histórias.');
    window.LeitorSapolandia.montar(conteiner, dados);
  }

  /* ======================================================================
     Navegação por abas
     ====================================================================== */

  const abas = Array.from(document.querySelectorAll('[role="tab"]'));

  /**
   * Ativa uma aba: atualiza atributos ARIA, mostra o painel e carrega os dados.
   * @param {string} nome - identificador da aba (data-aba)
   * @param {Object} [opcoes] - { focar: move o foco para a aba; atualizarUrl: grava #hash }
   */
  function ativarAba(nome, opcoes) {
    const config = Object.assign({ focar: false, atualizarUrl: true }, opcoes);
    const abaAlvo = abas.find((aba) => aba.dataset.aba === nome) || abas[0];

    abas.forEach((aba) => {
      const ativa = aba === abaAlvo;
      aba.setAttribute('aria-selected', String(ativa));
      // "roving tabindex": só a aba ativa entra na ordem do Tab
      aba.tabIndex = ativa ? 0 : -1;
      document.getElementById(aba.getAttribute('aria-controls')).hidden = !ativa;
    });

    if (config.focar) abaAlvo.focus();
    if (config.atualizarUrl && location.hash !== '#' + abaAlvo.dataset.aba) {
      history.replaceState(null, '', '#' + abaAlvo.dataset.aba);
    }

    window.scrollTo(0, 0);
    document.title = abaAlvo.textContent.trim() + ' - Cultura Castro';
    carregarAba(abaAlvo.dataset.aba);
  }

  // Clique / toque
  abas.forEach((aba) => {
    aba.addEventListener('click', () => {
      ativarAba(aba.dataset.aba);
      anunciar('Seção ' + aba.textContent.trim());
    });
  });

  // Teclado: setas, Home e End movem entre as abas (padrão WAI-ARIA).
  // A lista é vertical no computador e horizontal no celular: aceitamos os dois pares de setas.
  document.querySelector('[role="tablist"]').addEventListener('keydown', (evento) => {
    const atual = abas.indexOf(document.activeElement);
    if (atual === -1) return;

    let proxima = null;
    switch (evento.key) {
      case 'ArrowRight':
      case 'ArrowDown': proxima = (atual + 1) % abas.length; break;
      case 'ArrowLeft':
      case 'ArrowUp': proxima = (atual - 1 + abas.length) % abas.length; break;
      case 'Home': proxima = 0; break;
      case 'End': proxima = abas.length - 1; break;
      default: return;
    }
    evento.preventDefault();
    ativarAba(abas[proxima].dataset.aba, { focar: true });
  });

  // Botão "voltar" do navegador / links com #hash
  window.addEventListener('hashchange', () => {
    ativarAba(location.hash.slice(1), { atualizarUrl: false });
  });

  /* ======================================================================
     Ajuste de tamanho de fonte
     ====================================================================== */

  const botaoDiminuir = document.getElementById('fonte-diminuir');
  const botaoPadrao = document.getElementById('fonte-padrao');
  const botaoAumentar = document.getElementById('fonte-aumentar');

  /** Lê a escala salva (localStorage pode falhar em modo privado). */
  function lerIndiceFonte() {
    try {
      const salvo = parseInt(localStorage.getItem(CHAVE_FONTE), 10);
      if (salvo >= 0 && salvo < ESCALAS_FONTE.length) return salvo;
    } catch (erro) { /* sem armazenamento: usa o padrão */ }
    return ESCALA_PADRAO_INDICE;
  }

  let indiceFonte = lerIndiceFonte();

  function aplicarFonte(anunciarMudanca) {
    const escala = ESCALAS_FONTE[indiceFonte];
    // Alterar o font-size da raiz escala todo o layout (tudo usa rem)
    document.documentElement.style.fontSize = escala + '%';
    botaoDiminuir.disabled = indiceFonte === 0;
    botaoAumentar.disabled = indiceFonte === ESCALAS_FONTE.length - 1;
    try { localStorage.setItem(CHAVE_FONTE, String(indiceFonte)); } catch (erro) { /* ignora */ }
    if (anunciarMudanca) anunciar('Tamanho do texto: ' + Math.round(escala) + '%');
  }

  botaoDiminuir.addEventListener('click', () => {
    indiceFonte = Math.max(0, indiceFonte - 1);
    aplicarFonte(true);
  });
  botaoPadrao.addEventListener('click', () => {
    indiceFonte = ESCALA_PADRAO_INDICE;
    aplicarFonte(true);
  });
  botaoAumentar.addEventListener('click', () => {
    indiceFonte = Math.min(ESCALAS_FONTE.length - 1, indiceFonte + 1);
    aplicarFonte(true);
  });

  /* ======================================================================
     Aviso de conexão (online / offline)
     ====================================================================== */

  const avisoOffline = document.getElementById('aviso-offline');

  function atualizarConexao() {
    avisoOffline.hidden = navigator.onLine;
  }

  window.addEventListener('online', () => {
    atualizarConexao();
    anunciar('Conexão restabelecida.');
    // Recarrega a aba atual para buscar conteúdo novo
    const abaAtiva = abas.find((aba) => aba.getAttribute('aria-selected') === 'true');
    abasCarregadas.clear();
    if (abaAtiva) carregarAba(abaAtiva.dataset.aba);
  });
  window.addEventListener('offline', atualizarConexao);

  /* ======================================================================
     Service Worker
     ====================================================================== */

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      // scope "./": o Service Worker controla só a pasta do app (ex.: /repositorio/ no GitHub Pages)
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((erro) => {
        console.warn('Service Worker não registrado:', erro);
      });
    });
  }

  /* ======================================================================
     Inicialização
     ====================================================================== */

  aplicarFonte(false);
  atualizarConexao();
  ativarAba(location.hash.slice(1) || 'jornalzinho', { atualizarUrl: Boolean(location.hash) });
})();
