/**
 * Cultura Castro - Leitor interativo de Sapolândia (aba "Clubinho")
 *
 * Mostra as tirinhas e historinhas de data/sapolandia.json com:
 *  - escolha da história (edição, título, tema histórico e personagens);
 *  - dois modos de leitura: "Quadro a quadro" (padrão) e "Tira completa";
 *  - botões Anterior/Próximo, setas do teclado e deslizar o dedo (celular);
 *  - indicador de progresso ("Quadro 1 de 4") e anúncio para leitores de tela;
 *  - botão para mostrar/ocultar as falas;
 *  - aviso quando a ilustração ou a folha para colorir ainda não foi enviada;
 *  - passatempos interativos de cada história (js/passatempos.js).
 *
 * JavaScript puro, sem dependências. O app.js chama:
 *     window.LeitorSapolandia.montar(conteiner, historias)
 * Todo o texto vindo do JSON é inserido com textContent (sem risco de XSS).
 */
(function () {
  'use strict';

  /* ======================================================================
     Configurações
     ====================================================================== */

  const MODO_QUADRO = 'quadro';       // um quadro por vez (leitura guiada no celular)
  const MODO_COMPLETA = 'completa';   // todos os quadros, um abaixo do outro

  // Preferências lembradas no aparelho
  const CHAVE_MODO = 'culturaCastro.sapolandia.modo';
  const CHAVE_FALAS = 'culturaCastro.sapolandia.falas';

  // Distância mínima (px) do gesto de deslizar para trocar de quadro
  const DESLIZE_MINIMO = 50;

  // Garante ids únicos se o leitor for montado mais de uma vez (ex.: ao voltar a conexão)
  let contadorInstancias = 0;

  // Janela de tela cheia atual (removida se o leitor for montado de novo)
  let telaCheiaAtual = null;

  /* ======================================================================
     Utilitários
     ====================================================================== */

  /**
   * Cria um elemento HTML de forma segura.
   * atributos: "texto" vira textContent, "classe" vira className;
   * valores false/null/undefined são ignorados.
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
      if (filho !== null && filho !== undefined && filho !== false) elemento.append(filho);
    });
    return elemento;
  }

  /** localStorage pode falhar (modo privado): nesses casos usa o padrão. */
  function lerPreferencia(chave, padrao) {
    try {
      const valor = localStorage.getItem(chave);
      return valor === null ? padrao : valor;
    } catch (erro) {
      return padrao;
    }
  }

  function salvarPreferencia(chave, valor) {
    try { localStorage.setItem(chave, valor); } catch (erro) { /* ignora */ }
  }

  /**
   * Histórias válidas. Quem tem o campo "ordem" vem primeiro (ex.: a revista em
   * destaque); depois, as demais pela edição.
   */
  function prepararHistorias(lista) {
    const ordem = (h) => (Number.isFinite(Number(h.ordem)) ? Number(h.ordem) : 1000);
    return lista
      .filter((historia) => historia && typeof historia === 'object')
      .slice()
      .sort((a, b) => ordem(a) - ordem(b) || (Number(a.edicao) || 0) - (Number(b.edicao) || 0));
  }

  /** Rótulo acima do título: o nome da série (se houver) ou "Edição N". */
  function rotuloEdicao(historia) {
    if (historia.serie) return historia.serie;
    return 'Edição ' + (historia.edicao || '?');
  }

  /**
   * Revistas de página inteira usam "formato": "pagina" no JSON.
   * Aí o leitor fala em "página" em vez de "quadro".
   */
  function ehRevista(historia) {
    return historia && historia.formato === 'pagina';
  }

  function unidade(historia, plural) {
    if (ehRevista(historia)) return plural ? 'páginas' : 'página';
    return plural ? 'quadros' : 'quadro';
  }

  function maiuscula(texto) {
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  /** Quadros na ordem do campo "ordem" (quadros sem "ordem" vão para o fim). */
  function ordenarQuadros(historia) {
    const quadros = Array.isArray(historia.quadros) ? historia.quadros.slice() : [];
    return quadros.sort((a, b) => (Number(a.ordem) || 999) - (Number(b.ordem) || 999));
  }

  /**
   * Separa "Cris: Olá!" em { falante: "Cris", texto: "Olá!" } para destacar quem fala.
   * Se não houver "Nome:" no começo, a fala inteira vira texto.
   */
  function separarFala(fala) {
    const texto = String(fala || '');
    const partes = texto.match(/^([^:\n]{1,40}):\s+([\s\S]*)$/);
    return partes ? { falante: partes[1], texto: partes[2] } : { falante: '', texto: texto };
  }

  /**
   * Nome do arquivo PDF, sem acentos nem espaços:
   * "sapolandia-ed01-o-pouso-das-tropas-colorir.pdf"
   */
  function nomeArquivoPdf(historia) {
    const simplificar = (texto) => String(texto)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')   // remove acentos
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const titulo = simplificar(historia.titulo || 'historia');
    if (historia.serie) return simplificar(historia.serie) + '-' + titulo + '-colorir.pdf';
    const edicao = String(historia.edicao || 0).padStart(2, '0');
    return 'sapolandia-ed' + edicao + '-' + titulo + '-colorir.pdf';
  }

  /* ======================================================================
     Montagem do leitor
     ====================================================================== */

  function montar(conteiner, listaHistorias) {
    const historias = prepararHistorias(listaHistorias || []);
    const id = 'leitor' + (++contadorInstancias);

    if (!historias.length) {
      conteiner.replaceChildren(
        criar('div', { classe: 'mensagem' }, [criar('p', { texto: 'Nenhuma historinha publicada ainda. Volte em breve!' })])
      );
      return;
    }

    // Estado atual do leitor
    const estado = {
      historia: null,
      posicao: 0,        // posição da história aberta na lista
      quadros: [],
      indice: 0,
      modo: lerPreferencia(CHAVE_MODO, MODO_QUADRO) === MODO_COMPLETA ? MODO_COMPLETA : MODO_QUADRO,
      // Falas desligadas por padrão: a opção fica como recurso de acessibilidade
      falas: lerPreferencia(CHAVE_FALAS, 'nao') === 'sim'
    };

    /* ---------- 1. Menu com todas as histórias ---------- */

    const botoesHistoria = historias.map((historia, posicao) => {
      const botao = criar('button', { type: 'button', classe: 'historia-opcao' }, [
        criar('span', { classe: 'historia-opcao__edicao', texto: rotuloEdicao(historia) }),
        criar('span', { classe: 'historia-opcao__titulo', texto: historia.titulo || 'História sem título' })
      ]);
      botao.addEventListener('click', () => {
        fecharMenu(false);
        selecionarHistoria(posicao, true);
      });
      return botao;
    });

    // Agrupa pela série ("Sapos, Mulas & Tropeiros – Tirinha 2" -> "Sapos, Mulas & Tropeiros")
    const grupos = [];
    historias.forEach((historia, posicao) => {
      const nome = historia.serie ? String(historia.serie).split(/\s+[–-]\s+/)[0] : 'Sapolândia';
      let grupo = grupos.find((g) => g.nome === nome);
      if (!grupo) { grupo = { nome: nome, botoes: [] }; grupos.push(grupo); }
      grupo.botoes.push(botoesHistoria[posicao]);
    });

    const painelMenu = criar('div', { classe: 'menu-historias__painel', id: id + '-menu', hidden: true }, [
      criar('p', {
        classe: 'clubinho__apresentacao',
        texto: 'Oi, criançada! A turma de Sapolândia conta histórias de Castro. Escolha uma, leia quadro a quadro e depois pinte a folha para colorir e brinque com os passatempos!'
      }),
      ...grupos.map((grupo, i) => criar('section', { classe: 'menu-historias__grupo', 'aria-labelledby': id + '-grupo-' + i }, [
        criar('h2', { classe: 'menu-historias__serie', id: id + '-grupo-' + i, texto: grupo.nome }),
        criar('ul', { classe: 'historias', role: 'list' }, grupo.botoes.map((botao) => criar('li', {}, [botao])))
      ]))
    ]);

    const botaoMenu = criar('button', {
      type: 'button',
      classe: 'menu-historias__botao',
      'aria-expanded': 'false',
      'aria-controls': painelMenu.id
    }, [
      criar('span', { classe: 'menu-historias__icone', 'aria-hidden': 'true' }),
      criar('span', { classe: 'menu-historias__rotulo', texto: 'Todas as histórias' }),
      criar('span', { classe: 'menu-historias__total', texto: String(historias.length) })
    ]);
    botaoMenu.addEventListener('click', () => {
      if (painelMenu.hidden) abrirMenu(); else fecharMenu(true);
    });

    const escolha = criar('nav', { classe: 'menu-historias', 'aria-label': 'Histórias da Sapolândia' }, [botaoMenu, painelMenu]);

    function abrirMenu() {
      painelMenu.hidden = false;
      botaoMenu.setAttribute('aria-expanded', 'true');
      const atual = botoesHistoria.find((b) => b.getAttribute('aria-current') === 'true') || botoesHistoria[0];
      atual.focus();
    }

    function fecharMenu(focarBotao) {
      painelMenu.hidden = true;
      botaoMenu.setAttribute('aria-expanded', 'false');
      if (focarBotao) botaoMenu.focus();
    }

    // Esc fecha o menu
    escolha.addEventListener('keydown', (evento) => {
      if (evento.key === 'Escape' && !painelMenu.hidden) {
        evento.preventDefault();
        fecharMenu(true);
      }
    });

    /* ---------- 2. Metadados da história escolhida ---------- */

    // tabindex -1: recebe o foco ao trocar de história, sem entrar na ordem do Tab
    const titulo = criar('h2', { classe: 'leitor__titulo', id: id + '-titulo', tabindex: '-1' });
    const edicao = criar('p', { classe: 'leitor__edicao' });
    const tema = criar('p', { classe: 'leitor__tema' });
    const listaPersonagens = criar('ul', { classe: 'leitor__personagens', role: 'list' });
    const blocoPersonagens = criar('div', { classe: 'leitor__bloco-personagens' }, [
      criar('p', { classe: 'leitor__rotulo', id: id + '-personagens', texto: 'Personagens' }),
      listaPersonagens
    ]);
    listaPersonagens.setAttribute('aria-labelledby', id + '-personagens');

    /* ---------- 3. Controles: modo de leitura e falas ---------- */

    // Radios nativos: o leitor de tela anuncia "1 de 2, selecionado" e as setas já funcionam
    const radiosModo = {};
    const rotulosModo = {};   // textos mudam para revistas ("Página por página" / "Revista completa")
    function opcaoModo(valor, rotulo) {
      const idOpcao = id + '-modo-' + valor;
      const radio = criar('input', {
        type: 'radio',
        name: id + '-modo',
        id: idOpcao,
        value: valor,
        classe: 'segmentado__radio'
      });
      radio.addEventListener('change', () => {
        if (radio.checked) definirModo(valor, true);
      });
      radiosModo[valor] = radio;
      rotulosModo[valor] = criar('label', { for: idOpcao, classe: 'segmentado__rotulo', texto: rotulo });
      return [radio, rotulosModo[valor]];
    }

    const seletorModo = criar('fieldset', { classe: 'segmentado' }, [
      criar('legend', { classe: 'leitor__rotulo', texto: 'Modo de leitura' }),
      criar('div', { classe: 'segmentado__opcoes' }, [
        ...opcaoModo(MODO_QUADRO, 'Quadro a quadro'),
        ...opcaoModo(MODO_COMPLETA, 'Tira completa')
      ])
    ]);

    // Botão alternável (aria-pressed): "Mostrar falas, botão, pressionado"
    const botaoFalas = criar('button', {
      type: 'button',
      classe: 'botao botao--secundario alternar-falas',
      'aria-pressed': 'true'
    }, [criar('span', { classe: 'alternar-falas__caixa', 'aria-hidden': 'true' }), criar('span', { classe: 'alternar-falas__rotulo', texto: 'Mostrar falas' })]);
    const rotuloFalas = botaoFalas.querySelector('.alternar-falas__rotulo');
    botaoFalas.addEventListener('click', () => {
      estado.falas = !estado.falas;
      salvarPreferencia(CHAVE_FALAS, estado.falas ? 'sim' : 'nao');
      aplicarFalas();
    });

    // Abre a leitura em tela cheia na página/quadro atual
    const botaoTelaCheia = criar('button', { type: 'button', classe: 'botao tela-cheia__abrir' }, ['Ler em tela cheia']);
    botaoTelaCheia.addEventListener('click', () => abrirTelaCheia());

    const controles = criar('div', { classe: 'leitor__controles' }, [seletorModo, botaoFalas, botaoTelaCheia]);

    /* ---------- 4. Área dos quadros ---------- */

    const listaQuadros = criar('ol', { classe: 'leitor__quadros', id: id + '-quadros', role: 'list' });

    // Região focável: com o foco aqui, as setas do teclado trocam de quadro
    const area = criar('div', {
      classe: 'leitor__area',
      tabindex: '0',
      role: 'region',
      'aria-roledescription': 'leitor de tirinhas'
    }, [listaQuadros]);

    /* ---------- 5. Navegação quadro a quadro ---------- */

    const botaoAnterior = criar('button', {
      type: 'button',
      classe: 'botao leitor__botao-nav',
      'aria-controls': listaQuadros.id
    }, [criar('span', { 'aria-hidden': 'true', texto: '◀' }), ' Anterior']);

    const botaoProximo = criar('button', {
      type: 'button',
      classe: 'botao leitor__botao-nav',
      'aria-controls': listaQuadros.id
    }, ['Próximo ', criar('span', { 'aria-hidden': 'true', texto: '▶' })]);

    botaoAnterior.addEventListener('click', () => avancar(-1));
    botaoProximo.addEventListener('click', () => avancar(1));

    // Progresso visível ("Quadro 1 de 4") + barra decorativa
    const progressoTexto = criar('p', { classe: 'leitor__progresso-texto' });
    const barraPreenchida = criar('span', { classe: 'leitor__barra-preenchida' });
    const progresso = criar('div', { classe: 'leitor__progresso' }, [
      progressoTexto,
      criar('span', { classe: 'leitor__barra', 'aria-hidden': 'true' }, [barraPreenchida])
    ]);

    const navegacao = criar('div', {
      classe: 'leitor__navegacao',
      role: 'group',
      'aria-label': 'Navegação entre quadros'
    }, [botaoAnterior, progresso, botaoProximo]);

    const dica = criar('p', {
      classe: 'leitor__dica',
      texto: 'Dica: use as setas ← → do teclado ou deslize o dedo sobre o quadro.'
    });

    // Anúncio para leitores de tela: número do quadro, descrição da cena e fala
    const anuncio = criar('div', { classe: 'somente-leitor', 'aria-live': 'polite', 'aria-atomic': 'true' });

    /* ---------- 6. Créditos, revista completa e folha para colorir ---------- */

    const creditos = criar('p', { classe: 'leitor__creditos' });

    // Revista completa em PDF (campo "pdf" no JSON), para ler no papel ou imprimir as atividades
    const revista = criar('section', { classe: 'revista', 'aria-labelledby': id + '-revista' });

    const colorir = criar('section', { classe: 'colorir', 'aria-labelledby': id + '-colorir' });

    // Caça-palavras, cruzadas, sudoku e 7 erros (campo "passatempos" no JSON)
    const passatempos = criar('section', { classe: 'colorir passatempos', 'aria-labelledby': id + '-passatempos', hidden: true });

    /* ---------- 7. Ir para a história anterior / próxima (fim da página) ---------- */

    function botaoTrocaHistoria(classeExtra, rotulo) {
      const nomeVizinha = criar('span', { classe: 'troca-historia__titulo' });
      const botao = criar('button', { type: 'button', classe: 'troca-historia__botao ' + classeExtra }, [
        criar('span', { classe: 'troca-historia__rotulo' }, rotulo),
        nomeVizinha
      ]);
      return { botao: botao, nome: nomeVizinha };
    }

    const trocaAnterior = botaoTrocaHistoria('troca-historia__botao--anterior',
      [criar('span', { 'aria-hidden': 'true', texto: '◀ ' }), 'Anterior']);
    const trocaProxima = botaoTrocaHistoria('troca-historia__botao--proxima',
      ['Próxima', criar('span', { 'aria-hidden': 'true', texto: ' ▶' })]);

    const trocaHistoria = criar('nav', { classe: 'troca-historia', 'aria-label': 'Outras histórias' },
      [trocaAnterior.botao, trocaProxima.botao]);

    function irParaHistoria(passo) {
      const nova = estado.posicao + passo;
      if (nova < 0 || nova >= historias.length) return;
      selecionarHistoria(nova, true);
      window.scrollTo(0, 0);   // começa a nova história do topo
    }
    trocaAnterior.botao.addEventListener('click', () => irParaHistoria(-1));
    trocaProxima.botao.addEventListener('click', () => irParaHistoria(1));

    function atualizarTrocaHistoria() {
      const anterior = historias[estado.posicao - 1];
      const proxima = historias[estado.posicao + 1];
      trocaAnterior.botao.hidden = !anterior;
      trocaProxima.botao.hidden = !proxima;
      trocaAnterior.nome.textContent = anterior ? (anterior.titulo || rotuloEdicao(anterior)) : '';
      trocaProxima.nome.textContent = proxima ? (proxima.titulo || rotuloEdicao(proxima)) : '';
      trocaHistoria.hidden = !anterior && !proxima;
    }

    /* ---------- Estrutura final ---------- */

    // Ordem pensada para o celular: título e logo a tirinha; controles e detalhes depois
    const palco = criar('section', { classe: 'leitor__palco', 'aria-labelledby': id + '-titulo' }, [
      criar('header', { classe: 'leitor__cabecalho' }, [edicao, titulo]),
      area,
      navegacao,
      dica,
      controles,
      criar('div', { classe: 'leitor__sobre' }, [tema, blocoPersonagens, creditos]),
      anuncio,
      revista,
      colorir,
      passatempos,
      trocaHistoria
    ]);

    const raiz = criar('div', { classe: 'leitor' }, [escolha, palco]);

    /* ======================================================================
       Comportamento
       ====================================================================== */

    /**
     * Legenda com as falas. Cada linha do campo "fala" (separada por \n) vira um
     * parágrafo, com o nome de quem fala em negrito ("Seo Jonas: ...").
     */
    function criarFalas(textoFala) {
      const linhas = String(textoFala || '').split('\n').map((l) => l.trim()).filter(Boolean);
      if (!linhas.length) return null;
      return criar('figcaption', { classe: 'quadro__fala' }, linhas.map((linha) => {
        const fala = separarFala(linha);
        return criar('p', { classe: 'quadro__linha' }, [
          fala.falante ? criar('strong', { classe: 'quadro__falante', texto: fala.falante + ': ' }) : null,
          fala.texto
        ]);
      }));
    }

    /** Cria o item <li> de um quadro (ou página), com imagem, aviso de erro e fala. */
    function criarQuadro(quadro, posicao) {
      const nomeUnidade = maiuscula(unidade(estado.historia));
      const descricao = quadro.alt && String(quadro.alt).trim();

      // Aviso mostrado quando a ilustração ainda não existe. Inclui a descrição da
      // cena, então ninguém perde a história (nem quem usa leitor de tela).
      const aviso = criar('div', { classe: 'quadro__aviso', hidden: true }, [
        criar('p', { classe: 'quadro__aviso-titulo', texto: 'Ilustração em preparação' }),
        criar('p', {
          classe: 'quadro__aviso-texto',
          texto: descricao ? 'Imagine a cena: ' + descricao : 'A arte deste quadro ainda está sendo desenhada.'
        })
      ]);

      const arte = criar('div', { classe: 'quadro__arte' }, [aviso]);

      function mostrarAviso() {
        arte.classList.add('quadro__arte--pendente');
        aviso.hidden = false;
      }

      if (quadro.imagem) {
        const imagem = criar('img', {
          classe: 'quadro__imagem',
          src: quadro.imagem,
          alt: descricao || (nomeUnidade + ' ' + posicao + ' da história'),
          loading: 'lazy',
          decoding: 'async'
        });
        // onerror: some a imagem quebrada e aparece o aviso; a navegação segue normal
        imagem.addEventListener('error', () => {
          imagem.remove();
          mostrarAviso();
        }, { once: true });
        arte.prepend(imagem);
      } else {
        mostrarAviso();
      }

      return criar('li', { classe: 'quadro', 'data-posicao': String(posicao) }, [
        criar('figure', { classe: 'quadro__figura' }, [
          // Número visual; o leitor de tela já ouve a posição pela lista e pelo anúncio
          criar('span', { classe: 'quadro__numero', 'aria-hidden': 'true', texto: String(posicao) }),
          arte,
          criarFalas(quadro.fala)
        ])
      ]);
    }

    /** Seção "Revista completa": botão de download do PDF, se houver. */
    function atualizarRevista(historia) {
      revista.hidden = !historia.pdf;
      if (!historia.pdf) { revista.replaceChildren(); return; }
      revista.replaceChildren(
        criar('h3', { classe: 'colorir__titulo', id: id + '-revista', texto: 'Revista completa' }),
        criar('p', { classe: 'colorir__status', texto: 'Quer ler no papel ou fazer as atividades com lápis? Baixe a revista inteira em PDF.' }),
        criar('div', { classe: 'colorir__acoes' }, [
          criar('a', { classe: 'botao', href: historia.pdf, download: true }, [
            'Baixar a revista em PDF',
            historia.pdfTamanho ? criar('span', { classe: 'revista__tamanho', texto: ' (' + historia.pdfTamanho + ')' }) : null
          ])
        ])
      );
    }

    /** Troca a história exibida. */
    function selecionarHistoria(posicao, focar) {
      const historia = historias[posicao];
      estado.historia = historia;
      estado.posicao = posicao;
      estado.quadros = ordenarQuadros(historia);
      estado.indice = 0;

      // aria-current marca a história aberta (além da cor, há o selo "Lendo agora" no CSS)
      botoesHistoria.forEach((botao, i) => {
        if (i === posicao) botao.setAttribute('aria-current', 'true');
        else botao.removeAttribute('aria-current');
      });

      edicao.textContent = rotuloEdicao(historia);
      titulo.textContent = historia.titulo || 'História sem título';

      // Revista de página inteira: proporção de página, rótulos "página" e texto oculto por padrão
      const revistaAtiva = ehRevista(historia);
      raiz.classList.toggle('leitor--paginas', revistaAtiva);
      rotuloFalas.textContent = revistaAtiva ? 'Mostrar texto da página' : 'Mostrar falas';
      rotulosModo[MODO_QUADRO].textContent = revistaAtiva ? 'Página por página' : 'Quadro a quadro';
      rotulosModo[MODO_COMPLETA].textContent = revistaAtiva ? 'Revista completa' : 'Tira completa';
      dica.textContent = 'Dica: use as setas ← → do teclado ou deslize o dedo sobre a ' +
        (revistaAtiva ? 'página.' : 'imagem.');
      navegacao.setAttribute('aria-label', 'Navegação entre ' + unidade(historia, true));

      creditos.textContent = historia.creditos || '';
      creditos.hidden = !historia.creditos;

      tema.replaceChildren();
      tema.hidden = !historia.temaHistorico;
      if (historia.temaHistorico) {
        tema.append(criar('strong', { texto: 'Tema histórico: ' }), historia.temaHistorico);
      }

      const personagens = Array.isArray(historia.personagens) ? historia.personagens : [];
      blocoPersonagens.hidden = !personagens.length;
      listaPersonagens.replaceChildren(...personagens.map((nome) =>
        criar('li', { classe: 'personagem-selo', texto: nome })
      ));

      area.setAttribute('aria-label', maiuscula(unidade(historia, true)) + ' da história ' + titulo.textContent);

      if (estado.quadros.length) {
        listaQuadros.replaceChildren(...estado.quadros.map((quadro, i) => criarQuadro(quadro, i + 1)));
      } else {
        listaQuadros.replaceChildren(criar('li', { classe: 'quadro quadro--vazio' }, [
          criar('p', { texto: 'As ' + unidade(historia, true) + ' desta história ainda estão sendo preparadas.' })
        ]));
      }

      atualizarRevista(historia);
      atualizarFolhaColorir(historia);
      atualizarPassatempos(historia);
      atualizarTrocaHistoria();
      atualizarModo();

      if (focar) {
        titulo.focus();
        anunciar('História aberta: ' + titulo.textContent + '. ' + estado.quadros.length + ' ' + unidade(historia, true) + '.');
      }
    }

    /** Mostra o quadro "indice" (no modo quadro a quadro) e atualiza o progresso. */
    function mostrarQuadro(indice, anunciarMudanca) {
      const total = estado.quadros.length;
      estado.indice = Math.max(0, Math.min(indice, total - 1));

      Array.from(listaQuadros.children).forEach((item, i) => {
        item.hidden = estado.modo === MODO_QUADRO && i !== estado.indice;
      });

      // aria-disabled (em vez de disabled) mantém o foco no botão no primeiro/último quadro
      const primeiro = estado.indice === 0;
      const ultimo = estado.indice === total - 1;
      botaoAnterior.setAttribute('aria-disabled', String(primeiro || !total));
      botaoProximo.setAttribute('aria-disabled', String(ultimo || !total));

      const nome = maiuscula(unidade(estado.historia));
      progressoTexto.textContent = total
        ? nome + ' ' + (estado.indice + 1) + ' de ' + total + (ultimo && total > 1 ? ' · Fim da história!' : '')
        : 'Sem ' + unidade(estado.historia, true);
      barraPreenchida.style.width = total ? ((estado.indice + 1) / total) * 100 + '%' : '0';

      if (anunciarMudanca) anunciarQuadroAtual();
    }

    function avancar(passo) {
      if (estado.modo !== MODO_QUADRO) return;
      const novo = estado.indice + passo;
      if (novo < 0 || novo >= estado.quadros.length) return;
      mostrarQuadro(novo, true);
      // Mantém o quadro visível em telas pequenas (sem animação: respeita "menos movimento")
      area.scrollIntoView({ block: 'nearest' });
    }

    function anunciarQuadroAtual() {
      const quadro = estado.quadros[estado.indice];
      if (!quadro) return;
      const partes = [maiuscula(unidade(estado.historia)) + ' ' + (estado.indice + 1) + ' de ' + estado.quadros.length + '.'];
      if (quadro.alt) partes.push('Cena: ' + quadro.alt);
      if (estado.falas && quadro.fala) partes.push('Texto: ' + String(quadro.fala).replace(/\n/g, ' '));
      if (estado.indice === estado.quadros.length - 1) partes.push('Fim da história.');
      anunciar(partes.join(' '));
    }

    function anunciar(mensagem) {
      anuncio.textContent = '';
      // pequeno atraso para o leitor de tela perceber a mudança mesmo com texto repetido
      window.setTimeout(() => { anuncio.textContent = mensagem; }, 50);
    }

    /** Troca entre "Quadro a quadro" e "Tira completa". */
    function definirModo(modo, salvar) {
      estado.modo = modo;
      if (salvar) salvarPreferencia(CHAVE_MODO, modo);
      atualizarModo();
      const nome = unidade(estado.historia);
      anunciar(modo === MODO_QUADRO
        ? 'Modo um por vez. ' + maiuscula(nome) + ' ' + (estado.indice + 1) + ' de ' + estado.quadros.length + '.'
        : 'Modo completo. Todas as ' + estado.quadros.length + ' ' + unidade(estado.historia, true) + ' estão na tela.');
    }

    function atualizarModo() {
      const quadroAQuadro = estado.modo === MODO_QUADRO;
      radiosModo[MODO_QUADRO].checked = quadroAQuadro;
      radiosModo[MODO_COMPLETA].checked = !quadroAQuadro;
      raiz.classList.toggle('leitor--completa', !quadroAQuadro);
      navegacao.hidden = !quadroAQuadro;
      dica.hidden = !quadroAQuadro;
      mostrarQuadro(estado.indice, false);
    }

    /** Mostra ou esconde as falas (continuam disponíveis para leitores de tela). */
    function aplicarFalas() {
      botaoFalas.setAttribute('aria-pressed', String(estado.falas));
      raiz.classList.toggle('leitor--sem-falas', !estado.falas);
    }

    /**
     * Folha para colorir: testa se o arquivo existe carregando-o como imagem.
     * - existe: mostra prévia + botões "Ver" e "Baixar";
     * - não existe: mostra aviso claro de que está em preparação.
     */
    let verificacaoAtual = 0;
    function atualizarFolhaColorir(historia) {
      const verificacao = ++verificacaoAtual;
      colorir.classList.remove('colorir--pendente');

      if (!historia.folhaColorir) {
        colorir.hidden = true;
        colorir.replaceChildren();
        return;
      }

      colorir.hidden = false;
      const status = criar('p', { classe: 'colorir__status', role: 'status', texto: 'Procurando a folha para colorir…' });
      colorir.replaceChildren(
        criar('h3', { classe: 'colorir__titulo', id: id + '-colorir', texto: 'Folha para colorir' }),
        status
      );

      const previa = new Image();
      previa.className = 'colorir__previa';
      previa.alt = 'Prévia da folha para colorir da história ' + (historia.titulo || '');

      previa.addEventListener('load', () => {
        if (verificacao !== verificacaoAtual) return; // usuário já trocou de história
        status.textContent = 'Pronta! Baixe em PDF, imprima em folha A4 e pinte do seu jeito.';
        const nomeHistoria = () => criar('span', { classe: 'somente-leitor', texto: ': ' + (historia.titulo || '') });

        // Botão principal: gera o PDF no próprio aparelho (js/pdf-folha.js)
        const rotuloPdf = criar('span', { texto: 'Baixar em PDF' });
        const botaoPdf = criar('button', { type: 'button', classe: 'botao colorir__pdf' }, [rotuloPdf, nomeHistoria()]);
        botaoPdf.addEventListener('click', () => baixarPdf(historia, previa, botaoPdf, rotuloPdf, status));

        colorir.append(
          previa,
          criar('div', { classe: 'colorir__acoes' }, [
            botaoPdf,
            criar('a', {
              classe: 'botao botao--secundario',
              href: historia.folhaColorir,
              target: '_blank',
              rel: 'noopener'
            }, ['Ver folha', nomeHistoria(), criar('span', { classe: 'somente-leitor', texto: ' (abre em nova aba)' })]),
            criar('a', {
              classe: 'botao botao--secundario',
              href: historia.folhaColorir,
              download: true
            }, ['Baixar imagem', nomeHistoria()])
          ])
        );
      }, { once: true });

      previa.addEventListener('error', () => {
        if (verificacao !== verificacaoAtual) return;
        colorir.classList.add('colorir--pendente');
        status.textContent = navigator.onLine
          ? 'A folha para colorir desta história ainda está em preparação. Volte em breve!'
          : 'Sem internet: a folha para colorir não pôde ser aberta agora. Tente de novo quando estiver conectado.';
      }, { once: true });

      previa.src = historia.folhaColorir;
    }

    /** Passatempos da história (se o módulo faltar, a seção some sem afetar o leitor). */
    function atualizarPassatempos(historia) {
      if (!window.Passatempos) { passatempos.hidden = true; return; }
      window.Passatempos.montar(passatempos, historia, id);
    }

    /**
     * Gera e baixa o PDF da folha para colorir.
     * O botão fica "ocupado" (aria-disabled) enquanto o PDF é montado, e o
     * resultado é anunciado na linha de status (role="status").
     */
    function baixarPdf(historia, imagem, botao, rotulo, status) {
      if (botao.getAttribute('aria-disabled') === 'true') return;
      if (!window.PdfFolha) {
        status.textContent = 'Não foi possível gerar o PDF agora. Use o botão "Baixar imagem".';
        return;
      }

      botao.setAttribute('aria-disabled', 'true');
      rotulo.textContent = 'Gerando PDF…';

      // Pequena pausa para a tela mostrar "Gerando PDF…" antes do trabalho pesado
      window.setTimeout(() => {
        try {
          const blob = window.PdfFolha.gerar({
            imagem: imagem,
            titulo: (historia.serie || 'Sapolândia – Edição ' + (historia.edicao || '?')) + ': ' + (historia.titulo || ''),
            rodape: 'Folha para colorir · Turminha da Cultura'
          });
          window.PdfFolha.baixar(blob, nomeArquivoPdf(historia));
          status.textContent = 'PDF pronto! Procure o arquivo na pasta de downloads e imprima em folha A4.';
        } catch (erro) {
          console.error('Erro ao gerar o PDF da folha para colorir:', erro);
          status.textContent = 'Não foi possível gerar o PDF agora. Use o botão "Baixar imagem".';
        } finally {
          botao.removeAttribute('aria-disabled');
          rotulo.textContent = 'Baixar em PDF';
        }
      }, 30);
    }

    /* ======================================================================
       Leitura em tela cheia
       - <dialog> que cobre a tela toda, fundo escuro, página inteira (contain);
       - "Fechar" no canto superior esquerdo; Esc também fecha;
       - Anterior/Próxima, setas ← →, toque nas bordas da página e deslizar;
       - botão "Texto" mostra a transcrição por cima da arte;
       - usa a Fullscreen API quando o aparelho permite (some a barra do navegador).
       ====================================================================== */
    if (telaCheiaAtual) telaCheiaAtual.remove();

    const tcFechar = criar('button', { type: 'button', classe: 'botao tela-cheia__fechar' }, [
      criar('span', { 'aria-hidden': 'true', texto: '✕' }), 'Fechar'
    ]);
    const tcPosicao = criar('p', { classe: 'tela-cheia__posicao' });
    const tcBotaoTexto = criar('button', { type: 'button', classe: 'botao tela-cheia__botao-texto', 'aria-pressed': 'false' }, ['Texto']);
    const tcImagem = criar('img', { classe: 'tela-cheia__imagem', alt: '', decoding: 'async' });
    const tcAviso = criar('p', { classe: 'tela-cheia__aviso', hidden: true });
    const tcTexto = criar('div', { classe: 'tela-cheia__texto', id: id + '-tc-texto', hidden: true });
    const tcPalco = criar('div', { classe: 'tela-cheia__palco' }, [tcImagem, tcAviso, tcTexto]);
    const tcAnterior = criar('button', { type: 'button', classe: 'botao tela-cheia__nav' }, [
      criar('span', { 'aria-hidden': 'true', texto: '◀' }), 'Anterior'
    ]);
    const tcProxima = criar('button', { type: 'button', classe: 'botao tela-cheia__nav' }, [
      'Próxima', criar('span', { 'aria-hidden': 'true', texto: '▶' })
    ]);
    const tcAnuncio = criar('div', { classe: 'somente-leitor', 'aria-live': 'polite', 'aria-atomic': 'true' });
    tcBotaoTexto.setAttribute('aria-controls', tcTexto.id);

    const telaCheia = criar('dialog', { classe: 'tela-cheia', 'aria-label': 'Leitura em tela cheia' }, [
      criar('div', { classe: 'tela-cheia__barra' }, [tcFechar, tcPosicao, tcBotaoTexto]),
      tcPalco,
      criar('div', { classe: 'tela-cheia__rodape', role: 'group', 'aria-label': 'Navegação' }, [tcAnterior, tcProxima]),
      tcAnuncio
    ]);
    document.body.append(telaCheia);
    telaCheiaAtual = telaCheia;
    const suportaDialogTC = typeof telaCheia.showModal === 'function';
    if (!suportaDialogTC) telaCheia.classList.add('tela-cheia--simples');

    /** Desenha a página/quadro atual na tela cheia. */
    function mostrarTelaCheia(anunciarMudanca) {
      const total = estado.quadros.length;
      const quadro = estado.quadros[estado.indice];
      if (!quadro) return;
      const nome = maiuscula(unidade(estado.historia));
      const descricao = quadro.alt && String(quadro.alt).trim();

      tcPosicao.textContent = nome + ' ' + (estado.indice + 1) + ' de ' + total;

      // Imagem (com aviso discreto se o arquivo ainda não existir)
      tcAviso.hidden = true;
      tcImagem.hidden = !quadro.imagem;
      tcImagem.onerror = () => {
        tcImagem.hidden = true;
        tcAviso.hidden = false;
        tcAviso.textContent = 'Ilustração em preparação.' + (descricao ? ' Imagine a cena: ' + descricao : '');
      };
      if (quadro.imagem) {
        tcImagem.src = quadro.imagem;
        tcImagem.alt = descricao || (nome + ' ' + (estado.indice + 1));
      } else {
        tcImagem.onerror();
      }

      // Transcrição (reaproveita o mesmo formato da legenda do leitor)
      const falas = criarFalas(quadro.fala);
      tcTexto.replaceChildren(...(falas
        ? Array.from(falas.childNodes)        // só os parágrafos (sem o <figcaption>)
        : [criar('p', { texto: 'Esta ' + unidade(estado.historia) + ' não tem texto.' })]));

      tcAnterior.setAttribute('aria-disabled', String(estado.indice === 0));
      tcProxima.setAttribute('aria-disabled', String(estado.indice === total - 1));

      // Pré-carrega a próxima imagem para a troca ser instantânea
      const proximo = estado.quadros[estado.indice + 1];
      if (proximo && proximo.imagem) new Image().src = proximo.imagem;

      if (anunciarMudanca) {
        const partes = [tcPosicao.textContent + '.'];
        if (descricao) partes.push('Cena: ' + descricao);
        if (estado.indice === total - 1) partes.push('Fim da história.');
        tcAnuncio.textContent = '';
        window.setTimeout(() => { tcAnuncio.textContent = partes.join(' '); }, 50);
      }
    }

    function navegarTelaCheia(passo) {
      const novo = estado.indice + passo;
      if (novo < 0 || novo >= estado.quadros.length) return;
      mostrarQuadro(novo, false);       // mantém o leitor sincronizado por trás
      mostrarTelaCheia(true);
    }

    function abrirTelaCheia() {
      if (!estado.quadros.length) return;
      mostrarTelaCheia(false);
      document.documentElement.classList.add('modal-aberto');
      if (suportaDialogTC) telaCheia.showModal();
      else telaCheia.setAttribute('open', '');
      tcFechar.focus();
      // Tela cheia de verdade, quando o navegador permite (no iPhone, fica só a janela)
      const doc = document.documentElement;
      if (doc.requestFullscreen && !document.fullscreenElement) {
        doc.requestFullscreen({ navigationUI: 'hide' }).catch(() => { /* sem permissão: segue em janela */ });
      }
    }

    function fecharTelaCheia() {
      if (suportaDialogTC) {
        if (telaCheia.open) telaCheia.close();      // dispara "close" → aoFecharTelaCheia
      } else if (telaCheia.hasAttribute('open')) {
        telaCheia.removeAttribute('open');
        aoFecharTelaCheia();
      }
    }

    function aoFecharTelaCheia() {
      document.documentElement.classList.remove('modal-aberto');
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      // Volta para o leitor na mesma página em que parou
      if (estado.modo === MODO_QUADRO) area.scrollIntoView({ block: 'nearest' });
      else if (listaQuadros.children[estado.indice]) listaQuadros.children[estado.indice].scrollIntoView({ block: 'start' });
      botaoTelaCheia.focus({ preventScroll: true });
    }

    tcFechar.addEventListener('click', fecharTelaCheia);
    tcAnterior.addEventListener('click', () => navegarTelaCheia(-1));
    tcProxima.addEventListener('click', () => navegarTelaCheia(1));
    telaCheia.addEventListener('close', aoFecharTelaCheia);

    tcBotaoTexto.addEventListener('click', () => {
      const mostrar = tcTexto.hidden;
      tcTexto.hidden = !mostrar;
      tcBotaoTexto.setAttribute('aria-pressed', String(mostrar));
    });

    // Esc com a tela cheia do navegador ativa: o navegador sai do modo; fechamos junto
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement && telaCheia.isConnected && telaCheia.open) fecharTelaCheia();
    });

    telaCheia.addEventListener('keydown', (evento) => {
      if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
      if (evento.key === 'ArrowRight') { evento.preventDefault(); navegarTelaCheia(1); }
      else if (evento.key === 'ArrowLeft') { evento.preventDefault(); navegarTelaCheia(-1); }
      else if (evento.key === 'Escape' && !suportaDialogTC) { evento.preventDefault(); fecharTelaCheia(); }
    });

    // Toque nas bordas da página: 30% da esquerda volta, 30% da direita avança
    tcPalco.addEventListener('click', (evento) => {
      if (evento.target.closest('.tela-cheia__texto')) return;
      const caixa = tcPalco.getBoundingClientRect();
      const x = (evento.clientX - caixa.left) / caixa.width;
      if (x < 0.3) navegarTelaCheia(-1);
      else if (x > 0.7) navegarTelaCheia(1);
    });

    // Deslizar o dedo para os lados troca de página
    let toqueTC = null;
    tcPalco.addEventListener('touchstart', (evento) => {
      toqueTC = evento.touches.length === 1 ? { x: evento.touches[0].clientX, y: evento.touches[0].clientY } : null;
    }, { passive: true });
    tcPalco.addEventListener('touchend', (evento) => {
      if (!toqueTC) return;
      const dx = evento.changedTouches[0].clientX - toqueTC.x;
      const dy = evento.changedTouches[0].clientY - toqueTC.y;
      toqueTC = null;
      if (Math.abs(dx) >= DESLIZE_MINIMO && Math.abs(dx) > Math.abs(dy) * 1.5) navegarTelaCheia(dx < 0 ? 1 : -1);
    }, { passive: true });

    /* ---------- Teclado: setas trocam de quadro com o foco dentro do leitor ---------- */
    palco.addEventListener('keydown', (evento) => {
      if (estado.modo !== MODO_QUADRO) return;
      if (evento.altKey || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
      // Nos radios, as setas trocam o modo de leitura (comportamento nativo): não interferir
      if (evento.target.matches('input, select, textarea')) return;
      // Nos passatempos, as setas andam pela grade do jogo
      if (evento.target.closest('.passatempos')) return;

      if (evento.key === 'ArrowRight') {
        evento.preventDefault();
        avancar(1);
      } else if (evento.key === 'ArrowLeft') {
        evento.preventDefault();
        avancar(-1);
      }
    });

    /* ---------- Toque: deslizar para os lados troca de quadro ---------- */
    let toqueInicial = null;
    area.addEventListener('touchstart', (evento) => {
      toqueInicial = evento.touches.length === 1
        ? { x: evento.touches[0].clientX, y: evento.touches[0].clientY }
        : null;
    }, { passive: true });

    area.addEventListener('touchend', (evento) => {
      if (!toqueInicial || estado.modo !== MODO_QUADRO) return;
      const toque = evento.changedTouches[0];
      const dx = toque.clientX - toqueInicial.x;
      const dy = toque.clientY - toqueInicial.y;
      toqueInicial = null;
      // Só conta gesto claramente horizontal (para não atrapalhar a rolagem da página)
      if (Math.abs(dx) >= DESLIZE_MINIMO && Math.abs(dx) > Math.abs(dy) * 1.5) {
        avancar(dx < 0 ? 1 : -1);
      }
    }, { passive: true });

    /* ---------- Inicialização ---------- */
    aplicarFalas();
    selecionarHistoria(0, false);
    conteiner.replaceChildren(raiz);
  }

  // Interface pública usada pelo app.js
  window.LeitorSapolandia = { montar: montar };
})();
