@echo off
rem AX Consulting Hub - start on Windows. Double-click this file, or run start.bat in a terminal.
rem The first run installs what is needed and takes a few minutes. A guide in Korean is in the text file next to this one.
rem Optional, before running:  set WEB_PORT=8181   set API_PORT=8101   set PYTHON=C:\path\python.exe
setlocal
cd /d "%~dp0"
if "%WEB_PORT%"=="" set WEB_PORT=8080
if "%API_PORT%"=="" set API_PORT=8000

rem Python 3.11 to 3.13 is needed (3.12 recommended). Newer versions cannot install the parts yet.
set PY=
if not "%PYTHON%"=="" set PY="%PYTHON%"
if defined PY goto havepy
py -3.12 -c "import sys" >nul 2>nul
if not errorlevel 1 set PY=py -3.12
if defined PY goto havepy
py -3.13 -c "import sys" >nul 2>nul
if not errorlevel 1 set PY=py -3.13
if defined PY goto havepy
py -3.11 -c "import sys" >nul 2>nul
if not errorlevel 1 set PY=py -3.11
if defined PY goto havepy
python -c "import sys; sys.exit(0 if (3, 11) <= sys.version_info[:2] <= (3, 13) else 1)" >nul 2>nul
if not errorlevel 1 set PY=python
if defined PY goto havepy
echo.
echo [STOP] Python 3.12 was not found.
echo Install it from https://www.python.org/downloads/release/python-3120/
echo During the install, tick "Add python.exe to PATH". Then run start.bat again.
goto stop

:havepy
where npm >nul 2>nul
if not errorlevel 1 goto havenpm
echo.
echo [STOP] Node.js was not found.
echo Install the LTS version from https://nodejs.org and run start.bat again.
goto stop

:havenpm
if exist backend\.venv\Scripts\python.exe goto haveenv
echo First run: installing the server parts...
%PY% -m venv backend\.venv
if errorlevel 1 goto failenv
backend\.venv\Scripts\python.exe -m pip install --quiet -r backend\requirements.txt
if errorlevel 1 goto failenv

:haveenv
if exist frontend\node_modules goto havenode
echo First run: installing the screen parts...
pushd frontend
call npm ci --no-audit --no-fund
if errorlevel 1 goto failnode
popd

:havenode
rem Summaries and analysis work only when Claude Code is installed and signed in here. Recording works without it.
set AI=false
where claude >nul 2>nul
if not errorlevel 1 set AI=true
set AX_LOCAL_MODE=true
if "%AX_CODEX_ENABLED%"=="" set AX_CODEX_ENABLED=%AI%
if "%DATABASE_URL%"=="" set DATABASE_URL=sqlite:///./ax-local.db
set AX_PLAIN_TITLE=1
set PYTHONUTF8=1
if "%AX_SHARE_ORIGIN%"=="" set AX_SHARE_ORIGIN=http://localhost:%WEB_PORT%
if "%API_PORT%"=="8000" goto defaultport
set AX_API_TARGET=http://127.0.0.1:%API_PORT%
if "%APP_ORIGIN%"=="" set APP_ORIGIN=http://localhost:%WEB_PORT%,http://127.0.0.1:%API_PORT%
goto run

:defaultport
if "%APP_ORIGIN%"=="" set APP_ORIGIN=http://localhost:%WEB_PORT%

:run
start "AX Hub server - keep this window open" /D "%~dp0backend" cmd /k ".venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port %API_PORT%"
echo.
echo Starting. In a moment open this address in Chrome or Edge:
echo     http://localhost:%WEB_PORT%
echo To stop: close this window and the "AX Hub server" window.
echo.
cd frontend
call npx vite --port %WEB_PORT% --strictPort --host localhost
goto stop

:failnode
popd
goto failmsg

:failenv
rmdir /s /q backend\.venv 2>nul

:failmsg
echo.
echo [STOP] The install did not finish. Check the internet connection and run start.bat again.

:stop
echo.
pause
endlocal
