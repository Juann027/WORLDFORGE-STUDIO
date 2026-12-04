@echo off
rem Minecraft de testes com o Bridge. Instancia: -Pwf.instance=PASTA, WF_MC_INSTANCE ou mcInstance em %USERPROFILE%\.worldforge\config.json.
setlocal
cd /d "%~dp0..\bridge"
where java >nul 2>nul || (echo Java 21 nao encontrado. & pause & exit /b 1)
call gradlew.bat runClient %*
