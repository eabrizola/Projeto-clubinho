/**
 * Cultura Castro - Lógica principal do aplicativo (JavaScript puro)
 *
 * Responsabilidades:
 *  1. Navegação por abas (padrão ARIA "tabs", com suporte a teclado e #hash na URL),
 *     começando pela tela inicial em blocos coloridos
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
  let previaLocal;
  async function buscarJson(caminho) {
    if (location.protocol === 'file:') {
      if (!previaLocal) {
        previaLocal = new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = './data/previa-local.js';
          script.onload = () => resolve(window.previaLocal);
          script.onerror = () => {
            previaLocal = null;
            reject(new Error('Falha ao abrir a prévia local'));
          };
          document.head.appendChild(script);
        });
      }
      const dados = await previaLocal;
      return structuredClone(dados[caminho]);
    }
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

    // Janela de leitura (como a visualização ampliada da Galeria)
    const abrirNoticia = montarLeitorNoticias(itens);

    const cartoes = itens.map((noticia, indice) => {
      const idTitulo = 'noticia-' + noticia.id;

      // Botão principal (teclado e leitor de tela): abre a notícia completa
      const botaoLer = criar('button', { type: 'button', classe: 'botao botao--secundario cartao__ler' }, [
        'Ler notícia',
        criar('span', { classe: 'somente-leitor', texto: ': ' + noticia.titulo })
      ]);
      botaoLer.addEventListener('click', () => abrirNoticia(indice, botaoLer));

      // Imagem e título também abrem com clique/toque (atalho para mouse e dedo;
      // fora da ordem do Tab para não repetir o mesmo destino três vezes)
      const abrirPeloCartao = () => abrirNoticia(indice, botaoLer);

      const titulo = criar('h2', { classe: 'cartao__titulo cartao__titulo--clicavel', id: idTitulo, texto: noticia.titulo });
      titulo.addEventListener('click', abrirPeloCartao);

      let imagem = null;
      if (noticia.imagem) {
        imagem = criar('button', {
          type: 'button',
          classe: 'cartao__abrir-imagem',
          tabindex: '-1',
          'aria-hidden': 'true'
        }, [criarImagem(noticia.imagem, '', 'cartao__imagem')]);
        imagem.addEventListener('click', abrirPeloCartao);
      }

      return criar('article', { classe: 'cartao', 'aria-labelledby': idTitulo }, [
        imagem,
        criar('div', { classe: 'cartao__corpo' }, [
          noticia.categoria ? criar('span', { classe: 'etiqueta', texto: noticia.categoria }) : null,
          titulo,
          criar('p', { classe: 'cartao__meta' }, [
            'Publicado em ',
            criar('time', { datetime: noticia.data, texto: formatarData(noticia.data) })
          ]),
          criar('p', { classe: 'cartao__texto', texto: noticia.resumo }),
          botaoLer
        ])
      ]);
    });

    conteiner.replaceChildren(...cartoes);
  }

  /* ----------------------------------------------------------------------
     Leitura da notícia em janela ampliada (<dialog>), no padrão da Galeria:
     - Anterior / Próxima / Fechar (48x48px), Esc fecha, ← → navegam;
     - foco vai para o título ao abrir e volta para quem abriu ao fechar.
     ---------------------------------------------------------------------- */
  let modalNoticias = null;   // só um por vez (o app pode redesenhar a aba ao voltar a conexão)

  function montarLeitorNoticias(noticias) {
    if (modalNoticias) modalNoticias.remove();

    const estado = { indice: 0, origem: null };

    const etiqueta = criar('p', { classe: 'etiqueta modal__etiqueta' });
    const titulo = criar('h2', { classe: 'modal__titulo modal__titulo--noticia', id: 'noticia-modal-titulo', tabindex: '-1' });
    const data = criar('p', { classe: 'modal__data' });
    const moldura = criar('div', { classe: 'modal__moldura modal__moldura--noticia' });
    const texto = criar('div', { classe: 'modal__texto' });
    const posicao = criar('p', { classe: 'modal__posicao', 'aria-live': 'polite', 'aria-atomic': 'true' });

    const botaoFechar = criar('button', { type: 'button', classe: 'botao botao--secundario modal__fechar' }, [
      criar('span', { 'aria-hidden': 'true', texto: '✕' }), 'Fechar'
    ]);
    const botaoAnterior = criar('button', { type: 'button', classe: 'botao modal__nav' }, [
      criar('span', { 'aria-hidden': 'true', texto: '◀' }), 'Anterior'
    ]);
    const botaoProxima = criar('button', { type: 'button', classe: 'botao modal__nav' }, [
      'Próxima', criar('span', { 'aria-hidden': 'true', texto: '▶' })
    ]);

    const modal = criar('dialog', { classe: 'modal modal--noticia', 'aria-labelledby': titulo.id }, [
      criar('div', { classe: 'modal__caixa' }, [
        criar('div', { classe: 'modal__barra' }, [botaoFechar]),
        criar('article', { classe: 'modal__artigo' }, [
          criar('header', { classe: 'modal__cabecalho-noticia' }, [etiqueta, titulo, data]),
          moldura,
          texto
        ]),
        criar('div', { classe: 'modal__navegacao', role: 'group', 'aria-label': 'Navegar entre as notícias' }, [
          botaoAnterior, posicao, botaoProxima
        ])
      ])
    ]);
    document.body.append(modal);
    modalNoticias = modal;

    const suportaDialog = typeof modal.showModal === 'function';
    if (!suportaDialog) modal.classList.add('modal--simples');

    function mostrar(indice, anunciarMudanca) {
      const total = noticias.length;
      estado.indice = Math.max(0, Math.min(indice, total - 1));
      const noticia = noticias[estado.indice];

      etiqueta.textContent = noticia.categoria || '';
      etiqueta.hidden = !noticia.categoria;
      titulo.textContent = noticia.titulo;
      data.replaceChildren('Publicado em ', criar('time', { datetime: noticia.data, texto: formatarData(noticia.data) }));

      // Imagem inteira (contain), com a imagem reserva se o arquivo ainda não existir
      moldura.hidden = !noticia.imagem;
      moldura.replaceChildren(noticia.imagem ? criarImagem(noticia.imagem, noticia.alt || '', 'modal__foto') : '');

      // Texto completo: parágrafos separados por linha em branco no JSON
      const conteudo = noticia.conteudo || noticia.texto || noticia.resumo || '';
      texto.replaceChildren(...conteudo.split('\n\n').map((paragrafo) => criar('p', { texto: paragrafo })));

      botaoAnterior.setAttribute('aria-disabled', String(estado.indice === 0));
      botaoProxima.setAttribute('aria-disabled', String(estado.indice === total - 1));
      posicao.textContent = 'Notícia ' + (estado.indice + 1) + ' de ' + total;

      modal.scrollTop = 0;   // cada notícia começa do topo
      // Ao trocar de notícia, o foco vai para o novo título: o leitor de tela o lê
      // (o restante da página fica inerte com o modal aberto, por isso não usamos #anuncio)
      if (anunciarMudanca) titulo.focus();
    }

    function navegar(passo) {
      const novo = estado.indice + passo;
      if (novo < 0 || novo >= noticias.length) return;
      mostrar(novo, true);
    }

    function abrir(indice, origem) {
      estado.origem = origem;
      mostrar(indice, false);
      document.documentElement.classList.add('modal-aberto');
      if (suportaDialog) modal.showModal();
      else modal.setAttribute('open', '');
      titulo.focus();
    }

    function fechar() {
      if (suportaDialog) {
        if (modal.open) modal.close();
      } else {
        modal.removeAttribute('open');
        aoFechar();
      }
    }

    function aoFechar() {
      document.documentElement.classList.remove('modal-aberto');
      if (estado.origem && estado.origem.isConnected) estado.origem.focus();
    }

    botaoFechar.addEventListener('click', fechar);
    botaoAnterior.addEventListener('click', () => navegar(-1));
    botaoProxima.addEventListener('click', () => navegar(1));
    modal.addEventListener('close', aoFechar);
    modal.addEventListener('click', (evento) => {
      if (evento.target === modal) fechar();   // clique no fundo fecha
    });
    modal.addEventListener('keydown', (evento) => {
      if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
      if (evento.key === 'ArrowRight') { evento.preventDefault(); navegar(1); }
      else if (evento.key === 'ArrowLeft') { evento.preventDefault(); navegar(-1); }
      else if (evento.key === 'Escape' && !suportaDialog) { evento.preventDefault(); fechar(); }
    });

    return abrir;
  }

  /** Aba "Eventos": somente eventos futuros, em ordem cronológica. */
  function renderizarEventos(conteiner, dados) {
    const hoje = hojeIso();
    // "inicio" combina dataInicio + horaInicio (ex.: 2026-12-05T10:00); eventos do dia de hoje continuam visíveis
    const itens = listaDe(dados)
      .map((evento) => Object.assign({}, evento, {
        inicio: evento.dataInicio ? evento.dataInicio + (evento.horaInicio ? 'T' + evento.horaInicio : '') : evento.inicio
      }))
      // Eventos de vários dias (com "dataFim") continuam visíveis até o último dia
      .filter((evento) => evento.inicio && (evento.dataFim || evento.inicio.slice(0, 10)) >= hoje)
      .sort((a, b) => a.inicio.localeCompare(b.inicio));

    if (!itens.length) return mostrarMensagem(conteiner, 'Nenhum evento agendado no momento. Volte em breve!');

    const cartoes = itens.map((evento) => {
      const idTitulo = 'evento-' + evento.id;
      const data = evento.inicio.slice(0, 10);
      const hora = evento.inicio.slice(11, 16); // "HH:MM" ou vazio
      const horaFim = /^\d{2}:\d{2}$/.test(evento.horaFim || '') ? evento.horaFim : '';
      const fim = evento.dataFim && evento.dataFim > data ? evento.dataFim : '';
      const dataFormatada = (iso) => criar('time', { datetime: iso, texto: formatarDataComDiaDaSemana(iso) });
      // Vários dias: "De ... a ..." ou, se já começou, "Até ..."
      const quando = !fim ? [dataFormatada(data)]
        : data <= hoje ? ['Até ', dataFormatada(fim)]
          : ['De ', dataFormatada(data), ' a ', dataFormatada(fim)];
      // Data e horário em linhas separadas: mais fácil de ler e de ouvir no leitor de tela
      const dadosEvento = criar('dl', { classe: 'evento__dados' }, [
        criar('dt', { texto: fim ? 'Período' : 'Data' }),
        criar('dd', {}, quando),
        hora ? criar('dt', { texto: 'Horário' }) : null,
        hora ? criar('dd', {}, [
          criar('time', { datetime: hora, texto: hora.replace(':', 'h') }),
          horaFim ? ' às ' : null,
          horaFim ? criar('time', { datetime: horaFim, texto: horaFim.replace(':', 'h') }) : null
        ]) : null,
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

    // No celular, com fonte ampliada, a faixa de abas rola para o lado: mantém a ativa à vista
    abaAlvo.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (config.focar) abaAlvo.focus();
    if (config.atualizarUrl && location.hash !== '#' + abaAlvo.dataset.aba) {
      const metodo = config.focar || config.inicial ? 'replaceState' : 'pushState';
      history[metodo](null, '', '#' + abaAlvo.dataset.aba);
    }

    window.scrollTo(0, 0);
    document.title = abaAlvo.dataset.aba === 'inicio'
      ? 'Turminha da Cultura'
      : abaAlvo.textContent.trim() + ' - Turminha da Cultura';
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

  // Blocos da tela inicial e logo: abrem a seção e levam o foco ao título dela
  document.querySelectorAll('[data-ir]').forEach((link) => {
    link.addEventListener('click', (evento) => {
      if (evento.ctrlKey || evento.metaKey || evento.shiftKey || evento.altKey) return;
      evento.preventDefault();
      const destino = link.dataset.ir;
      ativarAba(destino);
      const aba = abas.find((item) => item.dataset.aba === destino);
      const titulo = document.querySelector('#painel-' + destino + ' .painel__titulo');
      if (titulo) titulo.focus({ preventScroll: true });
      else if (aba) anunciar('Seção ' + aba.textContent.trim());
    });
  });

  // Botão "voltar" do navegador / links com #hash
  window.addEventListener('hashchange', () => {
    ativarAba(location.hash.slice(1), { atualizarUrl: false });
  });

  /* ---------- Celular: deslizar o dedo para os lados troca de seção ----------
     Esquerda → próxima seção; direita → anterior (sem dar a volta de
     Sapolândia para o Início). O gesto é ignorado onde o dedo já tem outra função:
     leitor de tirinhas, janelas abertas (notícia, foto, tela cheia), campos de
     formulário e faixas que rolam para o lado. Também é ignorado com zoom. */
  const DESLIZE_SECAO_MINIMO = 70;     // px na horizontal
  const DESLIZE_SECAO_TEMPO = 800;     // ms: gesto rápido, não um arrastar lento
  const BORDA_LIVRE = 24;              // px junto às bordas da tela
  const ZONAS_SEM_DESLIZE = '.leitor__area, dialog, .modal, .tela-cheia, input, textarea, select, [data-sem-deslize]';
  let toqueSecao = null;

  function rolaParaOsLados(elemento, limite) {
    for (let el = elemento; el && el !== limite; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 1) {
        const overflowX = getComputedStyle(el).overflowX;
        if (overflowX === 'auto' || overflowX === 'scroll') return true;
      }
    }
    return false;
  }

  const areaConteudo = document.getElementById('conteudo');
  areaConteudo.addEventListener('touchstart', (evento) => {
    toqueSecao = null;
    if (evento.touches.length !== 1) return;
    if (window.visualViewport && window.visualViewport.scale > 1.05) return;
    const alvo = evento.target;
    if (!(alvo instanceof Element) || alvo.closest(ZONAS_SEM_DESLIZE)) return;
    if (rolaParaOsLados(alvo, areaConteudo)) return;
    const toque = evento.touches[0];
    // Bordas da tela ficam livres para o gesto de "voltar" do próprio celular
    if (toque.clientX < BORDA_LIVRE || toque.clientX > window.innerWidth - BORDA_LIVRE) return;
    toqueSecao = { x: toque.clientX, y: toque.clientY, tempo: Date.now() };
  }, { passive: true });

  areaConteudo.addEventListener('touchcancel', () => { toqueSecao = null; }, { passive: true });

  areaConteudo.addEventListener('touchend', (evento) => {
    if (!toqueSecao) return;
    const toque = evento.changedTouches[0];
    const dx = toque.clientX - toqueSecao.x;
    const dy = toque.clientY - toqueSecao.y;
    const duracao = Date.now() - toqueSecao.tempo;
    toqueSecao = null;
    // Só gesto claramente horizontal, para não atrapalhar a rolagem da página
    if (duracao > DESLIZE_SECAO_TEMPO || Math.abs(dx) < DESLIZE_SECAO_MINIMO || Math.abs(dx) < Math.abs(dy) * 2) return;

    const atual = abas.findIndex((aba) => aba.getAttribute('aria-selected') === 'true');
    const destino = atual + (dx < 0 ? 1 : -1);
    if (atual === -1 || destino < 0 || destino >= abas.length) return;

    ativarAba(abas[destino].dataset.aba);
    const painel = document.getElementById(abas[destino].getAttribute('aria-controls'));
    painel.classList.remove('painel--vindo-da-direita', 'painel--vindo-da-esquerda');
    void painel.offsetWidth;   // reinicia a animação se o mesmo painel for repetido
    painel.classList.add(dx < 0 ? 'painel--vindo-da-direita' : 'painel--vindo-da-esquerda');
    anunciar('Seção ' + abas[destino].textContent.trim());
  }, { passive: true });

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
     Convite para instalar o app (tela inicial)
     ====================================================================== */

  const convite = document.getElementById('convite');
  const botaoInstalar = document.getElementById('botao-instalar');
  const dicaInstalar = document.getElementById('dica-instalar');
  let pedidoInstalacao = null;

  const jaInstalado = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;

  if (jaInstalado()) convite.hidden = true;

  // Chrome/Edge/Android: guarda o pedido de instalação para usar no botão
  window.addEventListener('beforeinstallprompt', (evento) => {
    evento.preventDefault();
    pedidoInstalacao = evento;
    botaoInstalar.hidden = false;
    dicaInstalar.hidden = true;
  });

  botaoInstalar.addEventListener('click', async () => {
    if (!pedidoInstalacao) return;
    pedidoInstalacao.prompt();
    try { await pedidoInstalacao.userChoice; } catch (erro) { /* ignora */ }
    pedidoInstalacao = null;
    botaoInstalar.hidden = true;
    dicaInstalar.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    convite.hidden = true;
    anunciar('Aplicativo instalado.');
  });

  /* ======================================================================
     Service Worker
     ====================================================================== */

  if ('serviceWorker' in navigator) {
    // Versão nova do site assumiu: recarrega uma vez para mostrar os arquivos novos.
    // (Só quando já havia uma versão antiga controlando; na primeira visita não recarrega.)
    const tinhaVersaoAntiga = Boolean(navigator.serviceWorker.controller);
    let recarregando = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!tinhaVersaoAntiga || recarregando) return;
      recarregando = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      // scope "./": o Service Worker controla só a pasta do app (ex.: /repositorio/ no GitHub Pages)
      navigator.serviceWorker.register('./sw.js', { scope: './' }).then((registro) => {
        // App instalado fica aberto em segundo plano por dias: ao voltar para ele,
        // procura uma versão nova do site
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') registro.update().catch(() => {});
        });
      }).catch((erro) => {
        console.warn('Service Worker não registrado:', erro);
      });
    });
  }

  /* ======================================================================
     Inicialização
     ====================================================================== */

  aplicarFonte(false);
  // Camadas da capa acompanham o mouse sem deslocar a área de clique.
  const acompanhaMouse = matchMedia('(any-hover: hover) and (prefers-reduced-motion: no-preference)');
  document.querySelectorAll('.capa, .faixa').forEach((capa) => {
    const arte = capa.querySelector('.lago');
    let quadro = 0;
    function centralizar() {
      cancelAnimationFrame(quadro);
      quadro = 0;
      arte.style.removeProperty('--mx');
      arte.style.removeProperty('--my');
    }
    capa.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || !acompanhaMouse.matches || quadro) return;
      quadro = requestAnimationFrame(() => {
        quadro = 0;
        const rect = capa.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        arte.style.setProperty('--mx', ((e.clientX - rect.left) / rect.width - .5).toFixed(3));
        arte.style.setProperty('--my', ((e.clientY - rect.top) / rect.height - .5).toFixed(3));
      });
    });
    capa.addEventListener('pointerleave', centralizar);
    capa.addEventListener('pointercancel', centralizar);
  });
  atualizarConexao();
  ativarAba(location.hash.slice(1) || 'inicio', { inicial: true, atualizarUrl: Boolean(location.hash) });
})();
