@echo off
rem Cria atalhos "WorldForge Studio" (editor + Minecraft de testes) na Area de Trabalho e no Menu Iniciar.
rem Nao instala nada fora desta pasta; dependencias sao instaladas na primeira execucao por start-editor.bat.
setlocal
set "ROOT=%~dp0.."
for %%D in ("%USERPROFILE%\Desktop" "%APPDATA%\Microsoft\Windows\Start Menu\Programs") do (
  powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('%%~D\WorldForge Studio.lnk'); $s.TargetPath='%ROOT%\scripts\start-all.bat'; $s.WorkingDirectory='%ROOT%'; $s.Save()"
)
echo Atalhos criados. Abra "WorldForge Studio" na Area de Trabalho.
pause
