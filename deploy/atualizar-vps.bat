@echo off
setlocal EnableExtensions EnableDelayedExpansion
title Avenue API - atualizar VPS

rem ============================================================
rem  Atualiza a API da Avenue na VPS (Windows) sem perguntar nada:
rem    1. baixa o codigo novo do GitHub (branch main)
rem    2. instala as dependencias
rem    3. compila (tsc)
rem    4. reinicia a API com o pm2 (as migracoes do banco rodam sozinhas ao subir)
rem
rem  Uso: de dois cliques neste arquivo, ou rode "atualizar-vps.bat" no terminal.
rem  Pode ficar em qualquer lugar da pasta do projeto (usa a pasta acima de deploy\).
rem  O .env e a pasta data\ NAO sao tocados (estao no .gitignore).
rem
rem  Primeira vez numa VPS nova: copie so este arquivo para a pasta onde quer a API
rem  (ex.: C:\avenue-api\atualizar-vps.bat). Ele clona o repositorio sozinho.
rem  Depois crie o .env (copie de .env.example) e rode de novo.
rem ============================================================

set "REPO_URL=https://github.com/gov-dani/avenue-api.git"
set "BRANCH=main"
set "PM2_NAME=avenue-api"
set "DEFAULT_PORT=4000"

rem --- descobre a pasta da API ---------------------------------
set "APP_DIR="
rem O vigia (auto-pull.mjs) roda uma copia deste arquivo e informa a pasta aqui
if defined AVENUE_APP_DIR set "APP_DIR=%AVENUE_APP_DIR%"
if not defined APP_DIR (
  if exist "%~dp0..\package.json" (
    for %%I in ("%~dp0..") do set "APP_DIR=%%~fI"
  ) else (
    rem Arquivo solto numa pasta vazia/nova: usa a propria pasta como destino
    set "APP_DIR=%~dp0"
  )
)
if "!APP_DIR:~-1!"=="\" set "APP_DIR=!APP_DIR:~0,-1!"

echo.
echo [Avenue] Pasta da API: !APP_DIR!
echo.

rem --- ferramentas necessarias ---------------------------------
where git >nul 2>&1
if errorlevel 1 (
  echo [Avenue] Git nao encontrado. Tentando instalar com winget...
  where winget >nul 2>&1 || (echo [ERRO] Sem git e sem winget. Instale o Git for Windows e rode de novo. & goto :falha)
  winget install --id Git.Git -e --silent --accept-package-agreements --accept-source-agreements
  set "PATH=%PATH%;C:\Program Files\Git\cmd"
  where git >nul 2>&1 || (echo [ERRO] Git instalado, mas nao achado no PATH. Feche e abra o terminal e rode de novo. & goto :falha)
)

where node >nul 2>&1
if errorlevel 1 (
  echo [Avenue] Node.js nao encontrado. Tentando instalar com winget...
  where winget >nul 2>&1 || (echo [ERRO] Sem Node e sem winget. Instale o Node 20+ e rode de novo. & goto :falha)
  winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
  set "PATH=%PATH%;C:\Program Files\nodejs"
  where node >nul 2>&1 || (echo [ERRO] Node instalado, mas nao achado no PATH. Feche e abra o terminal e rode de novo. & goto :falha)
)

if not exist "!APP_DIR!" mkdir "!APP_DIR!"
cd /d "!APP_DIR!" || goto :falha

rem --- 1. codigo -----------------------------------------------
echo [Avenue] 1/4 Baixando o codigo novo...
if not exist ".git" (
  echo [Avenue] Pasta ainda nao e um repositorio: conectando ao GitHub.
  git init -q || goto :falha
  git remote add origin "%REPO_URL%" || goto :falha
)
git remote set-url origin "%REPO_URL%" >nul 2>&1
git fetch origin "%BRANCH%" || goto :falha
rem -f sobrescreve arquivos rastreados alterados na VPS; .env e data\ (ignorados) ficam intactos
git checkout -f -B "%BRANCH%" "origin/%BRANCH%" || goto :falha
git reset --hard "origin/%BRANCH%" || goto :falha

if not exist ".env" (
  echo.
  echo [AVISO] Nao existe o arquivo .env em !APP_DIR!
  if exist ".env.example" copy /y ".env.example" ".env.EXEMPLO" >nul
  echo         Copiei o modelo para .env.EXEMPLO. Renomeie para .env, preencha e rode de novo.
  goto :falha
)

