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

    botao.addEventListener('click', function () {
      const jogo = document.createElement('iframe');
      jogo.className = 'aventura-sapolandia__iframe';
      jogo.src = origem;
      jogo.title = titulo;
      jogo.loading = 'lazy';
      jogo.setAttribute('allowfullscreen', '');

      conteiner.appendChild(jogo);
      conteiner.hidden = false;
      botao.hidden = true;
      jogo.focus();
    });
  });
})();
