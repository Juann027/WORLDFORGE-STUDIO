@echo off
rem Inicia editor e Minecraft de testes em janelas separadas.
start "WorldForge Bridge" "%~dp0start-bridge.bat"
call "%~dp0start-editor.bat"
