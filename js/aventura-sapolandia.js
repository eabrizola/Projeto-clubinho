(function () {
  const botoes = document.querySelectorAll('[data-jogo-src]');

  if (!botoes.length) {
    throw new Error('A seção Aventura não tem jogos configurados.');
  }

  botoes.forEach(function (botao) {
    const conteinerId = botao.getAttribute('aria-controls');
    const conteiner = conteinerId && document.getElementById(conteinerId);
    const origem = botao.dataset.jogoSrc;
    const titulo = botao.dataset.jogoTitulo;

    if (!conteiner || !origem || !titulo) {
      throw new Error('A configuração de um jogo da seção Aventura está incompleta.');
    }

    const link = botao.parentElement.querySelector('a');
    link.textContent = 'Abrir em nova aba';
    // O jogo do rio usa módulos ES e fetch, bloqueados em file://.
    if (location.protocol === 'file:' && conteinerId === 'jogo-salto-iapo') {
      link.href = new URL(origem, 'https://eabrizola.github.io/Projeto-clubinho/').href;
      link.textContent = 'Jogar online em nova aba';
      link.classList.remove('botao--secundario');
      botao.hidden = true;
      return;
    }

    const iniciar = botao.textContent;
    botao.setAttribute('aria-expanded', 'false');
    function fechar() {
      conteiner.replaceChildren();
      conteiner.hidden = true;
      botao.textContent = iniciar;
      botao.setAttribute('aria-expanded', 'false');
    }
    const painel = botao.closest('[role="tabpanel"]');
    new MutationObserver(() => {
      if (painel.hidden && !conteiner.hidden) fechar();
    }).observe(painel, { attributes: true, attributeFilter: ['hidden'] });

    botao.addEventListener('click', function () {
      if (!conteiner.hidden) return fechar();
      botoes.forEach(outro => {
        if (outro !== botao && outro.getAttribute('aria-expanded') === 'true') outro.click();
      });
      const jogo = document.createElement('iframe');
      jogo.className = 'aventura-sapolandia__iframe';
      jogo.src = origem;
      jogo.title = titulo;
      jogo.loading = 'lazy';
      jogo.setAttribute('allowfullscreen', '');

      conteiner.appendChild(jogo);
      conteiner.hidden = false;
      botao.textContent = 'Fechar jogo';
      botao.setAttribute('aria-expanded', 'true');
      jogo.focus();
    });
  });
})();
