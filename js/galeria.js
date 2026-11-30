/**
 * Cultura Castro - Galeria de fotos com filtro por evento e visualização ampliada
 *
 * Recursos:
 *  - botões de filtro gerados a partir do campo "evento" de data/galeria.json;
 *  - contador de fotos visíveis, anunciado a leitores de tela;
 *  - grade leve (loading="lazy", decoding="async") com aviso quando a foto falta;
 *  - visualização ampliada em <dialog> nativo: Anterior/Próxima/Fechar,
 *    teclas Esc e ← →, foco preso no modal e devolvido à foto ao fechar.
 *
 * JavaScript puro, sem dependências. O app.js chama:
 *     window.GaleriaCastro.montar(conteiner, fotos)
 * Todo o texto vindo do JSON é inserido com textContent (sem risco de XSS).
 */
(function () {
  'use strict';

  const TODOS = '__todos__';                       // valor do filtro "Todos os eventos"
  const SEM_EVENTO = 'Outros registros';           // fotos sem o campo "evento"

  // Só existe um modal por vez; se a galeria for montada de novo, o antigo é removido
  let modalAtual = null;

  /* ======================================================================
     Utilitários
     ====================================================================== */

  /** Cria um elemento com atributos e filhos ("texto" = textContent, "classe" = className). */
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

  /** "15 de outubro de 2026" a partir de AAAA-MM-DD (meio-dia evita erro de fuso). */
  function formatarData(iso) {
    if (!iso) return '';
    const data = new Date(String(iso).slice(0, 10) + 'T12:00:00');
    if (Number.isNaN(data.getTime())) return String(iso);
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }).format(data);
  }

  /** "Exibindo 1 foto" / "Exibindo 4 fotos". */
  function plural(quantidade, singular, pluralTexto) {
    return quantidade + ' ' + (quantidade === 1 ? singular : pluralTexto);
  }

  /** Normaliza os itens do JSON: alt sempre preenchido e evento sempre definido. */
  function prepararFotos(lista) {
    return lista
      .filter((foto) => foto && typeof foto === 'object')
      .map((foto, i) => {
        const evento = (foto.evento && String(foto.evento).trim()) || SEM_EVENTO;
        let alt = foto.alt && String(foto.alt).trim();
        if (!alt) {
          console.warn('Foto sem "alt" em data/galeria.json (id ' + (foto.id || i) + '). Preencha o campo alt.');
          alt = foto.legenda || 'Foto do evento ' + evento;
        }
        return Object.assign({}, foto, { evento: evento, alt: alt, chave: String(foto.id || 'foto-' + i) });
      })
      // Mais recentes primeiro
      .sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
  }

  /**
   * Cria a imagem com tratamento de erro: se o arquivo não carregar, a imagem é
   * trocada por um bloco com texto (sem ícone quebrado), que mantém a descrição
   * para leitores de tela.
   */
  function criarFoto(foto, classe) {
    const indisponivel = () => criar('div', {
      classe: classe + ' foto-indisponivel',
      role: 'img',
      'aria-label': 'Foto não disponível no momento. ' + foto.alt
    }, [
      criar('span', { classe: 'foto-indisponivel__icone', 'aria-hidden': 'true', texto: '📷' }),
      criar('span', { classe: 'foto-indisponivel__texto', 'aria-hidden': 'true', texto: 'Foto não disponível no momento' })
    ]);

    if (!foto.imagem) return indisponivel();

    const imagem = criar('img', {
      classe: classe,
      src: foto.imagem,
      alt: foto.alt,
      loading: 'lazy',
      decoding: 'async'
    });
    imagem.addEventListener('error', () => imagem.replaceWith(indisponivel()), { once: true });
    return imagem;
  }

  /* ======================================================================
     Montagem da galeria
     ====================================================================== */

  function montar(conteiner, lista) {
    const fotos = prepararFotos(lista || []);

    if (!fotos.length) {
      conteiner.replaceChildren(
        criar('div', { classe: 'mensagem' }, [criar('p', { texto: 'A galeria ainda está vazia. Volte em breve!' })])
      );
      return;
    }

    const estado = {
      filtro: TODOS,
      visiveis: fotos,     // fotos que passam no filtro atual (na ordem da grade)
      indiceModal: 0,
      origem: null         // botão que abriu o modal (recebe o foco de volta)
    };

    /* ---------- 1. Filtros por evento ---------- */

    // Eventos únicos, na ordem em que aparecem (do mais recente ao mais antigo)
    const eventos = [];
    fotos.forEach((foto) => {
      if (!eventos.includes(foto.evento)) eventos.push(foto.evento);
    });

    const botoesFiltro = [];
    function criarFiltro(valor, rotulo, quantidade) {
      const botao = criar('button', {
        type: 'button',
        classe: 'filtro',
        'aria-pressed': String(valor === estado.filtro)
      }, [
        rotulo,
        // Quantidade de fotos do evento, ex.: "(2)"; o texto oculto evita ler só "parêntese 2"
        criar('span', { classe: 'filtro__quantidade', 'aria-hidden': 'true', texto: '(' + quantidade + ')' }),
        criar('span', { classe: 'somente-leitor', texto: ', ' + plural(quantidade, 'foto', 'fotos') })
      ]);
      botao.dataset.valor = valor;
      botao.addEventListener('click', () => aplicarFiltro(valor));
      botoesFiltro.push(botao);
      return botao;
    }

    const filtros = criar('div', {
      classe: 'filtros',
      role: 'group',
      'aria-label': 'Filtrar fotos por evento'
    }, [
      criarFiltro(TODOS, 'Todos os eventos', fotos.length),
      ...eventos.map((evento) =>
        criarFiltro(evento, evento, fotos.filter((foto) => foto.evento === evento).length)
      )
    ]);

    // Contador discreto, anunciado ao leitor de tela quando o filtro muda
    const contador = criar('p', { classe: 'galeria__contador', role: 'status', 'aria-live': 'polite' });

    /* ---------- 2. Grade de fotos ---------- */

    // Cada item é criado uma vez; o filtro só mostra/esconde (rápido e sem recarregar imagens)
    const itens = fotos.map((foto) => {
      const botaoAbrir = criar('button', { type: 'button', classe: 'galeria__abrir' }, [
        criar('span', { classe: 'somente-leitor', texto: 'Ampliar foto: ' }),
        criarFoto(foto, 'galeria__foto')
      ]);
      botaoAbrir.addEventListener('click', () => abrirModal(foto, botaoAbrir));

      const item = criar('li', { classe: 'galeria__item' }, [
        criar('figure', { classe: 'galeria__figura' }, [
          botaoAbrir,
          criar('figcaption', { classe: 'galeria__legenda' }, [
            criar('span', { classe: 'galeria__evento', texto: foto.evento }),
            foto.data ? criar('time', { classe: 'galeria__data', datetime: foto.data, texto: formatarData(foto.data) }) : null,
            foto.legenda ? criar('span', { classe: 'galeria__texto', texto: foto.legenda }) : null,
            // "credito" é opcional no JSON (ex.: "Secretaria Municipal de Cultura")
            foto.credito ? criar('span', { classe: 'galeria__credito', texto: 'Foto: ' + foto.credito }) : null
          ])
        ])
      ]);
      return { foto: foto, item: item };
    });

    const grade = criar('ul', { classe: 'galeria', role: 'list' }, itens.map((registro) => registro.item));

    function aplicarFiltro(valor) {
      estado.filtro = valor;
      botoesFiltro.forEach((botao) => botao.setAttribute('aria-pressed', String(botao.dataset.valor === valor)));

      estado.visiveis = [];
      itens.forEach((registro) => {
        const mostrar = valor === TODOS || registro.foto.evento === valor;
        registro.item.hidden = !mostrar;
        if (mostrar) estado.visiveis.push(registro.foto);
      });

      const total = plural(estado.visiveis.length, 'foto', 'fotos');
      contador.textContent = valor === TODOS
        ? 'Exibindo ' + total + ' de eventos'
        : 'Exibindo ' + total + ' de: ' + valor;
    }

    /* ======================================================================
       3. Visualização ampliada (modal)
       ====================================================================== */

    if (modalAtual) modalAtual.remove();

    const tituloModal = criar('h2', { classe: 'modal__titulo', id: 'galeria-modal-titulo', tabindex: '-1' });
    const dataModal = criar('p', { classe: 'modal__data' });
    const posicaoModal = criar('p', { classe: 'modal__posicao', 'aria-live': 'polite', 'aria-atomic': 'true' });
    const molduraModal = criar('div', { classe: 'modal__moldura' });
    const legendaModal = criar('p', { classe: 'modal__legenda', id: 'galeria-modal-legenda' });

    const botaoFechar = criar('button', { type: 'button', classe: 'botao botao--secundario modal__fechar' }, [
      criar('span', { 'aria-hidden': 'true', texto: '✕' }), 'Fechar'
    ]);
    const botaoAnterior = criar('button', { type: 'button', classe: 'botao modal__nav' }, [
      criar('span', { 'aria-hidden': 'true', texto: '◀' }), 'Anterior'
    ]);
    const botaoProxima = criar('button', { type: 'button', classe: 'botao modal__nav' }, [
      'Próxima', criar('span', { 'aria-hidden': 'true', texto: '▶' })
    ]);

    const modal = criar('dialog', {
      classe: 'modal',
      'aria-labelledby': tituloModal.id,
      'aria-describedby': legendaModal.id
    }, [
      criar('div', { classe: 'modal__caixa' }, [
        criar('header', { classe: 'modal__cabecalho' }, [
          criar('div', { classe: 'modal__info' }, [tituloModal, dataModal]),
          botaoFechar
        ]),
        molduraModal,
        legendaModal,
        criar('div', { classe: 'modal__navegacao', role: 'group', 'aria-label': 'Navegar entre as fotos' }, [
          botaoAnterior, posicaoModal, botaoProxima
        ]),
        criar('p', { classe: 'modal__dica', texto: 'Use as setas ← → para navegar e Esc para fechar.' })
      ])
    ]);
    document.body.append(modal);
    modalAtual = modal;

    // <dialog> com showModal() já prende o foco e deixa o resto da página inerte.
    // Em navegadores muito antigos, cai no modo simples com o atributo "open".
    const suportaDialog = typeof modal.showModal === 'function';
    if (!suportaDialog) modal.classList.add('modal--simples');

    function mostrarFotoNoModal(indice, anunciar) {
      const total = estado.visiveis.length;
      estado.indiceModal = Math.max(0, Math.min(indice, total - 1));
      const foto = estado.visiveis[estado.indiceModal];

      tituloModal.textContent = foto.evento;
      dataModal.textContent = foto.data ? formatarData(foto.data) : '';
      dataModal.hidden = !foto.data;
      legendaModal.textContent = foto.legenda || '';
      legendaModal.hidden = !foto.legenda;
      molduraModal.replaceChildren(criarFoto(foto, 'modal__foto'));

      // aria-disabled mantém o foco no botão quando chega à primeira/última foto
      botaoAnterior.setAttribute('aria-disabled', String(estado.indiceModal === 0));
      botaoProxima.setAttribute('aria-disabled', String(estado.indiceModal === total - 1));

      const posicao = 'Foto ' + (estado.indiceModal + 1) + ' de ' + total;
      // Ao navegar, a região "ao vivo" anuncia posição e legenda
      posicaoModal.textContent = anunciar && foto.legenda ? posicao + '. ' + foto.legenda : posicao;
      if (anunciar) {
        // depois do anúncio, deixa só o texto curto visível
        window.setTimeout(() => { posicaoModal.textContent = posicao; }, 1500);
      }
    }

    function navegar(passo) {
      const novo = estado.indiceModal + passo;
      if (novo < 0 || novo >= estado.visiveis.length) return;
      mostrarFotoNoModal(novo, true);
    }

    function abrirModal(foto, origem) {
      estado.origem = origem;
      mostrarFotoNoModal(estado.visiveis.indexOf(foto), false);
      document.documentElement.classList.add('modal-aberto');  // trava a rolagem do fundo
      if (suportaDialog) modal.showModal();
      else modal.setAttribute('open', '');
      // Foco no título: o leitor de tela anuncia o nome do evento logo ao abrir
      tituloModal.focus();
    }

    function fecharModal() {
      if (suportaDialog) {
        if (modal.open) modal.close();   // dispara o evento "close" abaixo
      } else {
        modal.removeAttribute('open');
        aoFechar();
      }
    }

    function aoFechar() {
      document.documentElement.classList.remove('modal-aberto');
      // Devolve o foco para a foto que abriu o modal
      if (estado.origem && estado.origem.isConnected) estado.origem.focus();
    }

    botaoFechar.addEventListener('click', fecharModal);
    botaoAnterior.addEventListener('click', () => navegar(-1));
    botaoProxima.addEventListener('click', () => navegar(1));
    modal.addEventListener('close', aoFechar);

    // Toque/clique fora da caixa (no fundo escurecido) também fecha
    modal.addEventListener('click', (evento) => {
      if (evento.target === modal) fecharModal();
    });

    // Teclado: ← → navegam; Esc fecha (no <dialog> nativo, Esc já dispara "cancel")
    modal.addEventListener('keydown', (evento) => {
      if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
      if (evento.key === 'ArrowRight') {
        evento.preventDefault();
        navegar(1);
      } else if (evento.key === 'ArrowLeft') {
        evento.preventDefault();
        navegar(-1);
      } else if (evento.key === 'Escape' && !suportaDialog) {
        evento.preventDefault();
        fecharModal();
      }
    });

    // Deslizar o dedo para os lados troca de foto no celular
    let toqueInicial = null;
    molduraModal.addEventListener('touchstart', (evento) => {
      toqueInicial = evento.touches.length === 1 ? evento.touches[0].clientX : null;
    }, { passive: true });
    molduraModal.addEventListener('touchend', (evento) => {
      if (toqueInicial === null) return;
      const dx = evento.changedTouches[0].clientX - toqueInicial;
      toqueInicial = null;
      if (Math.abs(dx) >= 50) navegar(dx < 0 ? 1 : -1);
    }, { passive: true });

    /* ---------- Inicialização ---------- */
    aplicarFiltro(TODOS);
    conteiner.replaceChildren(filtros, contador, grade);
  }

  // Interface pública usada pelo app.js
  window.GaleriaCastro = { montar: montar };
})();
