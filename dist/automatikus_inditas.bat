@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
title WebDB — Automatikus indítás beállítása

set "SCRIPT_DIR=%~dp0"
set "EXE_PATH=%SCRIPT_DIR%WebDB.exe"
set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "VBS_PATH=%STARTUP_DIR%\WebDB_Indito.vbs"
set "LOG_DIR=%SCRIPT_DIR%logs"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%" >nul 2>&1
for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH-mm-ss" 2^>nul') do set "TS=%%I"
if "%TS%"=="" set "TS=log"
set "LOGFILE=%LOG_DIR%\bat_autostart_%TS%.log"

echo [%DATE% %TIME%] Automatikus inditas script elindult>> "%LOGFILE%"

:menu
cls
echo ============================================================
echo   WebDB — Automatikus indítás a Windows-szal
echo ============================================================
echo.
if exist "%VBS_PATH%" (
    echo   Jelenlegi állapot: BEKAPCSOLVA
) else (
    echo   Jelenlegi állapot: KIKAPCSOLVA
)
echo.
echo   Program helye: %EXE_PATH%
echo.
echo   [1] Automatikus indítás BEKAPCSOLÁSA (háttérben indul)
echo   [2] Automatikus indítás KIKAPCSOLÁSA
echo   [3] Kilépés
echo.
set /p "CHOICE=Válasszon egy számot (1-3): "

if "%CHOICE%"=="1" goto enable
if "%CHOICE%"=="2" goto disable
if "%CHOICE%"=="3" exit /b 0
goto menu

:enable
if not exist "%EXE_PATH%" (
    echo [%DATE% %TIME%] HIBA: WebDB.exe nem talalhato: %EXE_PATH%>> "%LOGFILE%"
    set "ERRMSG=Nem talalhato a WebDB.exe ebben a mappaban: %EXE_PATH%"
    goto fail
)

(
    echo Set WshShell = CreateObject("WScript.Shell"^)
    echo WshShell.CurrentDirectory = "%SCRIPT_DIR:~0,-1%"
    echo WshShell.Run Chr(34^) ^& "%EXE_PATH%" ^& Chr(34^) ^& " --no-browser", 0, False
) > "%VBS_PATH%" 2>> "%LOGFILE%"

if errorlevel 1 (
    echo [%DATE% %TIME%] HIBA: Nem sikerult letrehozni a VBS fajlt: %VBS_PATH%>> "%LOGFILE%"
    set "ERRMSG=Nem sikerult letrehozni az automatikus indito fajlt (%VBS_PATH%)."
    goto fail
)

echo [%DATE% %TIME%] SIKER: Automatikus inditas bekapcsolva (%VBS_PATH%)>> "%LOGFILE%"
echo.
echo KÉSZ! A WebDB automatikusan elindul minden Windows bejelentkezéskor
echo (látható fekete ablak nélkül, a háttérben).
echo Napló: %LOGFILE%
echo.
pause
goto menu

:disable
if exist "%VBS_PATH%" (
    del /f /q "%VBS_PATH%" >> "%LOGFILE%" 2>&1
    if errorlevel 1 (
        echo [%DATE% %TIME%] HIBA: Nem sikerult torolni: %VBS_PATH%>> "%LOGFILE%"
        set "ERRMSG=Nem sikerult eltavolitani az automatikus indito fajlt (%VBS_PATH%)."
        goto fail
    )
    echo [%DATE% %TIME%] SIKER: Automatikus inditas kikapcsolva>> "%LOGFILE%"
    echo.
    echo KÉSZ! Az automatikus indítás ki lett kapcsolva.
) else (
    echo.
    echo Az automatikus indítás eddig sem volt bekapcsolva.
)
echo.
pause
goto menu

:fail
echo.
echo ============================================================
echo   HIBA: %ERRMSG%
echo   Részletes napló mentve ide:
echo     %LOGFILE%
echo ============================================================
echo.
set /p "COPYCHOICE=[M] Teljes naplo masolasa vagolapra | [Enter] Kilepes: "
if /I "%COPYCHOICE%"=="M" (
    type "%LOGFILE%" | clip
    echo A teljes naplo a vagolapra kerult.
    pause
)
exit /b 1
