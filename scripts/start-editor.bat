@echo off
rem WorldForge editor: instala dependencias so quando package-lock.json mudou.
setlocal
cd /d "%~dp0.."
where node >nul 2>nul || (echo Node.js 20+ nao encontrado. Instale em https://nodejs.org & pause & exit /b 1)
node scripts\needs-install.mjs || call npm install --no-audit --no-fund || (echo Falha no npm install. & pause & exit /b 1)
call npm run dev
