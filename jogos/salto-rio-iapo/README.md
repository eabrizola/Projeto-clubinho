# Salto no Rio Iapó

Jogo web/PWA do universo de Sapolândia / Sápolis (Castro e Campos Gerais, PR).
HTML5 + CSS3 + JavaScript puro (ES Modules) + JSON estático. Sem build.

## Rodar localmente

ES Modules e Service Worker não funcionam via `file://`. Use um servidor:

```bash
python -m http.server 8080
# ou: npx serve .
```

Abra `http://localhost:8080`.

## Publicar

- **GitHub Pages**: envie o conteúdo desta pasta para o repositório e ative Pages (branch/pasta raiz). Todos os caminhos são relativos, então funciona em subpasta (`usuario.github.io/salto-rio-iapo/`).
- **Cloudflare Pages**: sem comando de build; diretório de saída = esta pasta.

A cada deploy, altere `CACHE_VERSION` em `sw.js` para renovar o cache offline.

## Conteúdo (`data/game-data.json`)

- `characters`: nome, descrição, `physics` (multiplicadores de pulo/gravidade/velocidade/controle), `visual` (cores do desenho vetorial), `unlock` (`free`, `best` = pontos, `album` = itens, `runs` = partidas).
- `platforms`: tamanhos, cores e parâmetros (mola, amplitude do tronco).
- `items`: itens culturais e a curiosidade exibida no Álbum.
- `zones`: trechos do rio por pontuação (nome, cores, fundo).
- `tips`: frases do "Você sabia?".

## Sprites (`assets/sprites/`)

Fluxo recomendado: coloque as imagens na pasta `conteudo/` (ao lado desta pasta, fora do git)
e use `conteudo/PUBLICAR-SITE.bat`, que converte para `.webp`, grava aqui, troca a versão do
cache e envia para o GitHub. Veja `conteudo/LEIA-ME.txt`.

Opcionais: se o `.webp` não existir, o jogo usa o desenho vetorial.
Os caminhos esperados estão em `game-data.json` (`chars/`, `items/`, `platforms/`, `bg/`).
Personagens: imagem quadrada com os pés na borda inferior. Plataformas: a proporção é preservada.
Para não fazer requisições de sprites, use `"useSprites": false`.

## Estrutura

| Arquivo | Papel |
|---|---|
| `js/main.js` | inicialização, JSON, pré-carregamento de sprites, ligação dos módulos |
| `js/state.js` | máquina de estados, pontuação, recorde, álbum e desbloqueios (localStorage) |
| `js/physics.js` | loop rAF + deltaTime, física, plataformas e gerador justo |
| `js/renderer.js` | canvas: rio, araucárias, plataformas, itens, personagens |
| `js/audio.js` | efeitos sintetizados com Web Audio API |
| `js/ui.js` | telas, HUD, avisos, controles touch/teclado |
