# WebDB — Használati útmutató

A **WebDB** egy egyszerű, teljesen magyar nyelvű, saját gépen futtatható munka-adatbázis. Nincs szükség havidíjra, felhős fiókra vagy bonyolult telepítésre: egyetlen **`WebDB.exe`** fájl tartalmazza az egész programot.

---

## 1. Első indítás a központi (host) Windows gépen

1. Másolja a **`dist`** mappa tartalmát (`WebDB.exe`, `tuzfal_engedelyezes.bat`, `automatikus_inditas.bat`, `HASZNALAT.md`) egy állandó mappába — például: `C:\WebDB\`.
2. Indítsa el duplakattintással a **`WebDB.exe`** fájlt.
   - Ha a Windows SmartScreen figyelmeztetést mutat (*„A Windows megvédte a számítógépét”*), kattintson a **További információk** → **Futtatás mindenképpen** gombra (ez normális saját készítésű programnál).
3. A program automatikusan megnyitja a böngészőt a `http://localhost:8080` címen.
4. **Első indítás — Adatbázis beállítása:** adja meg az adatbázis nevét (később bármikor átírható a **Beállítások → Név módosítása** menüpontban), és hozzon létre egy közös belépési jelszót (legalább 4 karakter). Ezzel tud majd belépni a munkahelyi Wi-Fi-ről és a beszállító gépéről is.
5. Az adatbázis teljesen üresen indul: kattintson a **Mezők kezelése** (vagy **+ Első mező létrehozása**) gombra, és hozzon létre tetszőleges oszlopokat (szöveg, hosszú szöveg, szám, dátum, legördülő lista, jelölőnégyzet).

---

## 2. Elérés a munkahelyi Wi-Fi hálózaton

1. A host gépen kattintson **jobb gombbal** a **`tuzfal_engedelyezes.bat`** fájlra, és válassza a **Futtatás rendszergazdaként** lehetőséget.
   - Ez csak a **8080-as portot** nyitja meg a **magán / munkahelyi Wi-Fi** hálózaton.
   - Ellenőrizze a Windows hálózati beállításainál, hogy a munkahelyi Wi-Fi profilja **Magánhálózat** (Private) legyen.
2. A WebDB ablakában vagy a programon belül a **Beállítások → Hálózati elérés (Wi-Fi)** menüben megjelenik a helyi cím (például: `http://192.168.1.42:8080`).
3. Ezt a címet nyissa meg bármelyik másik gépen vagy telefonon, amely ugyanarra a Wi-Fi-re csatlakozik.

> **Tipp:** Ha a Windows újra szeretne IP-címet adni a host gépnek, érdemes a routerben fix (statikus) belső IP-címet beállítani a host géphez, hogy a Wi-Fi link ne változzon.

---

## 3. A host gép ébren tartása és automatikus indítás

1. **Alvó mód kikapcsolása:**
   - Windows **Beállítások → Rendszer → Energiagazdálkodás és akkumulátor** (vagy Vezérlőpult → Energiagazdálkodási lehetőségek).
   - Állítsa az alvó módot (Sleep) **Soha** értékre hálózati áramellátás mellett.
2. **Automatikus indítás Windows bejelentkezéskor:**
   - Indítsa el duplakattintással az **`automatikus_inditas.bat`** fájlt (nem igényel rendszergazdai jogot).
   - Válassza az **`1` — Automatikus indítás BEKAPCSOLÁSA** menüpontot.
   - Ezután a `WebDB.exe` minden bejelentkezéskor a háttérben, zavaró fekete ablak nélkül elindul.

---

## 4. A beszállító csatlakoztatása távolról (ingyenes örökre — Tailscale)

Mivel a beszállító külön internet-hálózaton van, a munkahelyi Wi-Fi címet közvetlenül nem látja. A **Tailscale** egy ingyenes, biztonságos, router-beállítás nélküli megoldás.

