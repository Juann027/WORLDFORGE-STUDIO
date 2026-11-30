@echo off
rem Minecraft de testes com o Bridge. Instancia: -Pwf.instance=PASTA, WF_MC_INSTANCE ou mcInstance em %USERPROFILE%\.worldforge\config.json.
setlocal
cd /d "%~dp0..\bridge"
call gradlew.bat runClient %*
