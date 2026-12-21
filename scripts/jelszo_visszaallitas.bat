@echo off
chcp 65001 >nul
title Adatbázis — Jelszavak visszaállítása

set "SCRIPT_DIR=%~dp0"
set "EXE_PATH=%SCRIPT_DIR%WebDB.exe"

echo ============================================================
echo   Jelszavak visszaállítása (adatvesztés nélkül)
echo ============================================================
echo.
echo Ez a művelet törli a beállított jelszavakat, hogy a következő
echo indításkor újakat lehessen megadni.
echo.
echo FONTOS: Minden adat, mező, lomtár és biztonsági mentés
echo érintetlen marad!
echo.
if not exist "%EXE_PATH%" (
    echo HIBA: Nem található a WebDB.exe ebben a mappában:
    echo   %EXE_PATH%
    echo.
    pause
    exit /b 1
)

set /p "CONFIRM=Biztosan folytatja? (I = igen, bármi más = mégse): "
if /I not "%CONFIRM%"=="I" (
    echo.
    echo Megszakítva. Nem történt változtatás.
    echo.
    pause
    exit /b 0
)

echo.
"%EXE_PATH%" --reset-passcode --data-dir "%SCRIPT_DIR:~0,-1%"
echo.
pause
