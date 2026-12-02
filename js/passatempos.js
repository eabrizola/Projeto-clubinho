/**
 * Turminha da Cultura - Passatempos interativos da Sapolândia
 *
 * Cada história de data/sapolandia.json pode ter o campo "passatempos":
 *   { "tipo": "caca-palavras", "palavras": ["TROPEIRO", "MULA", ...] }
 *   { "tipo": "cruzadas", "pistas": [{ "resposta": "MULA", "dica": "Animal de carga" }, ...] }
 *   { "tipo": "sudoku", "tamanho": 4 }        (4 = figuras da turma; 6 = números)
 *   { "tipo": "sete-erros", "quadro": 2 }     (número da página/quadro da história)
 *   { "tipo": "sete-erros", "original": "...webp", "diferente": "...webp",
 *     "diferencas": [{ "x": 0.42, "y": 0.31, "r": 0.05 }, ...] }
 *       (figuras desenhadas à mão; x, y e r são frações da largura/altura,
 *        calculadas pelo gerador comparando as duas imagens)
 *
 * As grades são montadas aqui mesmo, a partir das palavras e da imagem:
 * - caça-palavras e cruzadas: as palavras são encaixadas sozinhas na grade;
 * - sudoku: o tabuleiro é sorteado e tem sempre uma única solução;
 * - 7 erros: a segunda figura é uma cópia da página com 7 mudanças desenhadas
 *   no próprio aparelho (cor trocada, detalhe que some, objeto a mais...).
 * O sorteio usa o id da história como "semente": todo mundo vê o mesmo jogo,
 * e o botão "Novo jogo" sorteia outro.
 *
 * JavaScript puro. O leitor-sapolandia.js chama:
 *     window.Passatempos.montar(conteiner, historia, prefixoDeId)
 * Todo texto vindo do JSON entra com textContent (sem risco de XSS).
 */
