@echo off
setlocal
cd /d "%~dp0"
docker compose --env-file .folio.env -f compose.folio.yml down
if errorlevel 1 pause
