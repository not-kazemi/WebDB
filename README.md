# WebDB — Közös adatbázis

Modern, **100% magyar nyelvű**, külső függőségektől mentes, saját gépen futtatható adatbázis webalkalmazás. Egyetlen **`WebDB.exe`** fájlba van csomagolva a teljes webes felület, a Windows ikon és a szerver, így helyi Wi-Fi-n azonnal elérhető, a másik fél távoli gépével pedig ingyenesen (pl. **Tailscale** segítségével) köthető össze.

## Főbb funkciók

- **Egyetlen önálló Windows `.exe` saját ikonnal** (`dist/WebDB.exe`) — nincs szükség Python, Node.js vagy adatbázis-szerver telepítésére.
- **Első indításos név- és jelszóbeállítás két félnek**:
  - Az adatbázis neve első indításkor adható meg és később bármikor módosítható (**Beállítások → Név módosítása**).
  - Beállítható külön jelszó az **1. fél** és a **2. fél** számára (**Beállítások → Jelszavak és felek**), így minden sornál látható, ki hozta létre, módosította vagy távolította el.
  - Jelszócsere esetén minden csatlakozott eszköz azonnal kijelentkezik és újra be kell jelentkeznie.
- **Teljesen testreszabható mezők** (`Mezők kezelése`): szöveg, hosszú szöveg, szám, dátum, legördülő lista, jelölőnégyzet — átnevezhetők, átsorolhatók és módosíthatók adatvesztés nélkül.
- **Hozzáadás, szerkesztés, ütközésvédelem és puha eltávolítás (soft-delete)**:
  - Egyidejű szerkesztésnél a program `409 Conflict` figyelmeztetést ad a néma felülírás helyett.
  - Az eltávolítás megerősítést kér, és a sort külön biztonsági fájlba (`biztonsagi_mentes/torolt_adatok_mentes.json`) valamint megmásíthatatlan naplófájlba (`biztonsagi_mentes/torlesi_naplo.jsonl`) menti.
  - A **Lomtár** nézetből bármelyik eltávolított sor egyetlen kattintással visszaállítható.
- **Két nézet egy közös adatbázisra — `Táblázat` és `Folyamat` (Kanban)**:
  - A klasszikus táblázat mellett bármelyik legördülő lista mező értékei áthúzható oszlopokként jelennek meg (pl. *Beérkezett → Folyamatban → Kész → Elküldve*).
  - Közvetlen **`+ Új kártya`** hozzáadás oszloponként, oszlop-átnevezés (kártyák automatikus átmigrálásával), átrendezés, összecsukás, valamint `←`/`→` gyorsmozgató gombok.
- **Automatikus napi mentések és teljes JSON mentés**: `biztonsagi_mentes/napi_mentesek/` mappában az utolsó 30 nap pillanatképei, plusz **Beállítások → Teljes mentés (.json)** (jelszavak nélkül).
- **Sor másolása és Visszavonás**: egykattintásos másolás szerkesztéskor, valamint **Visszavonás** gomb az eltávolítási értesítésben.
- **Ékezet-érzéketlen keresés, „Rendezés...” gomb, gyorsbillentyűk (`/` keresés, `N` új sor) és kattintható oszlopfejlécek**: pontos magyar ábécé-sorrenddel.
- **Excel-kompatibilis CSV export** (**Beállítások → Exportálás (Excel / CSV)**): UTF-8 BOM, `;` elválasztó, képlet-védelem.
- **Valós idejű szinkron (SSE)**, **Világos / Sötét mód** váltó, és biztonságos elfelejtett-jelszó visszaállítás (`--reset-passcode`).

## Gyors indítás

A részletes, nem-műszaki felhasználóknak szóló magyar útmutatót lásd a [HASZNALAT.md](HASZNALAT.md) fájlban.

A `dist/` mappa tartalma:
- `WebDB.exe` — a kész Windows alkalmazás
- `tuzfal_engedelyezes.bat` — egyszeri Windows tűzfal beállítás (8080-as port, helyi Wi-Fi)
- `automatikus_inditas.bat` — háttérben történő automatikus indítás Windows bejelentkezéskor
- `jelszo_visszaallitas.bat` — elfelejtett jelszavak biztonságos visszaállítása adatvesztés nélkül
- `HASZNALAT.md` — lépésről lépésre útmutató

## Parancssori kapcsolók

```text
WebDB.exe [--port 8080] [--host 0.0.0.0] [--data-dir <mappa>] [--no-browser] [--reset-passcode]
```

## Fordítás forráskódból és tesztek

A projekt kizárólag a **Go 1.24** szabványos könyvtárát és tiszta HTML/CSS/ES6 JavaScript-et használ (nincs külső csomagfüggőség). A Windows ikon generálásához a `scripts/gen_win_icon.py` Python 3-at és Pillow-t használ.

```bash
# Tesztek futtatása
go vet ./...
go test -v -race ./...

# Windows WebDB.exe újrafordítása a dist/ mappába (ikon + segédszkriptek)
bash scripts/build_windows.sh
```







## Közreműködők
Az alkalmazás fejlesztése a **Google Gemini** és a **Claude** közreműködésével készült.