(function () {
  'use strict';

  /* ======================================================================
     Utilitários
     ====================================================================== */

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

  function botao(texto, classe, acao) {
    const b = criar('button', { type: 'button', classe: 'botao ' + (classe || '') }, [texto]);
    b.addEventListener('click', acao);
    return b;
  }

  /** Números "aleatórios" repetíveis a partir de um texto (mulberry32). */
  function sorteador(texto) {
    let h = 2166136261;
    for (const ch of String(texto)) {
      h ^= ch.codePointAt(0);
      h = Math.imul(h, 16777619);
    }
    let a = h >>> 0;
    const rnd = () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    rnd.inteiro = (n) => Math.floor(rnd() * n);
    rnd.embaralhar = (lista) => {
      for (let i = lista.length - 1; i > 0; i--) {
        const j = rnd.inteiro(i + 1);
        [lista[i], lista[j]] = [lista[j], lista[i]];
      }
      return lista;
    };
    return rnd;
  }

  /** "Feijão" -> "FEIJAO": só letras A-Z, sem acento (Ç vira C). */
  function normalizar(texto) {
    return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase().replace(/[^A-Z]/g, '');
  }

  /**
   * Estrutura comum de um jogo: título, instrução, área do jogo, linha de
   * status (anunciada pelo leitor de tela) e botões.
   */
  function cascaJogo(id, titulo, instrucao) {
    const corpo = criar('div', { classe: 'jogo__corpo' });
    const status = criar('p', { classe: 'jogo__status', role: 'status' });
    const acoes = criar('div', { classe: 'jogo__acoes' });
    const artigo = criar('article', { classe: 'jogo', 'aria-labelledby': id + '-titulo' }, [
      criar('h4', { classe: 'jogo__titulo', id: id + '-titulo', texto: titulo }),
      criar('p', { classe: 'jogo__instrucao', texto: instrucao }),
      corpo,
      status,
      acoes
    ]);
    return {
      artigo, corpo, status, acoes,
      vitoria(mensagem) {
        artigo.classList.add('jogo--vitoria');
        status.textContent = mensagem;
      },
      reiniciar() {
        artigo.classList.remove('jogo--vitoria');
        status.textContent = '';
      }
    };
  }

  /** Grade de botões navegável pelas setas (um só botão na ordem do Tab). */
  function navegacaoPorSetas(grade, colunas, celulas) {
    let atual = 0;
    celulas.forEach((c, i) => c.setAttribute('tabindex', i === 0 ? '0' : '-1'));
    function focar(i) {
      celulas[atual].setAttribute('tabindex', '-1');
      atual = i;
      celulas[atual].setAttribute('tabindex', '0');
      celulas[atual].focus();
    }
    grade.addEventListener('focusin', (e) => {
      const i = celulas.indexOf(e.target);
      if (i >= 0 && i !== atual) {
        celulas[atual].setAttribute('tabindex', '-1');
        atual = i;
        e.target.setAttribute('tabindex', '0');
      }
    });
    grade.addEventListener('keydown', (e) => {
      const linhas = celulas.length / colunas;
      const l = Math.floor(atual / colunas);
      const c = atual % colunas;
      let novo = null;
      if (e.key === 'ArrowRight' && c < colunas - 1) novo = atual + 1;
      else if (e.key === 'ArrowLeft' && c > 0) novo = atual - 1;
      else if (e.key === 'ArrowDown' && l < linhas - 1) novo = atual + colunas;
      else if (e.key === 'ArrowUp' && l > 0) novo = atual - colunas;
      else if (e.key === 'Home') novo = l * colunas;
      else if (e.key === 'End') novo = l * colunas + colunas - 1;
      if (novo === null) return;
      e.preventDefault();
      focar(novo);
    });
  }

  // Cores das palavras achadas no caça-palavras (texto escuro: contraste alto)
  const CORES_ACHADAS = ['#FFD54F', '#81D4FA', '#A5D6A7', '#F8BBD0', '#FFCC80', '#CE93D8', '#B2EBF2', '#E6EE9C'];

  /* ======================================================================
     Caça-palavras
     ====================================================================== */

  const DIRECOES_CACA = [[0, 1], [1, 0], [1, 1]];          // →  ↓  ↘
  const LETRAS_SORTEIO = 'AAABCDEEEFGHIIJLMNOOOPQRRSSTTUUVXZ';

  function cacaPalavras(config, id, semente) {
    const vistas = new Set();
    const palavras = (config.palavras || [])
      .map((p) => ({ exibir: String(p).trim().toUpperCase(), letras: normalizar(p) }))
      .filter((p) => p.letras.length >= 2 && !vistas.has(p.letras) && vistas.add(p.letras));
    if (!palavras.length) return null;

    const maior = Math.max(...palavras.map((p) => p.letras.length));
    const tamanho = Math.min(14, Math.max(maior, Number(config.tamanho) || 0, 9));

    const casca = cascaJogo(id, config.titulo || 'Caça-palavras',
      'Encontre as palavras escondidas na horizontal (→), na vertical (↓) ou na diagonal (↘). ' +
      'Arraste o dedo da primeira até a última letra, ou toque na primeira letra e depois na última.');

    let rodada = 0;
    let estado = null;

    function sortearGrade(rnd) {
      const ordem = palavras.slice().sort((a, b) => b.letras.length - a.letras.length);
      for (let tentativa = 0; tentativa < 60; tentativa++) {
        const grade = Array.from({ length: tamanho }, () => Array(tamanho).fill(''));
        const colocadas = [];
        const coube = ordem.every((p) => {
          const n = p.letras.length;
          for (let t = 0; t < 300; t++) {
            const [dl, dc] = DIRECOES_CACA[rnd.inteiro(DIRECOES_CACA.length)];
            const maxL = dl ? tamanho - n : tamanho - 1;
            const maxC = dc ? tamanho - n : tamanho - 1;
            if (maxL < 0 || maxC < 0) continue;
            const l0 = rnd.inteiro(maxL + 1);
            const c0 = rnd.inteiro(maxC + 1);
            let livre = true;
            for (let i = 0; i < n && livre; i++) {
              const g = grade[l0 + dl * i][c0 + dc * i];
              if (g && g !== p.letras[i]) livre = false;
            }
            if (!livre) continue;
            const celulas = [];
            for (let i = 0; i < n; i++) {
              grade[l0 + dl * i][c0 + dc * i] = p.letras[i];
              celulas.push((l0 + dl * i) * tamanho + c0 + dc * i);
            }
            colocadas.push({ palavra: p, celulas, achada: false });
            return true;
          }
          return false;
        });
        if (!coube) continue;
        grade.forEach((linha) => linha.forEach((letra, c) => {
          if (!letra) linha[c] = LETRAS_SORTEIO[rnd.inteiro(LETRAS_SORTEIO.length)];
        }));
        return { grade, colocadas };
      }
      return null;
    }

    function montarRodada() {
      casca.reiniciar();
      const sorteio = sortearGrade(sorteador(semente + '|caca|' + rodada));
      if (!sorteio) {
        casca.corpo.replaceChildren(criar('p', { texto: 'Não foi possível montar este caça-palavras.' }));
        return;
      }
      const letras = sorteio.grade.flat();
      estado = { colocadas: sorteio.colocadas, inicio: null, arrasto: null, achadas: 0 };

      const celulas = letras.map((letra, i) => criar('button', {
        type: 'button',
        classe: 'caca__celula',
        'data-i': String(i),
        'aria-label': letra + ', linha ' + (Math.floor(i / tamanho) + 1) + ', coluna ' + (i % tamanho + 1)
      }, [letra]));
      const grade = criar('div', {
        classe: 'caca__grade',
        role: 'group',
        'aria-label': 'Grade de letras, ' + tamanho + ' por ' + tamanho + '. Use as setas para andar e Enter para escolher a primeira e a última letra.',
        style: '--colunas:' + tamanho
      }, celulas);
      estado.celulas = celulas;
      navegacaoPorSetas(grade, tamanho, celulas);

      const itensLista = estado.colocadas
        .slice().sort((a, b) => a.palavra.exibir.localeCompare(b.palavra.exibir, 'pt-BR'))
        .map((col) => {
          col.item = criar('li', { classe: 'caca__palavra' }, [col.palavra.exibir]);
          return col.item;
        });
      const lista = criar('div', { classe: 'caca__lista' }, [
        criar('p', { classe: 'jogo__rotulo', texto: 'Palavras (' + itensLista.length + ')' }),
        criar('ul', { role: 'list' }, itensLista)
      ]);

      casca.corpo.replaceChildren(criar('div', { classe: 'caca' }, [grade, lista]));
      ligarEventos(grade);
      casca.status.textContent = 'Encontre ' + estado.colocadas.length + ' palavras.';
    }

    /** Células na linha reta entre a e b (ou null se não for reta). */
    function linhaEntre(a, b) {
      const la = Math.floor(a / tamanho), ca = a % tamanho;
      const lb = Math.floor(b / tamanho), cb = b % tamanho;
      const dl = Math.sign(lb - la), dc = Math.sign(cb - ca);
      const passos = Math.max(Math.abs(lb - la), Math.abs(cb - ca));
      if (!(la === lb || ca === cb || Math.abs(lb - la) === Math.abs(cb - ca))) return null;
      const lista = [];
      for (let i = 0; i <= passos; i++) lista.push((la + dl * i) * tamanho + ca + dc * i);
      return lista;
    }

    function limparSelecao() {
      estado.celulas.forEach((c) => c.classList.remove('caca__celula--selecao', 'caca__celula--inicio'));
    }

    function mostrarSelecao(lista) {
      limparSelecao();
      (lista || []).forEach((i) => estado.celulas[i].classList.add('caca__celula--selecao'));
    }

    function marcarInicio(i) {
      limparSelecao();
      estado.inicio = i;
      if (i !== null) estado.celulas[i].classList.add('caca__celula--inicio');
    }

    function tentar(a, b) {
      const lista = linhaEntre(a, b);
      marcarInicio(null);
      if (!lista) {
        casca.status.textContent = 'As letras precisam estar em linha reta. Tente de novo!';
        return;
      }
      const texto = lista.map((i) => estado.celulas[i].textContent).join('');
      const invertido = texto.split('').reverse().join('');
      const achada = estado.colocadas.find((col) => !col.achada &&
        (col.palavra.letras === texto || col.palavra.letras === invertido));
      if (!achada) {
        casca.status.textContent = 'Hum, ' + texto + ' não está na lista. Tente de novo!';
        return;
      }
      achada.achada = true;
      estado.achadas++;
      const cor = CORES_ACHADAS[(estado.achadas - 1) % CORES_ACHADAS.length];
      lista.forEach((i) => {
        const celula = estado.celulas[i];
        celula.classList.add('caca__celula--achada');
        celula.style.setProperty('--cor-achada', cor);
      });
      achada.item.classList.add('caca__palavra--achada');
      achada.item.append(criar('span', { classe: 'somente-leitor', texto: ' (encontrada)' }));
      const faltam = estado.colocadas.length - estado.achadas;
      if (!faltam) casca.vitoria('Parabéns! Você encontrou todas as ' + estado.colocadas.length + ' palavras!');
      else casca.status.textContent = 'Muito bem, achou ' + achada.palavra.exibir + '! Falta' + (faltam > 1 ? 'm ' : ' ') + faltam + '.';
    }

    /** Toque simples ou Enter: 1º escolhe a primeira letra, 2º a última. */
    function tocar(i) {
      if (estado.inicio === null) {
        marcarInicio(i);
        casca.status.textContent = 'Primeira letra: ' + estado.celulas[i].textContent + '. Agora escolha a última letra da palavra.';
      } else if (estado.inicio === i) {
        marcarInicio(null);
        casca.status.textContent = 'Seleção cancelada.';
      } else {
        tentar(estado.inicio, i);
      }
    }

    function celulaEm(x, y) {
      const alvo = document.elementFromPoint(x, y);
      const celula = alvo && alvo.closest('.caca__celula');
      return celula && estado.celulas.includes(celula) ? Number(celula.dataset.i) : null;
    }

    function ligarEventos(grade) {
      // Teclado (Enter/Espaço geram "click" com detail 0)
      grade.addEventListener('click', (e) => {
        const celula = e.target.closest('.caca__celula');
        if (celula && e.detail === 0) tocar(Number(celula.dataset.i));
      });
      grade.addEventListener('pointerdown', (e) => {
        const celula = e.target.closest('.caca__celula');
        if (!celula || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        celula.focus({ preventScroll: true });
        estado.arrasto = { origem: Number(celula.dataset.i), moveu: false };
        try { grade.setPointerCapture(e.pointerId); } catch (erro) { /* ignora */ }
      });
      grade.addEventListener('pointermove', (e) => {
        if (!estado.arrasto) return;
        const i = celulaEm(e.clientX, e.clientY);
        if (i === null || i === estado.arrasto.origem) return;
        estado.arrasto.moveu = true;
        mostrarSelecao(linhaEntre(estado.arrasto.origem, i));
      });
      grade.addEventListener('pointerup', (e) => {
        if (!estado.arrasto) return;
        const { origem, moveu } = estado.arrasto;
        estado.arrasto = null;
        const i = celulaEm(e.clientX, e.clientY);
        if (!moveu) tocar(origem);
        else if (i !== null && i !== origem) tentar(origem, i);
        else marcarInicio(null);
      });
      grade.addEventListener('pointercancel', () => {
        estado.arrasto = null;
        marcarInicio(estado.inicio);
      });
    }

    casca.acoes.append(
      botao('Mostrar respostas', 'botao--secundario', () => {
        estado.colocadas.filter((c) => !c.achada)
          .forEach((c) => c.celulas.forEach((i) => estado.celulas[i].classList.add('caca__celula--resposta')));
        casca.status.textContent = 'As palavras que faltavam estão contornadas na grade.';
      }),
      botao('Novo caça-palavras', 'botao--secundario', () => {
        rodada++;
        montarRodada();
        casca.status.textContent = 'Grade nova! Encontre ' + estado.colocadas.length + ' palavras.';
      })
    );
    montarRodada();
    return casca.artigo;
  }

  /* ======================================================================
     Palavras cruzadas
     ====================================================================== */

  function chaveCasa(l, c) { return l + ',' + c; }

  /** Quantas letras a palavra cruza naquela posição (-1 = não cabe). */
  function cruzamentos(mapa, letras, l, c, dir) {
    const dl = dir === 'v' ? 1 : 0, dc = dir === 'h' ? 1 : 0, n = letras.length;
    if (mapa.has(chaveCasa(l - dl, c - dc)) || mapa.has(chaveCasa(l + dl * n, c + dc * n))) return -1;
    let cruz = 0;
    for (let i = 0; i < n; i++) {
      const L = l + dl * i, C = c + dc * i;
      const casa = mapa.get(chaveCasa(L, C));
      if (casa) {
        if (casa.letra !== letras[i] || casa[dir]) return -1;
        cruz++;
      } else if (mapa.has(chaveCasa(L + dc, C + dl)) || mapa.has(chaveCasa(L - dc, C - dl))) {
        return -1;    // encostaria de lado em outra palavra
      }
    }
    return cruz;
  }

  function limites(mapa) {
    let minL = Infinity, maxL = -Infinity, minC = Infinity, maxC = -Infinity;
    mapa.forEach((_, k) => {
      const [l, c] = k.split(',').map(Number);
      minL = Math.min(minL, l); maxL = Math.max(maxL, l);
      minC = Math.min(minC, c); maxC = Math.max(maxC, c);
    });
    return { minL, maxL, minC, maxC };
  }

  function colocar(mapa, palavra, l, c, dir) {
    const dl = dir === 'v' ? 1 : 0, dc = dir === 'h' ? 1 : 0;
    for (let i = 0; i < palavra.letras.length; i++) {
      const k = chaveCasa(l + dl * i, c + dc * i);
      const casa = mapa.get(k) || { letra: palavra.letras[i] };
      casa[dir] = true;
      mapa.set(k, casa);
    }
    return { palavra, l, c, dir };
  }

  /**
   * Encaixa as palavras numa grade compacta, cruzando o máximo possível.
   * A largura fica limitada (no celular cada casa precisa caber um dedo e uma
   * letra); a grade cresce para baixo, o que é fácil de rolar.
   */
  const LARGURA_MAXIMA_CRUZADAS = 11;

  function montarLayoutCruzadas(entradas, rnd) {
    const larguraMaxima = Math.max(LARGURA_MAXIMA_CRUZADAS, ...entradas.map((p) => p.letras.length));
    let melhor = null;
    for (let tentativa = 0; tentativa < 40; tentativa++) {
      const ordem = entradas.slice().sort((a, b) => b.letras.length - a.letras.length || rnd() - 0.5);
      if (tentativa) {                                  // varia a palavra inicial
        const j = rnd.inteiro(Math.min(3, ordem.length));
        [ordem[0], ordem[j]] = [ordem[j], ordem[0]];
      }
      const mapa = new Map();
      // Palavra mais comprida que a largura limite só cabe na horizontal... e vice-versa
      const primeiraDir = ordem[0].letras.length >= larguraMaxima ? 'h' : (rnd() < 0.5 ? 'h' : 'v');
      const colocadas = [colocar(mapa, ordem[0], 0, 0, primeiraDir)];
      let pendentes = ordem.slice(1);
      for (let volta = 0; volta < 3 && pendentes.length; volta++) {
        const sobraram = [];
        pendentes.forEach((p) => {
          let opcoes = [];
          mapa.forEach((casa, k) => {
            const [L, C] = k.split(',').map(Number);
            const dir = casa.h ? 'v' : 'h';
            if (casa.h && casa.v) return;
            for (let j = 0; j < p.letras.length; j++) {
              if (p.letras[j] !== casa.letra) continue;
              const l = dir === 'v' ? L - j : L, c = dir === 'h' ? C - j : C;
              const cruz = cruzamentos(mapa, p.letras, l, c, dir);
              if (cruz < 1) continue;
              // prefere cruzar mais e manter a grade quadradinha
              const b = limites(mapa);
              const fimL = dir === 'v' ? l + p.letras.length - 1 : l;
              const fimC = dir === 'h' ? c + p.letras.length - 1 : c;
              const alt = Math.max(b.maxL, fimL) - Math.min(b.minL, l) + 1;
              const larg = Math.max(b.maxC, fimC) - Math.min(b.minC, c) + 1;
              if (larg > larguraMaxima || alt > 17) continue;
              opcoes.push({ l, c, dir, nota: cruz * 20 - larg * 3 - alt - alt * larg * 0.05 + rnd() });
            }
          });
          if (!opcoes.length) { sobraram.push(p); return; }
          opcoes = opcoes.sort((a, b) => b.nota - a.nota);
          colocadas.push(colocar(mapa, p, opcoes[0].l, opcoes[0].c, opcoes[0].dir));
        });
        pendentes = sobraram;
      }
      const b = limites(mapa);
      const nota = colocadas.length * 1000 - (b.maxL - b.minL + 1) * (b.maxC - b.minC + 1);
      if (!melhor || nota > melhor.nota) melhor = { nota, colocadas, b };
      if (!pendentes.length && tentativa >= 12) break;
    }
    const { b } = melhor;
    return {
      linhas: b.maxL - b.minL + 1,
      colunas: b.maxC - b.minC + 1,
      palavras: melhor.colocadas.map((p) => Object.assign({}, p, { l: p.l - b.minL, c: p.c - b.minC }))
    };
  }

  function cruzadas(config, id, semente) {
    const vistas = new Set();
    const entradas = (config.pistas || [])
      .map((p) => ({ exibir: String(p.resposta || '').trim().toUpperCase(), letras: normalizar(p.resposta), dica: String(p.dica || '').trim() }))
      .filter((p) => p.letras.length >= 2 && p.dica && !vistas.has(p.letras) && vistas.add(p.letras));
    if (entradas.length < 2) return null;

    const casca = cascaJogo(id, config.titulo || 'Palavras cruzadas',
      'Leia as dicas e escreva as respostas na grade, uma letra em cada quadradinho (não precisa de acento). ' +
      'Toque numa dica ou num quadradinho para começar; tocar de novo no mesmo quadradinho troca entre horizontal e vertical.');

    const layout = montarLayoutCruzadas(entradas, sorteador(semente + '|cruzadas'));
    const { linhas, colunas } = layout;

    // Numeração: da esquerda para a direita, de cima para baixo
    const inicios = new Map();
    layout.palavras.slice().sort((a, b) => a.l - b.l || a.c - b.c).forEach((p) => {
      const k = chaveCasa(p.l, p.c);
      if (!inicios.has(k)) inicios.set(k, inicios.size + 1);
      p.numero = inicios.get(k);
    });

    // Casas da grade
    const casas = new Map();
    layout.palavras.forEach((p, indice) => {
      p.indice = indice;
      p.casas = [];
      for (let i = 0; i < p.palavra.letras.length; i++) {
        const l = p.l + (p.dir === 'v' ? i : 0), c = p.c + (p.dir === 'h' ? i : 0);
        const k = chaveCasa(l, c);
        if (!casas.has(k)) casas.set(k, { l, c, letra: p.palavra.letras[i], palavras: {} });
        const casa = casas.get(k);
        casa.palavras[p.dir] = { palavra: p, posicao: i };
        p.casas.push(casa);
      }
    });

    let direcao = 'h';
    let palavraAtual = null;
    const dicaAtual = criar('p', { classe: 'cruz__dica-atual', id: id + '-dica', 'aria-live': 'polite' });

    const grade = criar('div', { classe: 'cruz__grade', style: '--colunas:' + colunas });
    for (let l = 0; l < linhas; l++) {
      for (let c = 0; c < colunas; c++) {
        const casa = casas.get(chaveCasa(l, c));
        if (!casa) { grade.append(criar('div', { classe: 'cruz__vazio', 'aria-hidden': 'true' })); continue; }
        const rotulos = ['h', 'v'].filter((d) => casa.palavras[d]).map((d) => {
          const { palavra, posicao } = casa.palavras[d];
          return palavra.numero + ' ' + (d === 'h' ? 'horizontal' : 'vertical') + ', letra ' + (posicao + 1) + ' de ' + palavra.palavra.letras.length;
        });
        casa.input = criar('input', {
          type: 'text',
          classe: 'cruz__letra',
          inputmode: 'text',
          autocomplete: 'off',
          autocapitalize: 'characters',
          autocorrect: 'off',
          spellcheck: 'false',
          enterkeyhint: 'next',
          'aria-label': rotulos.join('; '),
          'aria-describedby': dicaAtual.id
        });
        const numero = inicios.get(chaveCasa(l, c));
        casa.elemento = criar('div', { classe: 'cruz__casa' }, [
          numero ? criar('span', { classe: 'cruz__numero', 'aria-hidden': 'true', texto: String(numero) }) : null,
          casa.input
        ]);
        grade.append(casa.elemento);
        ligarCasa(casa);
      }
    }

    // Listas de dicas
    function listaDicas(dir, titulo) {
      const itens = layout.palavras.filter((p) => p.dir === dir).sort((a, b) => a.numero - b.numero).map((p) => {
        p.botaoDica = criar('button', { type: 'button', classe: 'cruz__dica' }, [
          criar('strong', { texto: p.numero + '. ' }),
          p.palavra.dica + ' (' + p.palavra.letras.length + ' letras)'
        ]);
        p.botaoDica.addEventListener('click', () => {
          direcao = dir;
          const vazia = p.casas.find((casa) => !casa.input.value) || p.casas[0];
          vazia.input.focus();
        });
        return criar('li', {}, [p.botaoDica]);
      });
      if (!itens.length) return null;
      return criar('div', { classe: 'cruz__bloco-dicas' }, [
        criar('p', { classe: 'jogo__rotulo', texto: titulo }),
        criar('ul', { role: 'list', classe: 'cruz__dicas' }, itens)
      ]);
    }

    casca.corpo.append(criar('div', { classe: 'cruz' }, [
      criar('div', { classe: 'cruz__area' }, [dicaAtual, grade]),
      criar('div', { classe: 'cruz__todas-dicas' }, [listaDicas('h', 'Horizontais →'), listaDicas('v', 'Verticais ↓')])
    ]));
    dicaAtual.textContent = 'Toque numa dica ou num quadradinho para começar.';

    function destacar(palavra) {
      palavraAtual = palavra;
      casas.forEach((casa) => casa.elemento.classList.remove('cruz__casa--ativa'));
      layout.palavras.forEach((p) => p.botaoDica && p.botaoDica.classList.toggle('cruz__dica--ativa', p === palavra));
      if (!palavra) return;
      palavra.casas.forEach((casa) => casa.elemento.classList.add('cruz__casa--ativa'));
      dicaAtual.textContent = palavra.numero + ' ' + (palavra.dir === 'h' ? 'horizontal' : 'vertical') + ': ' +
        palavra.palavra.dica + ' (' + palavra.palavra.letras.length + ' letras)';
    }

    function palavraDaCasa(casa) {
      return (casa.palavras[direcao] || casa.palavras[direcao === 'h' ? 'v' : 'h']).palavra;
    }

    function moverNaPalavra(casa, passo) {
      const ref = casa.palavras[palavraAtual ? palavraAtual.dir : direcao];
      if (!ref) return;
      const proxima = ref.palavra.casas[ref.posicao + passo];
      if (proxima) proxima.input.focus();
    }

    function ligarCasa(casa) {
      casa.input.addEventListener('focus', () => {
        if (!casa.palavras[direcao]) direcao = direcao === 'h' ? 'v' : 'h';
        destacar(palavraDaCasa(casa));
        casa.input.select();
      });
      // Tocar de novo na casa que já está em foco troca a direção
      casa.input.addEventListener('pointerdown', () => {
        if (document.activeElement === casa.input && casa.palavras.h && casa.palavras.v) {
          direcao = direcao === 'h' ? 'v' : 'h';
          destacar(palavraDaCasa(casa));
        }
      });
      casa.input.addEventListener('input', () => {
        const letra = normalizar(casa.input.value).slice(-1);
        casa.input.value = letra;
        casa.elemento.classList.remove('cruz__casa--errada', 'cruz__casa--revelada');
        casa.input.removeAttribute('aria-invalid');
        if (letra) moverNaPalavra(casa, 1);
        conferirPalavras();
        verificarFim();
      });
      casa.input.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !casa.input.value) {
          e.preventDefault();
          const ref = casa.palavras[palavraAtual ? palavraAtual.dir : direcao];
          const anterior = ref && ref.palavra.casas[ref.posicao - 1];
          if (anterior) { anterior.input.value = ''; anterior.input.focus(); conferirPalavras(); }
          return;
        }
        const setas = { ArrowRight: [0, 1, 'h'], ArrowLeft: [0, -1, 'h'], ArrowDown: [1, 0, 'v'], ArrowUp: [-1, 0, 'v'] };
        const seta = setas[e.key];
        if (!seta) return;
        e.preventDefault();
        const vizinha = casas.get(chaveCasa(casa.l + seta[0], casa.c + seta[1]));
        if (casa.palavras[seta[2]]) direcao = seta[2];
        if (vizinha) vizinha.input.focus();
        else destacar(palavraDaCasa(casa));
      });
    }

    function conferirPalavras() {
      layout.palavras.forEach((p) => {
        const certa = p.casas.every((casa) => casa.input.value === casa.letra);
        p.botaoDica.classList.toggle('cruz__dica--certa', certa);
      });
    }

    function verificarFim() {
      const todas = Array.from(casas.values());
      if (todas.some((casa) => !casa.input.value)) {
        casca.artigo.classList.remove('jogo--vitoria');
        return;
      }
      if (todas.every((casa) => casa.input.value === casa.letra)) {
        casca.vitoria('Parabéns! Você completou as palavras cruzadas!');
      } else {
        casca.status.textContent = 'Grade cheia, mas tem letra trocada. Toque em “Conferir” para ver onde.';
      }
    }

    casca.acoes.append(
      botao('Conferir', '', () => {
        let erradas = 0, vazias = 0;
        casas.forEach((casa) => {
          const errada = casa.input.value && casa.input.value !== casa.letra;
          if (!casa.input.value) vazias++;
          if (errada) erradas++;
          casa.elemento.classList.toggle('cruz__casa--errada', !!errada);
          if (errada) casa.input.setAttribute('aria-invalid', 'true');
          else casa.input.removeAttribute('aria-invalid');
        });
        if (!erradas && !vazias) return verificarFim();
        casca.status.textContent = (erradas ? erradas + ' letra' + (erradas > 1 ? 's' : '') + ' para corrigir (em vermelho). ' : 'Nenhuma letra errada até agora! ') +
          (vazias ? 'Ainda falta' + (vazias > 1 ? 'm ' : ' ') + vazias + ' quadradinho' + (vazias > 1 ? 's.' : '.') : '');
      }),
      botao('Mostrar respostas', 'botao--secundario', () => {
        casas.forEach((casa) => {
          if (casa.input.value !== casa.letra) casa.elemento.classList.add('cruz__casa--revelada');
          casa.input.value = casa.letra;
          casa.elemento.classList.remove('cruz__casa--errada');
          casa.input.removeAttribute('aria-invalid');
        });
        conferirPalavras();
        casca.artigo.classList.remove('jogo--vitoria');
        casca.status.textContent = 'Pronto: todas as respostas estão na grade.';
      }),
      botao('Apagar tudo', 'botao--secundario', () => {
        casas.forEach((casa) => {
          casa.input.value = '';
          casa.elemento.classList.remove('cruz__casa--errada', 'cruz__casa--revelada');
          casa.input.removeAttribute('aria-invalid');
        });
        conferirPalavras();
        casca.reiniciar();
        casca.status.textContent = 'Grade limpa. Bom jogo!';
      })
    );
    return casca.artigo;
  }

  /* ======================================================================
     Sudoku (4×4 com a turma ou 6×6 com números)
     ====================================================================== */

  const FIGURAS_SUDOKU = [
    { nome: 'Chico', imagem: './img/turma/chico.webp' },
    { nome: 'Capy', imagem: './img/turma/capivara.webp' },
    { nome: 'Nhô Nenê', imagem: './img/turma/seo-nene.webp' },
    { nome: 'Capitão', imagem: './img/turma/capitao.webp' }
  ];

  function formatoSudoku(n) {
    return n === 6 ? { n: 6, bl: 2, bc: 3 } : { n: 4, bl: 2, bc: 2 };
  }

  /** Conta soluções (para em 2): garante que o tabuleiro tem resposta única. */
  function contarSolucoes(tab, f) {
    const { n, bl, bc } = f;
    const vazia = tab.indexOf(-1);
    if (vazia < 0) return 1;
    const l = Math.floor(vazia / n), c = vazia % n;
    let total = 0;
    for (let v = 0; v < n && total < 2; v++) {
      let pode = true;
      for (let i = 0; i < n && pode; i++) {
        if (tab[l * n + i] === v || tab[i * n + c] === v) pode = false;
      }
      const l0 = l - (l % bl), c0 = c - (c % bc);
      for (let i = 0; i < bl && pode; i++) {
        for (let j = 0; j < bc && pode; j++) if (tab[(l0 + i) * n + c0 + j] === v) pode = false;
      }
      if (!pode) continue;
      tab[vazia] = v;
      total += contarSolucoes(tab, f);
      tab[vazia] = -1;
    }
    return total;
  }

  function sortearSudoku(f, rnd) {
    const { n, bl, bc } = f;
    // Padrão válido + embaralhar faixas, linhas, colunas e símbolos
    const faixas = rnd.embaralhar(Array.from({ length: n / bl }, (_, i) => i));
    const linhas = faixas.flatMap((b) => rnd.embaralhar(Array.from({ length: bl }, (_, i) => b * bl + i)));
    const pilhas = rnd.embaralhar(Array.from({ length: n / bc }, (_, i) => i));
    const colunas = pilhas.flatMap((p) => rnd.embaralhar(Array.from({ length: bc }, (_, i) => p * bc + i)));
    const simbolos = rnd.embaralhar(Array.from({ length: n }, (_, i) => i));
    const solucao = [];
    linhas.forEach((l) => colunas.forEach((c) => {
      solucao.push(simbolos[(bc * (l % bl) + Math.floor(l / bl) + c) % n]);
    }));
    // Tira números enquanto a resposta continuar única
    const tabuleiro = solucao.slice();
    const alvo = n === 4 ? 6 : 15;               // quantas casas ficam preenchidas
    let preenchidas = n * n;
    rnd.embaralhar(Array.from({ length: n * n }, (_, i) => i)).forEach((i) => {
      if (preenchidas <= alvo) return;
      const guardado = tabuleiro[i];
      tabuleiro[i] = -1;
      if (contarSolucoes(tabuleiro.slice(), f) !== 1) tabuleiro[i] = guardado;
      else preenchidas--;
    });
    return { solucao, tabuleiro };
  }

  function sudoku(config, id, semente) {
    const f = formatoSudoku(Number(config.tamanho) === 6 ? 6 : 4);
    const { n, bl, bc } = f;
    const comFiguras = n === 4;
    const simbolos = comFiguras ? FIGURAS_SUDOKU
      : Array.from({ length: n }, (_, i) => ({ nome: String(i + 1) }));

    const casca = cascaJogo(id, config.titulo || (comFiguras ? 'Sudoku da turma' : 'Sudoku'),
      (comFiguras
        ? 'Cada personagem pode aparecer só uma vez em cada linha, em cada coluna e em cada quadrado de 2×2. '
        : 'Os números de 1 a 6 aparecem só uma vez em cada linha, em cada coluna e em cada retângulo de 2×3. ') +
      'Toque num quadradinho vazio e depois escolha ' + (comFiguras ? 'o personagem' : 'o número') + ' embaixo da grade' +
      (comFiguras ? ' (no teclado, use 1 a 4).' : '.'));

    let rodada = 0;
    let jogo = null;
    let selecionada = null;

    function desenharSimbolo(alvo, valor) {
      alvo.replaceChildren();
      if (valor < 0) return;
      const s = simbolos[valor];
      if (s.imagem) alvo.append(criar('img', { src: s.imagem, alt: '', class: 'sudoku__figura', decoding: 'async' }));
      else alvo.append(s.nome);
    }

    function rotuloCasa(i) {
      const valor = jogo.atual[i];
      return 'Linha ' + (Math.floor(i / n) + 1) + ', coluna ' + (i % n + 1) + ': ' +
        (valor < 0 ? 'vazio' : simbolos[valor].nome + (jogo.fixas[i] ? ' (já vem pronto)' : ''));
    }

    function montarRodada() {
      casca.reiniciar();
      const sorteio = sortearSudoku(f, sorteador(semente + '|sudoku|' + rodada));
      jogo = {
        solucao: sorteio.solucao,
        atual: sorteio.tabuleiro.slice(),
        fixas: sorteio.tabuleiro.map((v) => v >= 0)
      };
      selecionada = null;
      const celulas = jogo.atual.map((valor, i) => {
        const l = Math.floor(i / n), c = i % n;
        const classes = ['sudoku__casa'];
        if (jogo.fixas[i]) classes.push('sudoku__casa--fixa');
        if ((c + 1) % bc === 0 && c < n - 1) classes.push('sudoku__casa--borda-direita');
        if ((l + 1) % bl === 0 && l < n - 1) classes.push('sudoku__casa--borda-baixo');
        const celula = criar('button', { type: 'button', classe: classes.join(' '), 'data-i': String(i) });
        desenharSimbolo(celula, valor);
        celula.setAttribute('aria-label', rotuloCasa(i));
        celula.addEventListener('click', () => selecionar(i));
        celula.addEventListener('keydown', (e) => {
          if (/^[1-9]$/.test(e.key) && Number(e.key) <= n) { e.preventDefault(); selecionar(i); preencher(Number(e.key) - 1); }
          else if (['Backspace', 'Delete', '0'].includes(e.key)) { e.preventDefault(); selecionar(i); preencher(-1); }
        });
        return celula;
      });
      jogo.celulas = celulas;
      const grade = criar('div', {
        classe: 'sudoku__grade' + (comFiguras ? ' sudoku__grade--figuras' : ''),
        role: 'group',
        'aria-label': 'Tabuleiro ' + n + ' por ' + n + '. Use as setas para andar.',
        style: '--colunas:' + n
      }, celulas);
      navegacaoPorSetas(grade, n, celulas);

      const paleta = criar('div', { classe: 'sudoku__paleta', role: 'group', 'aria-label': comFiguras ? 'Escolha o personagem' : 'Escolha o número' }, [
        ...simbolos.map((s, v) => {
          const b = criar('button', { type: 'button', classe: 'sudoku__opcao', 'aria-label': s.nome }, []);
          desenharSimbolo(b, v);
          if (comFiguras) b.append(criar('span', { classe: 'sudoku__nome', 'aria-hidden': 'true', texto: s.nome }));
          b.addEventListener('click', () => preencher(v));
          return b;
        }),
        (() => {
          const b = criar('button', { type: 'button', classe: 'sudoku__opcao sudoku__opcao--apagar' }, ['Apagar']);
          b.addEventListener('click', () => preencher(-1));
          return b;
        })()
      ]);
      casca.corpo.replaceChildren(criar('div', { classe: 'sudoku' }, [grade, paleta]));
      casca.status.textContent = 'Toque num quadradinho vazio para começar.';
    }

    function selecionar(i) {
      selecionada = i;
      jogo.celulas.forEach((c, j) => c.classList.toggle('sudoku__casa--selecionada', j === i));
      if (jogo.fixas[i]) casca.status.textContent = 'Este já vem pronto. Escolha um quadradinho vazio.';
    }

    function conflitos() {
      const ruins = new Set();
      for (let a = 0; a < n * n; a++) {
        if (jogo.atual[a] < 0) continue;
        for (let b = a + 1; b < n * n; b++) {
          if (jogo.atual[b] !== jogo.atual[a]) continue;
          const la = Math.floor(a / n), ca = a % n, lb = Math.floor(b / n), cb = b % n;
          const mesmaCaixa = Math.floor(la / bl) === Math.floor(lb / bl) && Math.floor(ca / bc) === Math.floor(cb / bc);
          if (la === lb || ca === cb || mesmaCaixa) { ruins.add(a); ruins.add(b); }
        }
      }
      return ruins;
    }

    function preencher(valor) {
      if (selecionada === null) {
        casca.status.textContent = 'Primeiro toque num quadradinho vazio da grade.';
        return;
      }
      if (jogo.fixas[selecionada]) return;
      jogo.atual[selecionada] = valor;
      const celula = jogo.celulas[selecionada];
      desenharSimbolo(celula, valor);
      celula.setAttribute('aria-label', rotuloCasa(selecionada));
      celula.classList.remove('sudoku__casa--revelada');
      const ruins = conflitos();
      jogo.celulas.forEach((c, i) => c.classList.toggle('sudoku__casa--conflito', ruins.has(i)));
      if (ruins.has(selecionada)) {
        casca.status.textContent = 'Opa! ' + simbolos[valor].nome + ' já aparece nessa linha, coluna ou quadrado.';
      } else if (!jogo.atual.includes(-1) && !ruins.size) {
        casca.vitoria('Parabéns! Você completou o sudoku!');
      } else {
        casca.artigo.classList.remove('jogo--vitoria');
        const faltam = jogo.atual.filter((v) => v < 0).length;
        casca.status.textContent = valor < 0 ? 'Apagado.' : 'Faltam ' + faltam + ' quadradinho' + (faltam > 1 ? 's.' : '.');
      }
      celula.focus({ preventScroll: true });
    }

    casca.acoes.append(
      botao('Mostrar solução', 'botao--secundario', () => {
        jogo.solucao.forEach((v, i) => {
          if (jogo.atual[i] !== v) jogo.celulas[i].classList.add('sudoku__casa--revelada');
          jogo.atual[i] = v;
          desenharSimbolo(jogo.celulas[i], v);
          jogo.celulas[i].setAttribute('aria-label', rotuloCasa(i));
          jogo.celulas[i].classList.remove('sudoku__casa--conflito');
        });
        casca.status.textContent = 'Esta é a solução. Que tal tentar um sudoku novo?';
      }),
      botao('Novo sudoku', 'botao--secundario', () => {
        rodada++;
        montarRodada();
      })
    );
    montarRodada();
    return casca.artigo;
  }

  /* ======================================================================
     Jogo dos 7 erros
     A segunda figura é desenhada a partir da primeira: o código analisa a
     imagem e escolhe 7 pontos onde a mudança fica bem visível.
     ====================================================================== */

  const TOTAL_ERROS = 7;
  const RAIO_MANCHA = 1.8;      // até onde a troca de cor procura a mancha (× raio)

  function rgbParaHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }

  function hslParaRgb(h, s, l) {
    if (!s) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const canal = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [canal(h + 1 / 3) * 255, canal(h) * 255, canal(h - 1 / 3) * 255];
  }

  /** Média, contraste e cor de um círculo (e do anel em volta). */
  function medirRegiao(px, W, H, cx, cy, r) {
    let n = 0, soma = 0, soma2 = 0, sat = 0, nAnel = 0, anel2 = 0, anelSoma = 0;
    const anelRGB = [0, 0, 0];
    const R = r * 1.45;
    for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(H, cy + R); y += 2) {
      for (let x = Math.max(0, Math.floor(cx - R)); x < Math.min(W, cx + R); x += 2) {
        const d = Math.hypot(x - cx, y - cy);
        const i = (y * W + x) * 4;
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (d <= r) {
          n++; soma += lum; soma2 += lum * lum;
          sat += rgbParaHsl(px[i], px[i + 1], px[i + 2])[1];
        } else if (d <= R) {
          nAnel++; anelSoma += lum; anel2 += lum * lum;
          anelRGB[0] += px[i]; anelRGB[1] += px[i + 1]; anelRGB[2] += px[i + 2];
        }
      }
    }
    const media = soma / n;
    const anelMedia = anelSoma / nAnel;
    return {
      detalhe: Math.sqrt(Math.max(0, soma2 / n - media * media)),
      saturacao: sat / n,
      luz: media,
      anelDetalhe: Math.sqrt(Math.max(0, anel2 / nAnel - anelMedia * anelMedia)),
      anelCor: anelRGB.map((v) => v / nAnel)
    };
  }

  /**
   * Troca de cor "de verdade": pinta só a mancha da mesma cor que está no
   * centro (um botão, uma flor, uma fivela...), seguindo o contorno do desenho.
   * Só vale se a mancha for uma forma fechada que cabe na região: assim a
   * troca nunca vira um "carimbo" redondo. Devolve true se trocou.
   */
  function trocarCorDaMancha(ctx, original, W, H, d, rnd) {
    const { cx, cy } = d;
    const R = d.r * RAIO_MANCHA;
    const semente = [0, 0, 0];
    let n = 0;
    for (let y = cy - 2; y <= cy + 2; y++) {
      for (let x = cx - 2; x <= cx + 2; x++) {
        const i = (y * W + x) * 4;
        semente[0] += original[i]; semente[1] += original[i + 1]; semente[2] += original[i + 2]; n++;
      }
    }
    semente.forEach((v, k) => { semente[k] = v / n; });
    if (rgbParaHsl(semente[0], semente[1], semente[2])[1] < 0.22) return false;   // cinza/branco: troca não aparece

    const x0 = Math.max(0, Math.floor(cx - R)), y0 = Math.max(0, Math.floor(cy - R));
    const w = Math.min(W, Math.ceil(cx + R)) - x0, h = Math.min(H, Math.ceil(cy + R)) - y0;
    const visto = new Uint8Array(w * h);
    const fila = [(cy - y0) * w + (cx - x0)];
    visto[fila[0]] = 1;
    const parecida = (X, Y) => {
      const i = (Y * W + X) * 4;
      return Math.abs(original[i] - semente[0]) + Math.abs(original[i + 1] - semente[1]) + Math.abs(original[i + 2] - semente[2]) < 75;
    };
    const mancha = [];
    let vazou = 0;
    while (fila.length) {
      const p = fila.pop();
      mancha.push(p);
      const x = p % w, y = (p - x) / w;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) { vazou++; return; }
        const q = ny * w + nx;
        if (visto[q]) return;
        visto[q] = 1;
        if (!parecida(x0 + nx, y0 + ny)) return;
        if (Math.hypot(x0 + nx - cx, y0 + ny - cy) > R) vazou++;      // a mancha continua fora da região
        else fila.push(q);
      });
    }
    // Mancha aberta (vaza da região) ou pequena demais para ver: não serve
    const area = Math.PI * d.r * d.r;
    if (vazou > 2 || mancha.length < area * 0.12) return false;

    const regiao = ctx.getImageData(x0, y0, w, h);
    const px = regiao.data;
    const giro = 0.33 + rnd() * 0.34;                 // 120° a 240° no círculo de cores
    // Inclui 1 pixel de contorno suavizado em volta da mancha (sem "halo" da cor antiga)
    const pintar = new Uint8Array(w * h);
    mancha.forEach((p) => {
      pintar[p] = 1;
      const x = p % w;
      [p - 1, p + 1, p - w, p + w].forEach((q) => {
        if (q >= 0 && q < w * h && Math.abs((q % w) - x) <= 1) pintar[q] = pintar[q] || 2;
      });
    });
    pintar.forEach((tipoPixel, p) => {
      if (!tipoPixel) return;
      const i = p * 4;
      const [hh, s, l] = rgbParaHsl(px[i], px[i + 1], px[i + 2]);
      if (tipoPixel === 2 && s < 0.15) return;        // contorno preto do desenho fica como está
      const novo = hslParaRgb((hh + giro) % 1, Math.min(1, s * 1.15), l);
      px[i] = novo[0]; px[i + 1] = novo[1]; px[i + 2] = novo[2];
    });
    ctx.putImageData(regiao, x0, y0);
    return true;
  }

  /** Aplica a mudança "tipo" no círculo (cx, cy, r) da imagem de destino. */
  function aplicarMudanca(ctx, original, W, H, d, rnd) {
    const { cx, cy, r, tipo } = d;
    if (tipo === 'cor') return trocarCorDaMancha(ctx, original, W, H, d, rnd);
    const x0 = Math.max(0, Math.floor(cx - r - 2)), y0 = Math.max(0, Math.floor(cy - r - 2));
    const x1 = Math.min(W, Math.ceil(cx + r + 2)), y1 = Math.min(H, Math.ceil(cy + r + 2));
    const w = x1 - x0, h = y1 - y0;
    const regiao = ctx.getImageData(x0, y0, w, h);
    const px = regiao.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dist = Math.hypot(x0 + x - cx, y0 + y - cy);
        if (dist > r) continue;
        const peso = Math.min(1, (r - dist) / (r * 0.18));   // borda suave
        const i = (y * w + x) * 4;
        let novo;
        if (tipo === 'espelho') {
          const xo = Math.round(2 * cx - (x0 + x));
          const j = ((y0 + y) * W + Math.min(W - 1, Math.max(0, xo))) * 4;
          novo = [original[j], original[j + 1], original[j + 2]];
        } else {   // 'some': cobre com a cor do fundo em volta
          novo = d.corFundo;
        }
        px[i] = px[i] * (1 - peso) + novo[0] * peso;
        px[i + 1] = px[i + 1] * (1 - peso) + novo[1] * peso;
        px[i + 2] = px[i + 2] * (1 - peso) + novo[2] * peso;
      }
    }
    ctx.putImageData(regiao, x0, y0);
    if (tipo === 'objeto') desenharObjeto(ctx, d);
    return true;
  }

  /** Objetos que aparecem "a mais" na segunda figura. */
  function desenharObjeto(ctx, d) {
    const { cx, cy } = d;
    const t = d.r * 0.85;
    ctx.save();
    ctx.lineWidth = Math.max(2, t * 0.14);
    ctx.strokeStyle = '#1B1F3B';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (d.objeto === 'estrela') {
      for (let i = 0; i < 10; i++) {
        const raio = i % 2 ? t * 0.45 : t;
        const a = -Math.PI / 2 + i * Math.PI / 5;
        ctx.lineTo(cx + raio * Math.cos(a), cy + raio * Math.sin(a));
      }
      ctx.closePath();
      ctx.fillStyle = '#F7C600';
    } else if (d.objeto === 'coração') {
      ctx.moveTo(cx, cy + t * 0.8);
      ctx.bezierCurveTo(cx - t * 1.3, cy - t * 0.1, cx - t * 0.6, cy - t * 1.1, cx, cy - t * 0.35);
      ctx.bezierCurveTo(cx + t * 0.6, cy - t * 1.1, cx + t * 1.3, cy - t * 0.1, cx, cy + t * 0.8);
      ctx.fillStyle = '#E53935';
    } else if (d.objeto === 'flor') {
      ctx.fillStyle = '#F06292';
      for (let i = 0; i < 5; i++) {
        const a = i * 2 * Math.PI / 5;
        ctx.moveTo(cx + Math.cos(a) * t * 0.5 + t * 0.4, cy + Math.sin(a) * t * 0.5);
        ctx.arc(cx + Math.cos(a) * t * 0.5, cy + Math.sin(a) * t * 0.5, t * 0.4, 0, Math.PI * 2);
      }
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, t * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = '#FFD54F';
    } else {   // bolinha
      ctx.arc(cx, cy, t * 0.7, 0, Math.PI * 2);
      ctx.fillStyle = '#1E88E5';
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx - t * 0.22, cy - t * 0.22, t * 0.18, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();
      return;
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** Caixa (x, y, largura, altura) em volta do círculo da diferença. */
  function caixaDe(d, W, H) {
    const R = d.r * RAIO_MANCHA + 2;     // a troca de cor pode passar do círculo
    const x = Math.max(0, Math.floor(d.cx - R)), y = Math.max(0, Math.floor(d.cy - R));
    return { x, y, w: Math.min(W, Math.ceil(d.cx + R)) - x, h: Math.min(H, Math.ceil(d.cy + R)) - y };
  }

  /** Quanto o círculo mudou (0 a 255), comparando duas cópias da mesma caixa. */
  function diferencaMedia(a, b, caixa, d) {
    let soma = 0, n = 0;
    for (let y = 0; y < caixa.h; y += 2) {
      for (let x = 0; x < caixa.w; x += 2) {
        if (Math.hypot(caixa.x + x - d.cx, caixa.y + y - d.cy) > d.r) continue;
        const i = (y * caixa.w + x) * 4;
        soma += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
        n++;
      }
    }
    return n ? soma / n / 3 : 0;
  }

  /** Escolhe e desenha as 7 diferenças. Devolve a lista (posição e tipo). */
  function criarDiferencas(ctxB, original, W, H, rnd) {
    const r = Math.max(14, Math.round(Math.min(W, H) * 0.05));
    const candidatos = [];
    const passo = r * 0.8;
    for (let y = r * 1.6; y < H - r * 1.6; y += passo) {
      for (let x = r * 1.6; x < W - r * 1.6; x += passo) {
        const cx = Math.round(x + (rnd() - 0.5) * passo * 0.5);
        const cy = Math.round(y + (rnd() - 0.5) * passo * 0.5);
        candidatos.push(Object.assign({ cx, cy, r }, medirRegiao(original, W, H, cx, cy, r)));
      }
    }
    rnd.embaralhar(candidatos);

    // Que mudança combina com cada lugar
    function tiposPara(m) {
      const tipos = [];
      if (m.detalhe > 25 && m.anelDetalhe < 14) tipos.push('some');           // detalhe isolado sobre fundo liso
      if (m.saturacao > 0.3) tipos.push('cor');
      if (m.detalhe > 30) tipos.push('espelho');
      if (m.detalhe < 10 && m.anelDetalhe < 14) tipos.push('objeto');         // espaço livre: cabe um objeto
      return tipos;
    }

    const OBJETOS = rnd.embaralhar(['estrela', 'coração', 'flor', 'bolinha']);
    const LIMITE_POR_TIPO = { some: 2, cor: 3, espelho: 2, objeto: 2 };
    const conta = { some: 0, cor: 0, espelho: 0, objeto: 0 };
    const escolhidas = [];

    for (const distancia of [3.2, 2.6, 2.1]) {
      for (const cand of candidatos) {
        if (escolhidas.length >= TOTAL_ERROS) break;
        if (escolhidas.some((e) => Math.hypot(e.cx - cand.cx, e.cy - cand.cy) < r * distancia)) continue;
        const tipos = rnd.embaralhar(tiposPara(cand)).filter((t) => conta[t] < LIMITE_POR_TIPO[t] + (distancia < 3 ? 1 : 0));
        for (const tipo of tipos) {
          const d = { cx: cand.cx, cy: cand.cy, r, tipo, corFundo: cand.anelCor };
          if (tipo === 'objeto') d.objeto = OBJETOS[conta.objeto % OBJETOS.length];
          const caixa = caixaDe(d, W, H);
          const antes = ctxB.getImageData(caixa.x, caixa.y, caixa.w, caixa.h);
          const mudou = aplicarMudanca(ctxB, original, W, H, d, rnd);
          const depois = ctxB.getImageData(caixa.x, caixa.y, caixa.w, caixa.h);
          // Troca de cor já garante mancha visível; as outras precisam mudar bastante o círculo
          if (mudou && (tipo === 'cor' || diferencaMedia(antes.data, depois.data, caixa, d) >= 22)) {
            conta[tipo]++;
            escolhidas.push(d);
            break;
          }
          ctxB.putImageData(antes, caixa.x, caixa.y);     // pouco visível: desfaz e tenta outra
        }
      }
    }
    return escolhidas;
  }

  function descreverLugar(d, W, H) {
    const v = d.cy < H / 3 ? 'no alto' : d.cy > (2 * H) / 3 ? 'embaixo' : 'no meio';
    const h = d.cx < W / 3 ? 'à esquerda' : d.cx > (2 * W) / 3 ? 'à direita' : 'no centro';
    const oque = {
      cor: 'uma parte mudou de cor',
      espelho: 'um detalhe está virado ao contrário',
      some: 'um detalhe sumiu',
      objeto: 'apareceu ' + ({ estrela: 'uma estrela', 'coração': 'um coração', flor: 'uma flor', bolinha: 'uma bolinha' }[d.objeto] || 'um objeto')
    }[d.tipo] || 'tem uma diferença';
    return v + ', ' + h + ': ' + oque;
  }

  function seteErros(config, id, semente, historia) {
    const quadros = Array.isArray(historia.quadros) ? historia.quadros : [];
    const numero = Number(config.quadro) || 1;
    const quadro = quadros.find((q) => Number(q.ordem) === numero) || quadros[numero - 1];
    // Duas figuras prontas (desenhadas à mão) ou uma só, com as diferenças criadas aqui
    const prontas = Boolean(config.original && config.diferente && Array.isArray(config.diferencas) && config.diferencas.length);
    const imagem = prontas ? config.original : (config.imagem || (quadro && quadro.imagem));
    if (!imagem) return null;
    const totalEsperado = prontas ? config.diferencas.length : TOTAL_ERROS;

    const casca = cascaJogo(id, config.titulo || 'Jogo dos ' + totalEsperado + ' erros',
      'As duas figuras parecem iguais, mas a de baixo (ou da direita) tem ' + totalEsperado + ' diferença' + (totalEsperado > 1 ? 's' : '') + '. ' +
      'Toque em cada diferença que encontrar, em qualquer uma das figuras.');
    casca.status.textContent = 'Preparando as figuras…';

    let rodada = 0;
    function carregar(src) {
      return new Promise((ok, falha) => {
        const img = new Image();
        img.decoding = 'async';
        img.addEventListener('load', () => ok(img), { once: true });
        img.addEventListener('error', falha, { once: true });
        img.src = src;
      });
    }
    let imgA = null;
    Promise.all([carregar(imagem), prontas ? carregar(config.diferente) : null])
      .then(([a, b]) => { imgA = a; montarRodada(b); })
      .catch(() => {
        casca.status.textContent = navigator.onLine
          ? 'A figura deste jogo ainda não está disponível.'
          : 'Sem internet: a figura deste jogo não pôde ser aberta agora.';
      });

    const descricaoCena = config.alt ? String(config.alt) : (!prontas && quadro && quadro.alt ? String(quadro.alt) : '');

    function montarRodada(imgB) {
      casca.reiniciar();
      let W, H, telaA, telaB, diferencas;
      const rotuloA = 'Figura 1' + (descricaoCena ? ': ' + descricaoCena : '');
      const rotuloB = 'Figura 2, com ' + totalEsperado + ' diferenças';
      if (prontas) {
        // Figuras prontas: as diferenças já vêm medidas no JSON (frações da figura)
        W = imgA.naturalWidth;
        H = imgA.naturalHeight;
        telaA = criar('img', { src: imgA.src, alt: rotuloA, classe: 'erros__tela', draggable: 'false' });
        telaB = criar('img', { src: imgB.src, alt: rotuloB, classe: 'erros__tela', draggable: 'false' });
        diferencas = config.diferencas
          .filter((d) => [d.x, d.y, d.r].every(Number.isFinite))
          .map((d) => ({ cx: d.x * W, cy: d.y * H, r: d.r * W, tipo: 'pronta' }));
      } else {
        W = Math.min(900, imgA.naturalWidth);
        H = Math.round(W * imgA.naturalHeight / imgA.naturalWidth);
        const tela = (rotulo) => criar('canvas', { width: String(W), height: String(H), classe: 'erros__tela', role: 'img', 'aria-label': rotulo });
        telaA = tela(rotuloA);
        telaB = tela(rotuloB);
        const ctxA = telaA.getContext('2d');
        const ctxB = telaB.getContext('2d', { willReadFrequently: true });
        ctxA.drawImage(imgA, 0, 0, W, H);
        ctxB.drawImage(imgA, 0, 0, W, H);
        try {
          const original = ctxA.getImageData(0, 0, W, H).data;
          diferencas = criarDiferencas(ctxB, original, W, H, sorteador(semente + '|erros|' + rodada));
        } catch (erro) {
          console.error('7 erros: não foi possível preparar a figura.', erro);
          casca.status.textContent = 'Não foi possível preparar este jogo neste aparelho.';
          return;
        }
      }
      const total = diferencas.length;
      let achadas = 0;

      const marcas = [criar('div', { classe: 'erros__marcas', 'aria-hidden': 'true' }), criar('div', { classe: 'erros__marcas', 'aria-hidden': 'true' })];
      const quadroFig = (telaX, marcasX, legenda) => criar('figure', { classe: 'erros__figura' }, [
        criar('div', { classe: 'erros__moldura' }, [telaX, marcasX]),
        criar('figcaption', { classe: 'erros__legenda', texto: legenda })
      ]);
      const contador = criar('p', { classe: 'erros__contador', 'aria-hidden': 'true' });
      const listaAchadas = criar('ol', { classe: 'erros__lista' });

      function posicionar(el, d, escala) {
        el.style.left = (d.cx / W) * 100 + '%';
        el.style.top = (d.cy / H) * 100 + '%';
        el.style.width = ((d.r * 2 * escala) / W) * 100 + '%';
      }

      function marcar(d, classe) {
        d.achada = true;
        marcas.forEach((m) => {
          const anel = criar('span', { classe: 'erros__anel ' + (classe || '') });
          posicionar(anel, d, 1.35);
          m.append(anel);
        });
        listaAchadas.append(criar('li', { texto: descreverLugar(d, W, H) + (classe ? ' (mostrada)' : '') }));
      }

      function atualizarContador() {
        contador.textContent = 'Diferenças encontradas: ' + achadas + ' de ' + total;
      }

      function aoTocar(evento, tela) {
        if (achadas === total) return;          // jogo terminado: mantém o "Parabéns"
        const caixa = tela.getBoundingClientRect();
        const x = ((evento.clientX - caixa.left) / caixa.width) * W;
        const y = ((evento.clientY - caixa.top) / caixa.height) * H;
        // Tolerância: 1,4× o raio de cada diferença, e no mínimo ~24px na tela (dedos grandes)
        const minimo = 24 * W / caixa.width;
        const tolerancia = (d) => Math.max(d.r * 1.4, minimo);
        const alvo = diferencas.filter((d) => !d.achada)
          .map((d) => ({ d, dist: Math.hypot(d.cx - x, d.cy - y) }))
          .filter((o) => o.dist <= tolerancia(o.d))
          .sort((a, b) => a.dist - b.dist)[0];
        if (!alvo) {
          if (diferencas.some((d) => d.achada && Math.hypot(d.cx - x, d.cy - y) <= tolerancia(d))) {
            casca.status.textContent = 'Essa você já achou! Procure as outras.';
            return;
          }
          marcas.forEach((m) => {
            const xis = criar('span', { classe: 'erros__xis', texto: '✕' });
            xis.style.left = (x / W) * 100 + '%';
            xis.style.top = (y / H) * 100 + '%';
            m.append(xis);
            window.setTimeout(() => xis.remove(), 700);
          });
          casca.status.textContent = 'Aí não tem diferença. Continue procurando!';
          return;
        }
        achadas++;
        marcar(alvo.d);
        atualizarContador();
        if (achadas === total) casca.vitoria('Parabéns! Você encontrou as ' + total + ' diferenças!');
        else casca.status.textContent = 'Achou! ' + descreverLugar(alvo.d, W, H) + '. Falta' + (total - achadas > 1 ? 'm ' : ' ') + (total - achadas) + '.';
      }

      [telaA, telaB].forEach((t) => t.addEventListener('click', (e) => aoTocar(e, t)));

      casca.corpo.replaceChildren(criar('div', { classe: 'erros' }, [
        criar('div', { classe: 'erros__figuras' + (W > H * 1.15 ? ' erros__figuras--deitadas' : '') }, [
          quadroFig(telaA, marcas[0], 'Figura 1'),
          quadroFig(telaB, marcas[1], 'Figura 2')
        ]),
        contador,
        listaAchadas
      ]));
      atualizarContador();
      casca.status.textContent = 'Encontre as ' + total + ' diferenças!';

      casca.acoes.replaceChildren(...[
        botao('Dica', 'botao--secundario', () => {
          const falta = diferencas.find((d) => !d.achada);
          if (!falta) return;
          marcas.forEach((m) => {
            const brilho = criar('span', { classe: 'erros__dica' });
            posicionar(brilho, falta, 4);
            m.append(brilho);
            window.setTimeout(() => brilho.remove(), 1800);
          });
          casca.status.textContent = 'Dica: procure ' + descreverLugar(falta, W, H).split(':')[0] + ' da figura.';
        }),
        botao('Mostrar respostas', 'botao--secundario', () => {
          diferencas.filter((d) => !d.achada).forEach((d) => marcar(d, 'erros__anel--resposta'));
          casca.status.textContent = 'Todas as diferenças estão marcadas, e a lista está logo abaixo das figuras.';
        }),
        // Figuras prontas não têm outra versão; as automáticas sorteiam novas diferenças
        prontas ? null : botao('Outras diferenças', 'botao--secundario', () => {
          rodada++;
          montarRodada();
        })
      ].filter(Boolean));
    }

    return casca.artigo;
  }

  /* ======================================================================
     Figuras da turma (memória, labirinto e quem disse)
     ====================================================================== */

  const FIGURAS_TURMA = [
    { nome: 'Chico', imagem: './img/turma/chico.webp' },
    { nome: 'Capy', imagem: './img/turma/capivara.webp' },
    { nome: 'Nhô Nenê', imagem: './img/turma/seo-nene.webp' },
    { nome: 'Capitão', imagem: './img/turma/capitao.webp' },
    { nome: 'Capy na boia', imagem: './img/turma/capivara-boia.webp' },
    { nome: 'Turminha', imagem: './img/turma/turminha-logo.webp' }
  ];

  /** Figura da turma com esse nome ("Seo Nenê" acha "Nhô Nenê"), ou null. */
  function figuraDe(nome) {
    const chave = normalizar(nome).replace(/^(SEO|SEU|NHO|DONA|SENHOR)/, '');
    if (!chave) return null;
    return FIGURAS_TURMA.find((f) => {
      const outra = normalizar(f.nome).replace(/^(SEO|SEU|NHO|DONA|SENHOR)/, '');
      return outra === chave;
    }) || null;
  }

  function carregarImagem(src) {
    return new Promise((ok, falha) => {
      const img = new Image();
      img.decoding = 'async';
      img.addEventListener('load', () => ok(img), { once: true });
      img.addEventListener('error', falha, { once: true });
      img.src = src;
    });
  }

  /* ======================================================================
     Quem disse? (as falas vêm do textos.txt da história)
     ====================================================================== */
  function quemDisse(config, id, semente) {
    const perguntas = (config.perguntas || []).filter((p) => p && p.quem && p.fala);
    const nomes = Array.from(new Set([...(config.nomes || []), ...perguntas.map((p) => p.quem)]));
    if (perguntas.length < 2 || nomes.length < 2) return null;
    const total = Math.min(Number(config.quantas) || 5, perguntas.length);

    const casca = cascaJogo(id, config.titulo || 'Quem disse?',
      'Leia a fala e toque no personagem que disse isso na história.');
    let rodada = 0, lista = [], atual = 0, acertosDePrimeira = 0, errouEsta = false;

    function montarRodada() {
      casca.reiniciar();
      const rnd = sorteador(semente + '|quem|' + rodada);
      lista = rnd.embaralhar(perguntas.slice()).slice(0, total);
      atual = 0;
      acertosDePrimeira = 0;
      mostrarPergunta(rnd);
    }

    function mostrarPergunta(rnd) {
      errouEsta = false;
      const pergunta = lista[atual];
      const outros = rnd.embaralhar(nomes.filter((n) => n !== pergunta.quem)).slice(0, 3);
      const opcoes = rnd.embaralhar([pergunta.quem, ...outros]);
      const botaoSeguir = botao(atual < lista.length - 1 ? 'Próxima fala ▶' : 'Ver resultado', '', () => {
        atual++;
        if (atual < lista.length) mostrarPergunta(rnd);
        else casca.vitoria('Fim! Você acertou ' + acertosDePrimeira + ' de ' + lista.length + ' de primeira.');
      });
      botaoSeguir.hidden = true;

      const botoes = opcoes.map((nome) => {
        const figura = figuraDe(nome);
        const b = criar('button', { type: 'button', classe: 'quem__opcao' }, [
          figura ? criar('img', { src: figura.imagem, alt: '', classe: 'quem__figura', decoding: 'async' }) : null,
          criar('span', { texto: nome })
        ]);
        b.addEventListener('click', () => {
          if (!botaoSeguir.hidden) return;
          if (nome === pergunta.quem) {
            b.classList.add('quem__opcao--certa');
            if (!errouEsta) acertosDePrimeira++;
            casca.status.textContent = 'Isso! Foi ' + nome + ' quem disse.';
            botaoSeguir.hidden = false;
            botaoSeguir.focus();
          } else {
            errouEsta = true;
            b.classList.add('quem__opcao--errada');
            b.disabled = true;
            casca.status.textContent = 'Não foi ' + nome + '. Tente de novo!';
          }
        });
        return b;
      });

      casca.corpo.replaceChildren(
        criar('p', { classe: 'quem__progresso', texto: 'Fala ' + (atual + 1) + ' de ' + lista.length }),
        criar('blockquote', { classe: 'quem__fala' }, [criar('p', { texto: '“' + pergunta.fala + '”' })]),
        criar('div', { classe: 'quem__opcoes', role: 'group', 'aria-label': 'Quem disse?' }, botoes),
        botaoSeguir
      );
      casca.status.textContent = '';
    }

    casca.acoes.append(botao('Jogar de novo', 'botao--secundario', () => { rodada++; montarRodada(); }));
    montarRodada();
    return casca.artigo;
  }

  /* ======================================================================
     Ordenar (usado por "Coloque em ordem" e "Linha do tempo")
     ====================================================================== */
  function jogoDeOrdenar(casca, itens, semente, textos) {
    // itens: [{ rotulo, conteudo(): Node, revelar?(): Node }], na ordem certa
    let rodada = 0, ordem = [];
    const lista = criar('ol', { classe: 'ordem__lista' });

    function desenhar(focarIndice, focarClasse) {
      lista.replaceChildren(...ordem.map((indiceItem, posicao) => {
        const item = itens[indiceItem];
        const subir = criar('button', { type: 'button', classe: 'ordem__mover', 'aria-label': 'Subir: ' + item.rotulo, texto: '▲' });
        const descer = criar('button', { type: 'button', classe: 'ordem__mover', 'aria-label': 'Descer: ' + item.rotulo, texto: '▼' });
        subir.disabled = posicao === 0;
        descer.disabled = posicao === ordem.length - 1;
        subir.addEventListener('click', () => mover(posicao, -1, 'subir'));
        descer.addEventListener('click', () => mover(posicao, 1, 'descer'));
        const li = criar('li', { classe: 'ordem__item' }, [
          criar('span', { classe: 'ordem__numero', 'aria-hidden': 'true', texto: String(posicao + 1) }),
          criar('div', { classe: 'ordem__conteudo' }, [item.conteudo()]),
          criar('div', { classe: 'ordem__botoes' }, [subir, descer])
        ]);
        if (focarIndice === posicao) {
          window.setTimeout(() => {
            const alvo = focarClasse === 'subir' && !subir.disabled ? subir : (!descer.disabled ? descer : subir);
            alvo.focus({ preventScroll: false });
          }, 0);
        }
        return li;
      }));
    }

    function mover(posicao, passo, qual) {
      const nova = posicao + passo;
      if (nova < 0 || nova >= ordem.length) return;
      [ordem[posicao], ordem[nova]] = [ordem[nova], ordem[posicao]];
      casca.artigo.classList.remove('jogo--vitoria');
      casca.status.textContent = itens[ordem[nova]].rotulo + ': agora na posição ' + (nova + 1) + '.';
      desenhar(nova, qual);
    }

    function conferir() {
      const certos = ordem.filter((indiceItem, posicao) => indiceItem === posicao).length;
      Array.from(lista.children).forEach((li, posicao) => {
        li.classList.toggle('ordem__item--certo', ordem[posicao] === posicao);
        li.classList.toggle('ordem__item--errado', ordem[posicao] !== posicao);
      });
      if (certos === ordem.length) {
        Array.from(lista.children).forEach((li, posicao) => {
          const extra = itens[ordem[posicao]].revelar;
          if (extra) li.querySelector('.ordem__conteudo').append(extra());
        });
        casca.vitoria(textos.vitoria);
      } else {
        casca.status.textContent = certos + ' de ' + ordem.length + ' no lugar certo (em verde). Continue tentando!';
      }
    }

    function montarRodada() {
      casca.reiniciar();
      const rnd = sorteador(semente + '|ordem|' + rodada);
      const base = itens.map((_, i) => i);
      do { ordem = rnd.embaralhar(base.slice()); } while (ordem.every((v, i) => v === i) && itens.length > 1);
      desenhar(null);
      casca.status.textContent = textos.inicio;
    }

    casca.corpo.replaceChildren(lista);
    casca.acoes.append(
      botao('Conferir', '', conferir),
      botao('Embaralhar de novo', 'botao--secundario', () => { rodada++; montarRodada(); })
    );
    montarRodada();
    return casca.artigo;
  }

  function ordemDosQuadros(config, id, semente, historia) {
    const quadros = (Array.isArray(historia.quadros) ? historia.quadros.slice() : [])
      .sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0));
    if (quadros.length < 3) return null;
    const revista = historia.formato === 'pagina';
    const nome = revista ? 'página' : 'quadro';
    const casca = cascaJogo(id, config.titulo || 'Coloque a história em ordem',
      'Os ' + nome + 's estão embaralhados. Use ▲ e ▼ para pôr cada um no lugar e toque em "Conferir".');
    const itens = quadros.map((q, i) => ({
      rotulo: (q.alt ? String(q.alt).slice(0, 60) : nome + ' ' + (i + 1)),
      conteudo: () => (q.imagem
        ? criar('img', { src: q.imagem, alt: q.alt || '', classe: 'ordem__imagem', loading: 'lazy', decoding: 'async' })
        : criar('p', { classe: 'ordem__texto', texto: q.alt || q.fala || '' }))
    }));
    return jogoDeOrdenar(casca, itens, semente, {
      inicio: 'Qual ' + nome + ' vem primeiro?',
      vitoria: 'Parabéns! A história está na ordem certa!'
    });
  }

  function linhaDoTempo(config, id, semente) {
    const fatos = (config.fatos || []).filter((f) => f && f.fato);
    if (fatos.length < 3) return null;
    const casca = cascaJogo(id, config.titulo || 'Linha do tempo',
      'Coloque os acontecimentos em ordem, do mais antigo (em cima) ao mais recente (embaixo). Use ▲ e ▼ e toque em "Conferir".');
    const itens = fatos.map((f) => ({
      rotulo: String(f.fato).slice(0, 60),
      conteudo: () => criar('p', { classe: 'ordem__texto', texto: f.fato }),
      revelar: () => criar('p', { classe: 'ordem__ano', texto: f.ano ? String(f.ano) : '' })
    }));
    return jogoDeOrdenar(casca, itens, semente, {
      inicio: 'O que aconteceu primeiro?',
      vitoria: 'Parabéns! A linha do tempo está certinha!'
    });
  }

  /* ======================================================================
     Palavra embaralhada
     ====================================================================== */
  function palavraEmbaralhada(config, id, semente) {
    const pistas = (config.pistas || [])
      .map((p) => ({ exibir: String(p.resposta || '').trim().toUpperCase(), letras: normalizar(p.resposta), dica: p.dica || '' }))
      .filter((p) => p.letras.length >= 3 && p.letras.length <= 12);
    if (pistas.length < 1) return null;
    const total = Math.min(6, pistas.length);
    const casca = cascaJogo(id, config.titulo || 'Palavra embaralhada',
      'As letras estão misturadas. Leia a dica e toque nas letras na ordem certa para formar a palavra (ou digite no teclado).');
    let rodada = 0, lista = [], atual = 0, acertos = 0;
    let estado = null;

    function montarRodada() {
      casca.reiniciar();
      const rnd = sorteador(semente + '|embaralhada|' + rodada);
      lista = rnd.embaralhar(pistas.slice()).slice(0, total);
      atual = 0;
      acertos = 0;
      mostrar(rnd);
    }

    function mostrar(rnd) {
      const p = lista[atual];
      let ordem;
      do { ordem = rnd.embaralhar(p.letras.split('').map((l, i) => ({ l, i }))); }
      while (ordem.map((o) => o.l).join('') === p.letras && new Set(p.letras).size > 1);
      estado = { p, usadas: [], resolvida: false };
      const casas = p.letras.split('').map(() => criar('span', { classe: 'embaralhada__casa' }));
      const pecas = ordem.map((o) => {
        const b = criar('button', { type: 'button', classe: 'embaralhada__letra', texto: o.l });
        b.addEventListener('click', () => usar(b));
        return b;
      });
      estado.casas = casas;
      estado.pecas = pecas;
      const seguir = botao(atual < lista.length - 1 ? 'Próxima palavra ▶' : 'Ver resultado', '', () => {
        atual++;
        if (atual < lista.length) mostrar(rnd);
        else casca.vitoria('Fim! Você formou ' + acertos + ' de ' + lista.length + ' palavras.');
      });
      seguir.hidden = true;
      estado.seguir = seguir;
      const area = criar('div', { classe: 'embaralhada', tabindex: '-1' }, [
        criar('p', { classe: 'quem__progresso', texto: 'Palavra ' + (atual + 1) + ' de ' + lista.length }),
        criar('p', { classe: 'embaralhada__dica' }, [criar('strong', { texto: 'Dica: ' }), p.dica]),
        criar('div', { classe: 'embaralhada__casas', 'aria-hidden': 'true' }, casas),
        criar('div', { classe: 'embaralhada__letras', role: 'group', 'aria-label': 'Letras embaralhadas' }, pecas),
        criar('div', { classe: 'jogo__acoes' }, [
          botao('Apagar letra', 'botao--secundario', apagar),
          botao('Dica: 1ª letra', 'botao--secundario', primeiraLetra),
          seguir
        ])
      ]);
      area.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace') { e.preventDefault(); apagar(); return; }
        const letra = normalizar(e.key);
        if (letra.length !== 1) return;
        const peca = estado.pecas.find((b) => !b.disabled && b.textContent === letra);
        if (peca) { e.preventDefault(); usar(peca); }
      });
      casca.corpo.replaceChildren(area);
      casca.status.textContent = 'Monte a palavra: ' + p.letras.length + ' letras.';
    }

    function atualizarCasas() {
      estado.casas.forEach((c, i) => { c.textContent = estado.usadas[i] ? estado.usadas[i].textContent : ''; });
    }

    function usar(peca) {
      if (estado.resolvida || peca.disabled) return;
      peca.disabled = true;
      estado.usadas.push(peca);
      atualizarCasas();
      const formada = estado.usadas.map((b) => b.textContent).join('');
      if (formada.length < estado.p.letras.length) {
        casca.status.textContent = 'Formando: ' + formada;
        return;
      }
      if (formada === estado.p.letras) {
        estado.resolvida = true;
        acertos++;
        estado.casas.forEach((c) => c.classList.add('embaralhada__casa--certa'));
        casca.status.textContent = 'Acertou! A palavra é ' + estado.p.exibir + '.';
        estado.seguir.hidden = false;
        estado.seguir.focus();
      } else {
        casca.status.textContent = 'Ainda não é "' + formada + '". As letras voltaram: tente de novo!';
        estado.usadas.forEach((b) => { b.disabled = false; });
        estado.usadas = [];
        window.setTimeout(atualizarCasas, 600);
      }
    }

    function apagar() {
      if (estado.resolvida) return;
      const peca = estado.usadas.pop();
      if (peca) { peca.disabled = false; atualizarCasas(); }
    }

    function primeiraLetra() {
      if (estado.resolvida) return;
      estado.usadas.forEach((b) => { b.disabled = false; });
      estado.usadas = [];
      const certa = estado.pecas.find((b) => b.textContent === estado.p.letras[0]);
      usar(certa);
    }

    casca.acoes.append(botao('Jogar de novo', 'botao--secundario', () => { rodada++; montarRodada(); }));
    montarRodada();
    return casca.artigo;
  }

  /* ======================================================================
     Jogo da memória
     ====================================================================== */
  function memoria(config, id, semente) {
    const figuras = (Array.isArray(config.figuras) && config.figuras.length >= 2 ? config.figuras : FIGURAS_TURMA)
      .filter((f) => f && f.imagem);
    const pares = Math.max(2, Math.min(Number(config.pares) || 6, figuras.length, 8));
    if (figuras.length < 2) return null;
    const casca = cascaJogo(id, config.titulo || 'Jogo da memória',
      'Toque em duas cartas para desvirar. Se forem iguais, ficam abertas. Encontre todos os ' + pares + ' pares!');
    let rodada = 0;

    function montarRodada() {
      casca.reiniciar();
      const rnd = sorteador(semente + '|memoria|' + rodada);
      const escolhidas = rnd.embaralhar(figuras.slice()).slice(0, pares);
      const cartas = rnd.embaralhar([...escolhidas, ...escolhidas].map((f) => ({ figura: f })));
      let abertas = [], achados = 0, jogadas = 0, travado = false;

      const botoes = cartas.map((carta, i) => {
        const b = criar('button', { type: 'button', classe: 'memoria__carta', 'aria-label': 'Carta ' + (i + 1) + ', virada para baixo' }, [
          criar('span', { classe: 'memoria__verso', 'aria-hidden': 'true', texto: '?' }),
          criar('img', { src: carta.figura.imagem, alt: '', classe: 'memoria__figura', decoding: 'async', loading: 'lazy' })
        ]);
        carta.botao = b;
        b.addEventListener('click', () => virar(carta, i));
        return b;
      });

      function mostrar(carta, i, aberta) {
        carta.botao.classList.toggle('memoria__carta--aberta', aberta);
        carta.botao.setAttribute('aria-label', 'Carta ' + (i + 1) + ', ' + (aberta ? carta.figura.nome : 'virada para baixo'));
      }

      function virar(carta, i) {
        if (travado || carta.achada || abertas.includes(carta)) return;
        mostrar(carta, i, true);
        abertas.push(carta);
        if (abertas.length < 2) { casca.status.textContent = carta.figura.nome + '. Agora ache o par!'; return; }
        jogadas++;
        const [a, b] = abertas;
        if (a.figura === b.figura) {
          a.achada = b.achada = true;
          a.botao.classList.add('memoria__carta--par');
          b.botao.classList.add('memoria__carta--par');
          abertas = [];
          achados++;
          if (achados === pares) casca.vitoria('Parabéns! Você achou todos os pares em ' + jogadas + ' jogadas!');
          else casca.status.textContent = 'Par de ' + a.figura.nome + '! Faltam ' + (pares - achados) + '.';
        } else {
          travado = true;
          casca.status.textContent = 'Não são iguais: ' + a.figura.nome + ' e ' + b.figura.nome + '.';
          window.setTimeout(() => {
            abertas.forEach((c) => mostrar(c, cartas.indexOf(c), false));
            abertas = [];
            travado = false;
          }, 1000);
        }
      }

      const colunas = 4;
      const grade = criar('div', { classe: 'memoria', role: 'group', 'aria-label': 'Cartas do jogo da memória', style: '--colunas:' + colunas }, botoes);
      navegacaoPorSetas(grade, colunas, botoes);
      casca.corpo.replaceChildren(grade);
      casca.status.textContent = 'Toque numa carta para começar.';
    }

    casca.acoes.append(botao('Novo jogo', 'botao--secundario', () => { rodada++; montarRodada(); }));
    montarRodada();
    return casca.artigo;
  }

  /* ======================================================================
     Labirinto (sorteado; a turma leva a tropa até a chegada)
     ====================================================================== */
  function labirinto(config, id, semente) {
    const n = Math.max(5, Math.min(Number(config.tamanho) || 8, 14));
    const figura = figuraDe(config.personagem || 'Chico') || FIGURAS_TURMA[0];
    const chegada = config.chegada || 'a chegada';
    const casca = cascaJogo(id, config.titulo || 'Labirinto',
      'Leve ' + figura.nome + ' até ' + chegada + ' (a bandeira 🏁). Use as setas do teclado, os botões ou deslize o dedo sobre o labirinto.');
    let rodada = 0;
    let estado = null;

    function sortear(rnd) {
      // paredes: [cima, direita, baixo, esquerda]
      const celulas = Array.from({ length: n * n }, () => [true, true, true, true]);
      const visto = new Array(n * n).fill(false);
      const pilha = [0];
      visto[0] = true;
      const passos = [[-1, 0, 0, 2], [0, 1, 1, 3], [1, 0, 2, 0], [0, -1, 3, 1]];
      while (pilha.length) {
        const atual = pilha[pilha.length - 1];
        const l = Math.floor(atual / n), c = atual % n;
        const opcoes = passos.filter(([dl, dc]) => {
          const nl = l + dl, nc = c + dc;
          return nl >= 0 && nl < n && nc >= 0 && nc < n && !visto[nl * n + nc];
        });
        if (!opcoes.length) { pilha.pop(); continue; }
        const [dl, dc, parede, oposta] = opcoes[rnd.inteiro(opcoes.length)];
        const proxima = (l + dl) * n + (c + dc);
        celulas[atual][parede] = false;
        celulas[proxima][oposta] = false;
        visto[proxima] = true;
        pilha.push(proxima);
      }
      return celulas;
    }

    function caminho() {
      const anterior = new Array(n * n).fill(-1);
      const fila = [estado.pos];
      const visto = new Set([estado.pos]);
      const passos = [[-n, 0], [1, 1], [n, 2], [-1, 3]];
      while (fila.length) {
        const atual = fila.shift();
        if (atual === n * n - 1) break;
        passos.forEach(([d, parede]) => {
          if (estado.paredes[atual][parede]) return;
          const prox = atual + d;
          if (!visto.has(prox)) { visto.add(prox); anterior[prox] = atual; fila.push(prox); }
        });
      }
      const lista = [];
      for (let i = n * n - 1; i !== -1 && i !== estado.pos; i = anterior[i]) lista.push(i);
      return lista;
    }

    function montarRodada() {
      casca.reiniciar();
      const paredes = sortear(sorteador(semente + '|labirinto|' + rodada));
      const celulas = paredes.map((p, i) => {
        const classes = ['labirinto__casa'];
        ['cima', 'direita', 'baixo', 'esquerda'].forEach((lado, k) => { if (p[k]) classes.push('labirinto__casa--' + lado); });
        const casa = criar('div', { classe: classes.join(' ') });
        if (i === n * n - 1) casa.append(criar('span', { classe: 'labirinto__chegada', 'aria-hidden': 'true', texto: '🏁' }));
        return casa;
      });
      const peao = criar('img', { src: figura.imagem, alt: '', classe: 'labirinto__peao', decoding: 'async' });
      const grade = criar('div', {
        classe: 'labirinto',
        tabindex: '0',
        role: 'application',
        'aria-label': 'Labirinto ' + n + ' por ' + n + '. Use as setas para andar.',
        style: '--colunas:' + n
      }, celulas);
      estado = { paredes, celulas, pos: 0, peao, terminou: false };
      celulas[0].append(peao);
      celulas[0].classList.add('labirinto__casa--trilha');

      grade.addEventListener('keydown', (e) => {
        const direcao = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3 }[e.key];
        if (direcao === undefined) return;
        e.preventDefault();
        andar(direcao);
      });
      let toque = null;
      grade.addEventListener('touchstart', (e) => {
        toque = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      }, { passive: true });
      // Reforço para navegadores que ignoram o touch-action do CSS: o dedo no labirinto não rola a página
      grade.addEventListener('touchmove', (e) => {
        if (toque) e.preventDefault();
      }, { passive: false });
      grade.addEventListener('touchend', (e) => {
        if (!toque) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - toque.x, dy = t.clientY - toque.y;
        toque = null;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 25) return;
        andar(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0));
      }, { passive: true });

      const seta = (texto, rotulo, direcao, classe) => {
        const b = criar('button', { type: 'button', classe: 'labirinto__seta ' + classe, 'aria-label': rotulo, texto: texto });
        b.addEventListener('click', () => andar(direcao));
        return b;
      };
      const controles = criar('div', { classe: 'labirinto__controles', role: 'group', 'aria-label': 'Andar' }, [
        seta('▲', 'Para cima', 0, 'labirinto__seta--cima'),
        seta('◀', 'Para a esquerda', 3, 'labirinto__seta--esquerda'),
        seta('▶', 'Para a direita', 1, 'labirinto__seta--direita'),
        seta('▼', 'Para baixo', 2, 'labirinto__seta--baixo')
      ]);
      casca.corpo.replaceChildren(criar('div', { classe: 'labirinto__area' }, [grade, controles]));
      casca.status.textContent = figura.nome + ' está no canto de cima, à esquerda. A chegada fica no canto de baixo, à direita.';
    }

    function andar(direcao) {
      if (estado.terminou) return;
      if (estado.paredes[estado.pos][direcao]) {
        casca.status.textContent = 'Ops, parede! Tente outro caminho.';
        return;
      }
      estado.pos += [-n, 1, n, -1][direcao];
      const casa = estado.celulas[estado.pos];
      casa.append(estado.peao);
      casa.classList.add('labirinto__casa--trilha');
      if (estado.pos === n * n - 1) {
        estado.terminou = true;
        casca.vitoria('Parabéns! ' + figura.nome + ' chegou: ' + chegada + '!');
      } else {
        const l = Math.floor(estado.pos / n) + 1, c = estado.pos % n + 1;
        casca.status.textContent = 'Linha ' + l + ', coluna ' + c + '.';
      }
    }

    casca.acoes.append(
      botao('Mostrar o caminho', 'botao--secundario', () => {
        caminho().forEach((i) => estado.celulas[i].classList.add('labirinto__casa--dica'));
        casca.status.textContent = 'O caminho até a chegada está marcado em amarelo.';
      }),
      botao('Novo labirinto', 'botao--secundario', () => { rodada++; montarRodada(); })
    );
    montarRodada();
    return casca.artigo;
  }

  /* ======================================================================
     Quebra-cabeça (toque numa peça e depois em outra para trocar)
     ====================================================================== */
  function quebraCabeca(config, id, semente) {
    if (!config.imagem) return null;
    const n = Number(config.tamanho) === 4 ? 4 : 3;
    const casca = cascaJogo(id, config.titulo || 'Quebra-cabeça',
      'As peças estão misturadas. Toque numa peça e depois em outra para trocar as duas de lugar, até montar a figura.');
    let rodada = 0, proporcao = 4 / 3;
    casca.status.textContent = 'Preparando as peças…';

    function montarRodada() {
      casca.reiniciar();
      const rnd = sorteador(semente + '|quebra|' + rodada);
      const total = n * n;
      let lugar;    // lugar[posição] = peça
      do { lugar = rnd.embaralhar(Array.from({ length: total }, (_, i) => i)); } while (lugar.every((p, i) => p === i));
      let escolhida = null;

      const pecas = lugar.map(() => criar('button', { type: 'button', classe: 'quebra__peca' }));
      function pintar() {
        pecas.forEach((b, pos) => {
          const p = lugar[pos];
          const l = Math.floor(p / n), c = p % n;
          b.style.backgroundImage = 'url("' + config.imagem + '")';
          b.style.backgroundSize = (n * 100) + '% ' + (n * 100) + '%';
          b.style.backgroundPosition = (c * 100 / (n - 1)) + '% ' + (l * 100 / (n - 1)) + '%';
          b.classList.toggle('quebra__peca--certa', p === pos);
          b.classList.toggle('quebra__peca--escolhida', escolhida === pos);
          b.setAttribute('aria-label', 'Posição ' + (pos + 1) + ': peça ' + (p + 1) + (p === pos ? ', no lugar certo' : ''));
        });
      }
      pecas.forEach((b, pos) => b.addEventListener('click', () => {
        if (lugar.every((p, i) => p === i)) return;
        if (escolhida === null) {
          escolhida = pos;
          casca.status.textContent = 'Peça escolhida. Agora toque onde ela deve ir.';
        } else if (escolhida === pos) {
          escolhida = null;
          casca.status.textContent = '';
        } else {
          [lugar[escolhida], lugar[pos]] = [lugar[pos], lugar[escolhida]];
          escolhida = null;
          const certas = lugar.filter((p, i) => p === i).length;
          if (certas === total) casca.vitoria('Parabéns! Você montou o quebra-cabeça!');
          else casca.status.textContent = certas + ' de ' + total + ' peças no lugar certo.';
        }
        pintar();
      }));
      pintar();
      const grade = criar('div', {
        classe: 'quebra',
        role: 'group',
        'aria-label': 'Quebra-cabeça ' + n + ' por ' + n + '. Use as setas para andar.',
        style: '--colunas:' + n + ';aspect-ratio:' + proporcao
      }, pecas);
      navegacaoPorSetas(grade, n, pecas);
      const modelo = criar('details', { classe: 'quebra__modelo' }, [
        criar('summary', { texto: 'Ver a figura pronta' }),
        criar('img', { src: config.imagem, alt: config.alt || 'Figura pronta do quebra-cabeça', loading: 'lazy' })
      ]);
      casca.corpo.replaceChildren(grade, modelo);
      casca.status.textContent = 'Toque numa peça para começar.';
    }

    casca.acoes.append(botao('Embaralhar de novo', 'botao--secundario', () => { rodada++; montarRodada(); }));
    carregarImagem(config.imagem)
      .then((img) => { proporcao = img.naturalWidth / img.naturalHeight; montarRodada(); })
      .catch(() => { casca.status.textContent = 'A figura deste jogo ainda não está disponível.'; });
    return casca.artigo;
  }

  /* ======================================================================
     Colorir no site (balde de tinta sobre a folha para colorir)
     ====================================================================== */
  const CORES_COLORIR = [
    { nome: 'vermelho', cor: '#E53935' }, { nome: 'laranja', cor: '#FB8C00' }, { nome: 'amarelo', cor: '#FDD835' },
    { nome: 'verde-claro', cor: '#7CB342' }, { nome: 'verde', cor: '#2E7D32' }, { nome: 'azul-claro', cor: '#4FC3F7' },
    { nome: 'azul', cor: '#1E62D0' }, { nome: 'roxo', cor: '#8E24AA' }, { nome: 'rosa', cor: '#F48FB1' },
    { nome: 'marrom', cor: '#8D6E63' }, { nome: 'pele', cor: '#FFCC99' }, { nome: 'cinza', cor: '#9E9E9E' },
    { nome: 'borracha (branco)', cor: '#FFFFFF' }
  ];

  function colorirNoSite(config, id, semente, historia) {
    const imagem = config.imagem || historia.folhaColorir;
    if (!imagem) return null;
    const casca = cascaJogo(id, config.titulo || 'Pinte aqui no site',
      'Escolha uma cor e toque dentro de um espaço do desenho para pintar. Quer pintar no papel? Baixe a folha para colorir logo acima.');
    casca.status.textContent = 'Preparando o desenho…';
    let corAtual = CORES_COLORIR[0].cor;
    let ctx = null, W = 0, H = 0, original = null;
    const historico = [];

    const tela = criar('canvas', { classe: 'pintar__tela', role: 'img', 'aria-label': 'Desenho para pintar' + (historia.titulo ? ' da história ' + historia.titulo : '') });

    function hexParaRgb(hex) {
      const v = parseInt(hex.slice(1), 16);
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    }

    function pintarEm(x, y) {
      const dados = ctx.getImageData(0, 0, W, H);
      const px = dados.data;
      const i0 = (y * W + x) * 4;
      if (original[y * W + x]) return false;                 // tocou no traço
      const alvo = [px[i0], px[i0 + 1], px[i0 + 2]];
      const nova = hexParaRgb(corAtual);
      if (alvo[0] === nova[0] && alvo[1] === nova[1] && alvo[2] === nova[2]) return false;
      historico.push(dados.data.slice());
      if (historico.length > 15) historico.shift();
      const igual = (p) => !original[p] && px[p * 4] === alvo[0] && px[p * 4 + 1] === alvo[1] && px[p * 4 + 2] === alvo[2];
      const pilha = [y * W + x];
      while (pilha.length) {
        let p = pilha.pop();
        const linha = Math.floor(p / W);
        let xa = p % W;
        while (xa > 0 && igual(p - 1)) { p--; xa--; }
        let cima = false, baixo = false;
        while (xa < W && igual(p)) {
          px[p * 4] = nova[0]; px[p * 4 + 1] = nova[1]; px[p * 4 + 2] = nova[2]; px[p * 4 + 3] = 255;
          if (linha > 0) {
            const q = p - W;
            if (igual(q)) { if (!cima) { pilha.push(q); cima = true; } } else cima = false;
          }
          if (linha < H - 1) {
            const q = p + W;
            if (igual(q)) { if (!baixo) { pilha.push(q); baixo = true; } } else baixo = false;
          }
          p++; xa++;
        }
      }
      ctx.putImageData(dados, 0, 0);
      return true;
    }

    tela.addEventListener('click', (e) => {
      if (!ctx) return;
      const caixa = tela.getBoundingClientRect();
      const x = Math.floor((e.clientX - caixa.left) * W / caixa.width);
      const y = Math.floor((e.clientY - caixa.top) * H / caixa.height);
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      casca.status.textContent = pintarEm(x, y) ? '' : 'Toque dentro de um espaço em branco (ou de outra cor).';
    });

    const botoesCor = CORES_COLORIR.map((c, i) => {
      const b = criar('button', {
        type: 'button', classe: 'pintar__cor', style: '--cor:' + c.cor,
        'aria-label': c.nome, 'aria-pressed': i === 0 ? 'true' : 'false', title: c.nome
      });
      b.addEventListener('click', () => {
        corAtual = c.cor;
        botoesCor.forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
        casca.status.textContent = 'Cor escolhida: ' + c.nome + '.';
      });
      return b;
    });

    function limpar() {
      if (!original) return;
      const dados = ctx.createImageData(W, H);
      for (let p = 0; p < W * H; p++) {
        const v = original[p] ? 30 : 255;
        dados.data[p * 4] = dados.data[p * 4 + 1] = dados.data[p * 4 + 2] = v;
        dados.data[p * 4 + 3] = 255;
      }
      ctx.putImageData(dados, 0, 0);
    }

    carregarImagem(imagem).then((img) => {
      W = Math.min(1000, img.naturalWidth);
      H = Math.round(W * img.naturalHeight / img.naturalWidth);
      tela.width = W;
      tela.height = H;
      ctx = tela.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(img, 0, 0, W, H);
      // Deixa o desenho só em preto e branco: o que é escuro vira traço (a tinta não passa)
      const px = ctx.getImageData(0, 0, W, H).data;
      original = new Uint8Array(W * H);
      for (let p = 0; p < W * H; p++) {
        const lum = 0.299 * px[p * 4] + 0.587 * px[p * 4 + 1] + 0.114 * px[p * 4 + 2];
        original[p] = lum < 150 ? 1 : 0;
      }
      limpar();
      casca.status.textContent = 'Pronto! Escolha uma cor e comece a pintar.';
    }).catch(() => { casca.status.textContent = 'O desenho ainda não está disponível.'; });

    casca.corpo.replaceChildren(
      criar('div', { classe: 'pintar__paleta', role: 'group', 'aria-label': 'Cores' }, botoesCor),
      criar('div', { classe: 'pintar__moldura' }, [tela])
    );
    casca.acoes.append(
      botao('Desfazer', 'botao--secundario', () => {
        const anterior = historico.pop();
        if (!anterior) { casca.status.textContent = 'Nada para desfazer.'; return; }
        ctx.putImageData(new ImageData(anterior, W, H), 0, 0);
      }),
      botao('Começar de novo', 'botao--secundario', () => { historico.length = 0; limpar(); casca.status.textContent = 'Desenho limpo.'; }),
      botao('Salvar meu desenho', '', () => {
        if (!ctx) return;
        tela.toBlob((blob) => {
          if (!blob) return;
          const link = criar('a', { href: URL.createObjectURL(blob), download: 'meu-desenho-sapolandia.png' });
          document.body.append(link);
          link.click();
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(link.href), 5000);
          casca.status.textContent = 'Desenho salvo no aparelho!';
        }, 'image/png');
      })
    );
    return casca.artigo;
  }

  /* ======================================================================
     Montagem da seção
     ====================================================================== */

  const JOGOS = {
    'caca-palavras': cacaPalavras,
    cruzadas: cruzadas,
    sudoku: sudoku,
    'sete-erros': seteErros,
    'quem-disse': quemDisse,
    ordem: ordemDosQuadros,
    'linha-do-tempo': linhaDoTempo,
    embaralhada: palavraEmbaralhada,
    memoria: memoria,
    labirinto: labirinto,
    'quebra-cabeca': quebraCabeca,
    colorir: colorirNoSite
  };

  function montar(conteiner, historia, prefixo) {
    const lista = Array.isArray(historia && historia.passatempos) ? historia.passatempos : [];
    const artigos = lista.map((config, i) => {
      const fabrica = config && JOGOS[config.tipo];
      if (!fabrica) return null;
      try {
        return fabrica(config, prefixo + '-jogo' + i, (historia.id || 'historia') + '|' + i, historia);
      } catch (erro) {
        console.error('Passatempo "' + config.tipo + '" não pôde ser montado:', erro);
        return null;
      }
    }).filter(Boolean);

    conteiner.hidden = !artigos.length;
    if (!artigos.length) { conteiner.replaceChildren(); return; }

    // Só o primeiro jogo aparece; os outros ficam atrás do botão "Mais jogos"
    const [primeiro, ...outros] = artigos;
    let mais = null;
    if (outros.length) {
      const caixa = criar('div', { classe: 'passatempos__mais', id: prefixo + '-mais-jogos', hidden: true }, outros);
      const rotulo = () => (caixa.hidden ? 'Mais jogos (' + outros.length + ')' : 'Esconder os outros jogos');
      const botaoMais = criar('button', {
        type: 'button',
        classe: 'botao passatempos__botao-mais',
        'aria-expanded': 'false',
        'aria-controls': caixa.id
      }, [rotulo()]);
      botaoMais.addEventListener('click', () => {
        caixa.hidden = !caixa.hidden;
        botaoMais.setAttribute('aria-expanded', String(!caixa.hidden));
        botaoMais.textContent = rotulo();
        if (!caixa.hidden) {
          const titulo = caixa.querySelector('.jogo__titulo');
          if (titulo) { titulo.setAttribute('tabindex', '-1'); titulo.focus(); }
        }
      });
      mais = [criar('div', { classe: 'passatempos__acoes' }, [botaoMais]), caixa];
    }

    conteiner.replaceChildren(
      criar('h3', { classe: 'colorir__titulo', id: prefixo + '-passatempos', texto: 'Passatempos' }),
      criar('p', { classe: 'colorir__status', texto: 'Leu a história? Agora é hora de brincar! Dá para jogar aqui mesmo, no celular ou no computador.' }),
      primeiro,
      ...(mais || [])
    );
  }

  window.Passatempos = { montar: montar };
})();
