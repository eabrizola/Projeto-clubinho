@echo off
rem ==========================================================================
rem  Cultura Castro - Atualizar o site
rem  Dois cliques neste arquivo:
rem    1) le a pasta "conteudo" e gera os dados e imagens do site;
rem    2) mostra um relatorio;
rem    3) pergunta se voce quer publicar (Git: add, commit e push).
rem ==========================================================================
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
rem Sem "pager" no Git: a lista de arquivos aparece direto (antes, apertar "s" nela criava um arquivo "s")
set GIT_PAGER=
set PAGER=
cd /d "%~dp0"

echo.
echo  ==============================================
echo    CULTURA CASTRO - atualizar conteudo do site
echo  ==============================================

rem --- Python ---------------------------------------------------------------
set "PY=python"
where python >nul 2>nul || set "PY=py"
where %PY% >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Nao encontrei o Python neste computador.
  echo  Instale em https://www.python.org/downloads/ marcando "Add python.exe to PATH".
  goto fim
)

%PY% ferramentas\gerar_conteudo.py
if errorlevel 1 (
  echo  Algo deu errado ao gerar o conteudo. Veja as mensagens acima.
  goto fim
)

rem --- Git ------------------------------------------------------------------
set "GIT=git"
where git >nul 2>nul || set "GIT=C:\Program Files\Git\cmd\git.exe"

"%GIT%" add -A
"%GIT%" diff --cached --quiet
if not errorlevel 1 (
  echo  Nada novo para publicar: o site ja esta igual a pasta "conteudo".
  goto fim
)

echo  Arquivos que mudaram:
"%GIT%" --no-pager diff --cached --stat
echo.
choice /C SN /M " Publicar estas mudancas no site agora"
if errorlevel 2 (
  "%GIT%" reset -q
  echo.
  echo  Tudo bem, nada foi publicado. Os arquivos gerados ficam prontos no computador.
  goto fim
)

rem Sem nome/e-mail configurados o Git nao registra a versao (e nada seria publicado)
"%GIT%" config user.email >nul 2>nul
if errorlevel 1 (
  "%GIT%" reset -q
  echo.
  echo  O Git deste computador nao sabe quem esta publicando.
  echo  Abra o PowerShell nesta pasta e rode, com o seu nome e e-mail:
  echo     git config user.name "Seu Nome"
  echo     git config user.email "seu-email@exemplo.com"
  echo  Depois rode este arquivo de novo. Nada foi publicado.
  goto fim
)

"%GIT%" commit -q -m "Atualiza conteudo do site (%date% %time:~0,5%)"
if errorlevel 1 (
  "%GIT%" reset -q
  echo.
  echo  Nao consegui registrar as mudancas no Git. Veja a mensagem acima.
  echo  Nada foi publicado.
  goto fim
)
rem Traz mudancas feitas direto no GitHub (ex.: configuracoes) antes de enviar
"%GIT%" pull -q --rebase
"%GIT%" push
if errorlevel 1 (
  echo.
  echo  Nao consegui enviar para o GitHub. Confira a internet e tente de novo.
  goto fim
)
echo.
echo  Publicado! Em 1 ou 2 minutos o site mostra as novidades:
echo  https://turminhadacultura.com.br/

:fim
echo.
pause
