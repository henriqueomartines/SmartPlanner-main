@echo off
chcp 65001 >nul
title SmartPlanner v3.1 - Agenda Inteligente Deterministica
cd /d "%~dp0"
echo ============================================================================
echo   SmartPlanner v3.1 - Agenda Inteligente de Produtividade
echo   Node.js + SQLite nativo (node:sqlite) - contas locais, 100%% no computador
echo ============================================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
    echo [ERRO] Node.js nao encontrado. Instale o Node.js 22.13 ou superior:
    echo        winget install OpenJS.NodeJS.LTS
    echo.
    pause
    exit /b 1
)
rem O modulo node:sqlite funciona sem flags a partir do Node.js 22.13
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
    echo [ERRO] Versao do Node.js muito antiga. Atualize para 22.13 ou superior:
    echo        winget upgrade OpenJS.NodeJS.LTS
    echo.
    pause
    exit /b 1
)
echo Iniciando o servidor em http://localhost:3000 ...
echo (Para encerrar, feche esta janela ou pressione Ctrl+C.)
echo.
rem Abre o navegador alguns segundos depois, quando o servidor ja estiver pronto
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3000"
node server/server.js
pause
