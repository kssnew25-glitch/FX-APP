@echo off
rem Builds KSS-Ultimate.exe (a single Windows program, no Python needed to run it).
setlocal
cd /d "%~dp0"
set "PY=py"
where py >nul 2>nul || set "PY=python"
if not exist ".venv\Scripts\python.exe" "%PY%" -m venv .venv
".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt
".venv\Scripts\python.exe" -m PyInstaller --noconfirm --onefile --name KSS-Ultimate --add-data "web;web" --hidden-import MetaTrader5 server.py
echo.
echo Done. Your program is in the dist folder: dist\KSS-Ultimate.exe
echo Put config.json next to the .exe if you want to change settings.
pause
