@echo off
rem ===== Lanzador de ORACULO =====
rem Usa un Electron ya instalado en el sistema (sin necesidad de npm install).
setlocal
set "APP=%~dp0"
set "E_LOCAL=%~dp0node_modules\electron\dist\electron.exe"
set "E_OLIFE=C:\Users\darth\organic-life-3d\node_modules\electron\dist\electron.exe"
set "E_EDU=C:\Users\darth\EduTrack-Desktop\node_modules\electron\dist\electron.exe"

if exist "%E_LOCAL%" ( start "" "%E_LOCAL%" "%APP%" & goto :eof )
if exist "%E_OLIFE%" ( start "" "%E_OLIFE%" "%APP%" & goto :eof )
if exist "%E_EDU%"   ( start "" "%E_EDU%"   "%APP%" & goto :eof )

echo No se encontro Electron instalado.
echo Corre primero:  npm install
pause
