@echo off
rem KSS Ultimate Strategy - double-click to run on Windows (no VS Code needed).
setlocal
cd /d "%~dp0"
set "PY=py"
where py >nul 2>nul || set "PY=python"
where %PY% >nul 2>nul || (echo Python is not installed. Get Python 3.12 from python.org and tick "Add python.exe to PATH". & pause & exit /b 1)
if not exist ".venv\Scripts\python.exe" "%PY%" -m venv .venv
".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt
start "" /min cmd /c "timeout /t 4 /nobreak >nul & start http://localhost:8000"
".venv\Scripts\python.exe" server.py
pause
