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

"%GIT%" commit -q -m "Atualiza conteudo do site (%date% %time:~0,5%)"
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
