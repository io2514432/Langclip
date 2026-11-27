@echo off
set "PY=%~dp0.venv\Scripts\python.exe"
if "%~1"=="" exit /b 0
%PY% %*
