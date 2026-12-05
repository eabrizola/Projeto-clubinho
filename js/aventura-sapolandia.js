(function () {
  const botao = document.getElementById('iniciar-aventura-sapolandia');
  const conteiner = document.getElementById('jogo-sapolandia');

  if (!botao || !conteiner) {
    throw new Error('A seção da aventura de Sapolândia está incompleta.');
  }

  botao.addEventListener('click', function () {
    const jogo = document.createElement('iframe');
    jogo.className = 'aventura-sapolandia__iframe';
    jogo.src = './sapolandia-campos-gerais.html';
    jogo.title = 'Aventura de Sapolândia nos Campos Gerais';
    jogo.loading = 'lazy';
    jogo.setAttribute('allowfullscreen', '');

    conteiner.appendChild(jogo);
    conteiner.hidden = false;
    botao.hidden = true;
    jogo.focus();
  });
})();
