@echo off
rem WorldForge editor: instala dependencias so quando package-lock.json mudou.
setlocal
cd /d "%~dp0.."
where node >nul 2>nul || (echo Node.js 20+ nao encontrado. Instale em https://nodejs.org & pause & exit /b 1)
node scripts\needs-install.mjs
if errorlevel 1 (
  call npm ci --no-audit --no-fund
  if errorlevel 1 (echo Falha na instalacao. & pause & exit /b 1)
  node scripts\needs-install.mjs --mark
)
call npm run dev
