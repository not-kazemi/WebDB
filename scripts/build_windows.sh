#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

mkdir -p dist

echo "Windows ikon és erőforrás generálása..."
python3 scripts/gen_win_icon.py

echo "WebDB.exe fordítása Windows (amd64) rendszerre..."
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w -X webdb/internal/version.Version=v1.2.1" -o dist/WebDB.exe .

cp scripts/tuzfal_engedelyezes.bat dist/tuzfal_engedelyezes.bat
cp scripts/automatikus_inditas.bat dist/automatikus_inditas.bat
cp scripts/jelszo_visszaallitas.bat dist/jelszo_visszaallitas.bat
cp HASZNALAT.md dist/HASZNALAT.md

# Ensure Windows CRLF line endings for .bat scripts inside dist/ and scripts/.
for bat in dist/*.bat scripts/*.bat; do
  if [ -f "$bat" ]; then
    sed -i 's/\r$//; s/$/\r/' "$bat"
  fi
done

echo "Kész! A fájlok elkészültek a dist/ mappában:"
ls -lh dist/
