# WebDB — Közös munka-adatbázis

Modern, **100% magyar nyelvű**, külső függőségektől mentes, saját gépen futtatható adatbázis webalkalmazás. Egyetlen **`WebDB.exe`** fájlba van csomagolva a teljes webes felület és a szerver, így munkahelyi Wi-Fi-n azonnal elérhető, a távoli beszállító gépével pedig ingyenesen (pl. **Tailscale** segítségével) köthető össze.

## Főbb funkciók

- **Egyetlen önálló Windows `.exe`** (`dist/WebDB.exe`) — nincs szükség Python, Node.js vagy adatbázis-szerver telepítésére.
- **Teljesen testreszabható mezők** (`Mezők kezelése`): szöveg, hosszú szöveg, szám, dátum, legördülő lista, jelölőnégyzet — átnevezhetők, átsorolhatók és módosíthatók adatvesztés nélkül.
- **Hozzáadás, szerkesztés, puha eltávolítás (soft-delete)**:
  - Az eltávolítás megerősítést kér, és a sort külön biztonsági fájlba (`biztonsagi_mentes/torolt_adatok_mentes.json`) valamint egy megmásíthatatlan naplófájlba (`biztonsagi_mentes/torlesi_naplo.jsonl`) menti.
  - A **Lomtár** nézetből bármelyik eltávolított sor egyetlen kattintással visszaállítható.
- **„Rendezés...” gomb és kattintható oszlopfejlécek**: növekvő/csökkenő rendezés bármelyik mező, létrehozás vagy módosítás ideje szerint, pontos **magyar ékezetes ábécé-sorrenddel**.
- **Valós idejű szinkron (SSE)**: ha az egyik gépen hozzáadnak, módosítanak vagy törölnek egy sort (vagy módosítják a nevet), a többi nyitott böngészőben automatikusan frissül.
- **Első indításos név- és jelszóbeállítás + biztonságos jelszócsere**: az adatbázis neve első indításkor adható meg és később bármikor módosítható (**Beállítások → Név módosítása**); a jelszó módosításakor minden csatlakozott eszköz azonnal kijelentkezik és újra be kell jelentkeznie.
- **Világos / Sötét mód** váltó.

## Gyors indítás

A részletes, nem-műszaki felhasználóknak szóló magyar útmutatót lásd a [HASZNALAT.md](HASZNALAT.md) fájlban.

A `dist/` mappa tartalma:
- `WebDB.exe` — a kész Windows alkalmazás
- `tuzfal_engedelyezes.bat` — egyszeri Windows tűzfal beállítás (8080-as port, munkahelyi Wi-Fi)
- `automatikus_inditas.bat` — háttérben történő automatikus indítás Windows bejelentkezéskor
- `HASZNALAT.md` — lépésről lépésre útmutató

## Parancssori kapcsolók

```text
WebDB.exe [--port 8080] [--host 0.0.0.0] [--data-dir <mappa>] [--no-browser]
```

## Fordítás forráskódból és tesztek

A projekt kizárólag a **Go 1.24** szabványos könyvtárát és tiszta HTML/CSS/ES6 JavaScript-et használ (nincs külső csomagfüggőség).

```bash
# Tesztek futtatása
go vet ./...
go test -v -race ./...

# Windows WebDB.exe újrafordítása a dist/ mappába
bash scripts/build_windows.sh
```