rem Variaveis novas que a API exige em producao (cria so se faltar)
node "deploy\garantir-env.mjs" ".env" || goto :falha

rem --- 2. dependencias -----------------------------------------
echo.
echo [Avenue] 2/4 Instalando dependencias...
call npm ci --no-audit --no-fund || goto :falha

rem --- 3. build ------------------------------------------------
echo.
echo [Avenue] 3/4 Compilando...
call npm run build || goto :falha
if not exist "dist\server.js" (
  echo [ERRO] Build terminou mas dist\server.js nao existe.
  goto :falha
)

rem --- 4. reiniciar --------------------------------------------
echo.
echo [Avenue] 4/4 Reiniciando a API...
where pm2 >nul 2>&1
if errorlevel 1 (
  echo [Avenue] pm2 nao encontrado. Instalando...
  call npm install -g pm2 --no-audit --no-fund || goto :falha
)

rem Toda saida do pm2 vai para arquivo: no console do Windows o pm2 as vezes cai com "write EIO" ao desenhar tabelas.
rem O resultado e decidido pela porta aberta (mais abaixo), nao pelo codigo de retorno do pm2.
set "PM2LOG=%TEMP%\avenue-pm2.log"
call pm2 describe "%PM2_NAME%" >"%PM2LOG%" 2>&1
if errorlevel 1 (
  rem Primeira vez com pm2: libera a porta se um node solto ainda estiver nela
  set "PORT=%DEFAULT_PORT%"
  for /f "usebackq tokens=1,* delims==" %%A in (`findstr /b /i "PORT=" ".env"`) do set "PORT=%%B"
  set "PORT=!PORT: =!"
  for /f "tokens=5" %%P in ('netstat -ano ^| findstr /r /c:":!PORT! .*LISTENING"') do (
    echo [Avenue] Encerrando processo antigo na porta !PORT! ^(PID %%P^) para o pm2 assumir.
    taskkill /f /pid %%P >nul 2>&1
  )
  call pm2 start dist\server.js --name "%PM2_NAME%" --time >"%PM2LOG%" 2>&1
) else (
  call pm2 restart "%PM2_NAME%" --update-env >"%PM2LOG%" 2>&1
)

rem Vigia do GitHub: confere o main a cada 30s e aplica commits novos sozinho (deploy\auto-pull.mjs).
rem Se ja existe, nao mexe (este script pode estar rodando por dentro dele).
if not defined AVENUE_NO_AUTOPULL_START (
  call pm2 describe avenue-autopull >>"%PM2LOG%" 2>&1
  if errorlevel 1 (
    call pm2 start deploy\auto-pull.mjs --name avenue-autopull >>"%PM2LOG%" 2>&1
    echo [Avenue] Vigia automatico do GitHub ligado ^(pm2: avenue-autopull^).
  )
)
call pm2 save >>"%PM2LOG%" 2>&1
timeout /t 3 /nobreak >nul

rem --- confere que subiu ---------------------------------------
echo.
echo [Avenue] Aguardando a API subir...
set "PORT=%DEFAULT_PORT%"
for /f "usebackq tokens=1,* delims==" %%A in (`findstr /b /i "PORT=" ".env"`) do set "PORT=%%B"
set "PORT=!PORT: =!"
set "OK="
for /l %%T in (1,1,20) do (
  if not defined OK (
    powershell -NoProfile -Command "try { $c = New-Object Net.Sockets.TcpClient('127.0.0.1', !PORT!); $c.Close(); exit 0 } catch { exit 1 }" >nul 2>&1
    if not errorlevel 1 (set "OK=1") else (timeout /t 2 /nobreak >nul)
  )
)
if not defined OK (
  echo [ERRO] A API nao abriu a porta !PORT! em 40s. Ultimas linhas do log:
  call pm2 logs "%PM2_NAME%" --lines 30 --nostream >>"%PM2LOG%" 2>&1
  type "%PM2LOG%"
  goto :falha
)

echo.
echo ============================================================
echo  [Avenue] PRONTO. API atualizada e rodando na porta !PORT!.
echo ============================================================
echo.
if /i not "%~1"=="/nopause" pause
exit /b 0

:falha
echo.
echo ============================================================
echo  [Avenue] FALHOU. Leia a mensagem acima. Nada foi apagado.
echo ============================================================
echo.
if /i not "%~1"=="/nopause" pause
exit /b 1
