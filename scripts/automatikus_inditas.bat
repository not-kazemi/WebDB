@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
title WebDB — Automatikus indítás beállítása

set "SCRIPT_DIR=%~dp0"
set "EXE_PATH=%SCRIPT_DIR%WebDB.exe"
set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "VBS_PATH=%STARTUP_DIR%\WebDB_Indito.vbs"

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
    echo.
    echo FIGYELEM: Nem található a WebDB.exe ebben a mappában:
    echo   %EXE_PATH%
    echo Tegye ezt a fájlt ugyanabba a mappába, ahol a WebDB.exe van!
    echo.
    pause
    goto menu
)

(
    echo Set WshShell = CreateObject("WScript.Shell"^)
    echo WshShell.CurrentDirectory = "%SCRIPT_DIR:~0,-1%"
    echo WshShell.Run Chr(34^) ^& "%EXE_PATH%" ^& Chr(34^) ^& " --no-browser", 0, False
) > "%VBS_PATH%"

echo.
echo KÉSZ! A WebDB automatikusan elindul minden Windows bejelentkezéskor
echo (látható fekete ablak nélkül, a háttérben).
echo.
pause
goto menu

:disable
if exist "%VBS_PATH%" (
    del /f /q "%VBS_PATH%" >nul 2>&1
    echo.
    echo KÉSZ! Az automatikus indítás ki lett kapcsolva.
) else (
    echo.
    echo Az automatikus indítás eddig sem volt bekapcsolva.
)
echo.
pause
goto menu