### A lehetőség (Ajánlott, legbiztonságosabb): Privát Tailscale kapcsolat
1. Mindkét gépen (a host gépen és a beszállító gépén) telepítsék a **Tailscale**-t a https://tailscale.com/download oldalról, és jelentkezzenek be.
2. Hívja meg a beszállítót a Tailscale hálózatba (vagy használjanak megosztott gépet a Tailscale admin felületén).
3. A host gépen a **Beállítások → Hálózati elérés (Wi-Fi)** ablakban megjelenik egy `http://100.x.y.z:8080` cím.
4. Ezt a címet kell megnyitnia a beszállítónak a böngészőben — a kapcsolat végponttól végpontig titkosított, az internetre semmi nincs kitolva nyilvánosan.
5. A munkahelyi Wi-Fi-n lévő gépekre **nem** kell Tailscale-t telepíteni; ők továbbra is a helyi `http://192.168.x.x:8080` címet használják.

### B lehetőség (a beszállítónak semmit sem kell telepítenie): Tailscale Funnel
1. Telepítse a **Tailscale**-t **csak a host gépen**.
2. Kapcsolja be a Funnel funkciót a host gép parancssorában (PowerShell / CMD):
   ```bat
   tailscale funnel 8080
   ```
3. A Tailscale ad egy állandó `https://<gepnev>.ts.net` címet. Ezt küldheti el a beszállítónak — ő bármilyen böngészőben megnyithatja, a **WebDB közös jelszava** pedig védi a belépést.

---

## 5. Adatfájlok és biztonsági mentések (soft-delete)

A `WebDB.exe` mellett automatikusan létrejönnek a következő fájlok:

- **`adatbazis.json`** — az aktív mezők és sorok.
- **`beallitasok.json`** — titkosított (PBKDF2) jelszó-lenyomat és az aktív munkamenetek.
- **`biztonsagi_mentes\torolt_adatok_mentes.json`** — külön biztonsági fájl minden eltávolított (lomtárba helyezett) sorról.
- **`biztonsagi_mentes\torlesi_naplo.jsonl`** — folyamatosan bővülő, végleges törlési napló a legrosszabb esetre (visszaállítás után is megőrzi a történetet).
- **`*.elozo`** — az előző állapot biztonsági másolata minden mentés előtt.

> **Javaslat:** Érdemes hetente egyszer lemásolni az egész `C:\WebDB\` mappát egy pendrive-ra vagy felhőtárhelyre is.

---

## 6. Jelszó módosítása és biztonság

- A **Beállítások → Jelszó módosítása** ablakban bármikor megváltoztatható a belépési jelszó.
- A módosítás pillanatában a szerver **minden csatlakozott számítógépet és böngészőt azonnal kijelentkeztet** — a következő művelethez mindenkinek újra be kell jelentkeznie az új jelszóval.
- Ha valaki 10 alkalommal hibás jelszót ad meg egymás után, a rendszer 5 percre korlátozza az újabb próbálkozásokat arról az IP-címről.

---

## 7. Használati tippek

- **Rendezés:** Kattintson a **`Rendezés...`** gombra (vagy közvetlenül bármelyik oszlop fejlécére) a növekvő/csökkenő rendezéshez. A magyar ékezetes betűk (á, é, í, ó, ö, ő, ú, ü, ű) a magyar ábécé szerint rendeződnek.
- **Gyors szerkesztés:** Egy sorra duplán kattintva rögtön megnyílik a szerkesztő ablak.
- **Eltávolítás:** Az **Eltávolítás** gomb mindig megerősítést kér, és csak a **Lomtár** biztonsági mentésbe helyezi át a sort — onnan bármikor visszahozható a **Visszaállítás** gombbal.
- **Világos / Sötét mód:** A fejlécben lévő gombbal bármikor válthat világos és sötét megjelenés között (a böngésző megjegyzi a választást).
