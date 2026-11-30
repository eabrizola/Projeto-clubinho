# Cultura Castro – PWA da Secretaria Municipal de Cultura de Castro (PR)

Aplicativo web (PWA) com **Jornalzinho**, **Eventos**, **Galeria** e o **Clubinho de Sapolândia**.
Feito só com HTML5, CSS3, JavaScript puro e JSON: não há framework, `npm` nem etapa de build.

- **Site publicado:** <https://eabrizola.github.io/Projeto-clubinho/>
- **Repositório:** <https://github.com/eabrizola/Projeto-clubinho>

No celular, abra o site e use **"Adicionar à tela inicial"** (ou **"Instalar app"**) para usar como aplicativo.

## Estrutura

```
index.html            página única do app
manifest.json         configuração de instalação (PWA)
sw.js                 Service Worker (funcionamento offline)
.nojekyll             avisa o GitHub Pages para publicar os arquivos como estão
css/style.css         estilos
js/app.js             abas, carregamento dos dados, ajuste de fonte
js/galeria.js         galeria com filtro e visualização ampliada
js/leitor-sapolandia.js  leitor de tirinhas do Clubinho
data/*.json           conteúdo editável (notícias, eventos, galeria, Sapolândia)
assets/               fotos e ilustrações (.webp) citadas nos JSON
icons/, img/          ícones do app e imagem reserva
```

Todos os caminhos são **relativos** (`./data/...`, `./assets/...`). Nunca use caminhos
começando com `/` (como `/data/noticias.json`): no GitHub Pages o site fica em um
subcaminho (`https://usuario.github.io/repositorio/`) e esses caminhos quebrariam.

## Testar no computador

O app precisa ser aberto por um servidor HTTP. Abrir o `index.html` com dois cliques
(`file://`) **não funciona**, porque o navegador bloqueia a leitura dos JSON e o Service Worker.

Com Python instalado, dentro da pasta do projeto:

```
python -m http.server 8000
```

Depois acesse **http://localhost:8000/** no navegador. Para parar o servidor, use `Ctrl + C`.

## Publicar no GitHub Pages

### 1. Preparar (só na primeira vez)

1. Instale o Git: <https://git-scm.com/download/win> (avance com as opções padrão).
2. Abra o terminal (PowerShell ou Git Bash) e informe seu nome e e-mail:

   ```
   git config --global user.name "Seu Nome"
   git config --global user.email "seu-email@exemplo.com"
   ```

3. No site do GitHub, crie um repositório **vazio** (sem README, sem .gitignore).
   Este projeto usa o repositório `Projeto-clubinho`, de endereço
   `https://github.com/eabrizola/Projeto-clubinho.git`.

### 2. Enviar os arquivos

No terminal, entre na pasta do projeto e rode **um comando por vez**.
Para outro repositório, troque o endereço do `git remote add origin`:

```
git init
git add .
git commit -m "Primeira versão do app Cultura Castro"
git branch -M main
git remote add origin https://github.com/eabrizola/Projeto-clubinho.git
git push -u origin main
```

Na primeira vez, o Git pede para entrar na conta do GitHub (uma janela do navegador se abre).

### 3. Ativar o GitHub Pages

1. No repositório, abra **Settings** (Configurações) → **Pages**.
2. Em **Build and deployment** → **Source**, escolha **Deploy from a branch**.
3. Em **Branch**, selecione **main** e a pasta **/ (root)**. Clique em **Save**.
4. Aguarde de 1 a 3 minutos e recarregue a página. O endereço aparece no topo,
   no formato `https://USUARIO.github.io/REPOSITORIO/`. Neste projeto, é
   **https://eabrizola.github.io/Projeto-clubinho/**.

O GitHub Pages já usa HTTPS, que é obrigatório para o Service Worker e para instalar o app no celular.

## Atualizar o conteúdo depois

1. Edite os arquivos em `data/` (notícias, eventos, galeria, Sapolândia) e coloque as
   imagens em `assets/`, com os mesmos nomes citados nos JSON.
2. Confira o JSON: aspas retas `"` nos campos, vírgula entre itens e **nenhuma vírgula
   depois do último item**. Um validador como <https://jsonlint.com> ajuda.
3. Envie as mudanças:

   ```
   git add .
   git commit -m "Atualiza agenda de dezembro"
   git push
   ```

Os JSON são buscados primeiro na internet (**Network-First**), então as mudanças em `data/`
aparecem para todos sem mais nada a fazer.

**Mudou HTML, CSS, JS ou ícones?** Aumente a versão no início do `sw.js`
(por exemplo, `const VERSAO = 'v6';` para `'v7'`). Esses arquivos ficam guardados no aparelho
(**Cache-First**), e é a nova versão que faz os celulares baixarem os arquivos atualizados.
