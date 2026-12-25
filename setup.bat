@echo off
REM One-time setup: Python packages, voice + speech models, React build, LLM model.
cd /d "%~dp0"

echo === 1/4 Python environment ===
if not exist .venv\Scripts\python.exe (
    python -m venv .venv || goto :error
)
.venv\Scripts\python.exe -m pip install --upgrade pip -q
.venv\Scripts\python.exe -m pip install -r requirements.txt || goto :error

echo === 2/4 Voice and speech models ===
.venv\Scripts\python.exe scripts\download_models.py || goto :error

echo === 3/4 Frontend (React) ===
pushd frontend
call npm install || goto :error
call npm run build || goto :error
popd

echo === 4/4 AI model (Ollama) ===
where ollama >nul 2>nul
if errorlevel 1 (
    if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" (
        set "PATH=%LOCALAPPDATA%\Programs\Ollama;%PATH%"
    ) else (
        echo Ollama not found. Install it from https://ollama.com/download and run setup.bat again.
        goto :error
    )
)
ollama pull qwen2.5:3b || goto :error
REM bigger model for Word Bank sentences, own words and "Speak like a pro"
ollama pull qwen2.5:7b || goto :error
REM writes the Roman Urdu version of answers in the "Ask a teacher" chat
ollama pull gemma3:4b || goto :error

echo.
echo Setup complete. Run start.bat to open TalkPartner.
pause
exit /b 0

:error
echo.
echo Setup failed - see the message above.
pause
exit /b 1
