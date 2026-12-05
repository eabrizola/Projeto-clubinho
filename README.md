# Cultura Castro – PWA da Secretaria Municipal de Cultura de Castro (PR)

Aplicativo web (PWA) com **Jornalzinho**, **Eventos**, **Galeria**, **Clubinho de Sapolândia** e a seção **Aventura**, com jogos dos Campos Gerais.
Feito só com HTML5, CSS3, JavaScript puro e JSON: não há framework, `npm` nem etapa de build.

- **Site publicado:** <https://turminhadacultura.com.br/>
  (o endereço antigo, `eabrizola.github.io/Projeto-clubinho`, redireciona para o domínio)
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
js/aventura-sapolandia.js  carregamento sob demanda dos jogos da seção Aventura
js/passatempos.js     jogos da Sapolândia (caça-palavras, cruzadas, sudoku, 7 erros)
sapolandia-campos-gerais.html  aventura interativa em Canvas
jogos/salto-rio-iapo/  jogo Salto no Rio Iapó (PWA independente)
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
   no formato `https://USUARIO.github.io/REPOSITORIO/`.

### 4. Domínio próprio (turminhadacultura.com.br)

O domínio está registrado no **Registro.br**, com estas entradas de DNS:

| Tipo | Nome | Valor |
|---|---|---|
| A | *(vazio)* | `185.199.108.153` |
| A | *(vazio)* | `185.199.109.153` |
| A | *(vazio)* | `185.199.110.153` |
| A | *(vazio)* | `185.199.111.153` |
| CNAME | `www` | `eabrizola.github.io` |

O arquivo **`CNAME`**, na raiz do projeto, diz ao GitHub Pages qual é o domínio.
**Não apague esse arquivo**: sem ele, o site volta para o endereço do github.io.
Em **Settings → Pages**, deixe marcado **Enforce HTTPS** (obrigatório para o app
funcionar offline e ser instalado no celular).

O GitHub Pages já usa HTTPS, que é obrigatório para o Service Worker e para instalar o app no celular.

## Atualizar o conteúdo (sem programar)

1. Coloque os arquivos na pasta **`conteudo/`**, cada um na sua seção:
   - `conteudo/jornalzinho/`: um `.txt` por notícia (+ foto com o mesmo nome);
   - `conteudo/eventos/`: um `.txt` por evento;
   - `conteudo/galeria/`: uma pasta por evento (`2026-12-12 Nome do evento`) com as fotos;
   - `conteudo/clubinho/`: uma pasta por revista/tirinha, com o PDF ou as imagens
     (e, se quiser, um `passatempos.txt` com os jogos daquela história e, na subpasta
     `7 erros`, a imagem original e a com as diferenças para um 7 erros desenhado à mão).

   O passo a passo, com exemplos, está em **`conteudo/COMO USAR.txt`**. Cada pasta tem um
   arquivo `_MODELO` para copiar.
2. Para só conferir, sem publicar: **dois cliques em `conteudo/GERAR PASSATEMPOS.bat`**.
   Ele gera tudo (inclusive o `passatempos.txt` das histórias novas) e mostra o relatório.
3. Para publicar: **dois cliques em `ATUALIZAR O SITE.bat`** (na raiz). Ele converte fotos e PDFs, gera os
   arquivos de `data/` e `assets/`, mostra um relatório e pergunta se pode publicar.
4. Responda **S** para publicar (ele faz o `git add`, `commit` e `push`).

Não edite `data/` nem `assets/noticias`, `assets/galeria` e `assets/clubinho` à mão: o
gerador (`ferramentas/gerar_conteudo.py`) recria esses arquivos a cada execução.
A pasta `conteudo/` não vai para o GitHub (fica no computador e no OneDrive).

Os JSON são buscados primeiro na internet (**Network-First**), então as mudanças em `data/`
aparecem para todos sem mais nada a fazer. As imagens geradas levam um `?v=` no endereço,
então uma foto trocada também é atualizada nos celulares.

**Mudou HTML, CSS, JS ou ícones?** Aumente a versão no início do `sw.js`
(por exemplo, `const VERSAO = 'v6';` para `'v7'`). Esses arquivos ficam guardados no aparelho
(**Cache-First**), e é a nova versão que faz os celulares baixarem os arquivos atualizados.
