@echo off
REM Starts TalkPartner and opens it in the browser.
cd /d "%~dp0"

if not exist .venv\Scripts\python.exe (
    echo First run setup.bat
    pause
    exit /b 1
)
if not exist frontend\dist\index.html (
    pushd frontend
    call npm run build
    popd
)

REM Make sure the Ollama server is running (the tray app normally starts it).
curl -s http://127.0.0.1:11434/api/tags >nul 2>nul
if errorlevel 1 (
    if exist "%LOCALAPPDATA%\Programs\Ollama\ollama app.exe" (
        start "" "%LOCALAPPDATA%\Programs\Ollama\ollama app.exe"
    ) else (
        start "" /min ollama serve
    )
    timeout /t 4 >nul
)

start "" http://127.0.0.1:8000
.venv\Scripts\python.exe -m backend.app
pause
