@echo off
setlocal
cd /d "%~dp0"
docker info >nul 2>&1
if errorlevel 1 (
 echo Please start Docker Desktop in Linux container mode.
 pause
 exit /b 1
)
if not exist .folio.env (
 powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $db=[guid]::NewGuid().ToString('N');$jwt=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N');@( ('FOLIO_DB_PASSWORD='+$db), ('JWT_SECRET_KEY='+$jwt) ) | Set-Content -Encoding Ascii -LiteralPath .folio.env"
 if errorlevel 1 goto failed
)
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop';$key=Read-Host 'DeepSeek API key (hidden, press Enter to configure in chat later)' -AsSecureString; $env:DEEPSEEK_API_KEY=[Net.NetworkCredential]::new('',$key).Password; docker compose --env-file .folio.env -f compose.folio.yml up -d --build --wait;exit $LASTEXITCODE"
if errorlevel 1 goto failed
docker compose --env-file .folio.env -f compose.folio.yml exec server python scripts/folio_init.py
if errorlevel 1 goto failed
start "" http://localhost:5173/login
exit /b 0
:failed
echo Startup failed. Check the message above. Your database volume has not been deleted.
pause
exit /b 1
