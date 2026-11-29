@echo off
cd /d "%~dp0..\bridge"
call gradlew.bat runClient
