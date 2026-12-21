# Használati útmutató

Ez az alkalmazás egy egyszerű, **teljesen magyar nyelvű**, saját gépen futtatható közös adatbázis. Nincs szükség havidíjra, felhős fiókra vagy bonyolult telepítésre: egyetlen **`WebDB.exe`** fájl tartalmazza az egész programot.

---

## 1. Első indítás a központi (host) Windows gépen

1. Másolja a **`dist`** mappa tartalmát (`WebDB.exe`, `tuzfal_engedelyezes.bat`, `automatikus_inditas.bat`, `jelszo_visszaallitas.bat`, `HASZNALAT.md`) egy állandó mappába — például: `C:\WebDB\`.
2. Indítsa el duplakattintással a **`WebDB.exe`** fájlt.
   - Ha a Windows SmartScreen figyelmeztetést mutat (*„A Windows megvédte a számítógépét”*), kattintson a **További információk** → **Futtatás mindenképpen** gombra (ez normális saját készítésű programnál).
3. A program automatikusan megnyitja a böngészőt a `http://localhost:8080` címen.
4. **Első indítás — Adatbázis beállítása:**
   - Adja meg az adatbázis nevét (később bármikor átírható a **Beállítások → Név módosítása** menüpontban).
   - Állítson be jelszót az **1. fél** részére, és igény szerint külön jelszót a **2. fél** részére (alapértelmezetten bekapcsolva). Ha két külön jelszó van megadva, a rendszer minden sornál automatikusan rögzíti, melyik fél hozta létre, módosította vagy távolította el.
   - A felek nevei és jelszavai később bármikor módosíthatók a **Beállítások → Jelszavak és felek** ablakban.
5. Az adatbázis teljesen üresen indul: kattintson a **Mezők kezelése** (vagy **+ Első mező létrehozása**) gombra, és hozzon létre tetszőleges oszlopokat (szöveg, hosszú szöveg, szám, dátum, legördülő lista, jelölőnégyzet).

---

## 2. Elérés a helyi Wi-Fi hálózaton

1. A host gépen kattintson **jobb gombbal** a **`tuzfal_engedelyezes.bat`** fájlra, és válassza a **Futtatás rendszergazdaként** lehetőséget.
   - Ez csak a **8080-as portot** nyitja meg a **magán / helyi Wi-Fi** hálózaton.
   - Ellenőrizze a Windows hálózati beállításainál, hogy a helyi Wi-Fi profilja **Magánhálózat** (Private) legyen.
2. A program ablakában vagy belül a **Beállítások → Hálózati elérés (Wi-Fi)** menüben megjelenik a helyi cím (például: `http://192.168.1.42:8080`).
3. Ezt a címet nyissa meg bármelyik másik gépen vagy telefonon, amely ugyanarra a Wi-Fi-re csatlakozik.

> **Tipp:** Érdemes a routerben fix (statikus) belső IP-címet beállítani a host géphez, hogy a helyi link ne változzon.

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

## 4. A másik fél csatlakoztatása távolról (ingyenes örökre — Tailscale)

Ha a két fél külön internet-hálózaton van, a helyi Wi-Fi címet kívülről közvetlenül nem látja a másik gép. A **Tailscale** egy ingyenes, biztonságos, router-beállítás nélküli megoldás.

### A lehetőség (Ajánlott, legbiztonságosabb): Privát Tailscale kapcsolat
1. Mindkét gépen telepítsék a **Tailscale**-t a https://tailscale.com/download oldalról, és jelentkezzenek be.
2. Osszák meg a host gépet a másik féllel a Tailscale admin felületén (vagy használjanak közös hálózatot).
3. A host gépen a **Beállítások → Hálózati elérés (Wi-Fi)** ablakban megjelenik egy `http://100.x.y.z:8080` cím.
4. Ezt a címet kell megnyitnia a távoli gép böngészőjében — a kapcsolat végponttól végpontig titkosított, semmi nincs nyilvánosan kitolva az internetre.
5. A helyi Wi-Fi-n lévő gépekre **nem** kell Tailscale-t telepíteni; ők továbbra is a helyi `http://192.168.x.x:8080` címet használják.

### B lehetőség (a másik félnek semmit sem kell telepítenie): Tailscale Funnel
1. Telepítse a **Tailscale**-t **csak a host gépen**.
2. Kapcsolja be a Funnel funkciót a host gép parancssorában (PowerShell / CMD):
   ```bat
   tailscale funnel 8080
   ```
3. A Tailscale ad egy állandó `https://<gepnev>.ts.net` címet. Ezt küldheti el a másik félnek — ő bármilyen böngészőben megnyithatja, a jelszavas belépés pedig védi az adatbázist.

---

## 5. Adatfájlok és biztonsági mentések

A `WebDB.exe` mellett automatikusan létrejönnek a következő fájlok:

- **`adatbazis.json`** — az aktív mezők és sorok (beleértve a létrehozó / utoljára módosító fél nevét és időbélyegét).
- **`beallitasok.json`** — az adatbázis neve, a két fél nevei, titkosított (PBKDF2) jelszó-lenyomatok és az aktív munkamenetek.
- **`biztonsagi_mentes\torolt_adatok_mentes.json`** — külön biztonsági fájl minden eltávolított (lomtárba helyezett) sorról.
- **`biztonsagi_mentes\torlesi_naplo.jsonl`** — folyamatosan bővülő, végleges törlési napló a legrosszabb esetre (visszaállítás után is megőrzi a történetet).
- **`biztonsagi_mentes\napi_mentesek\adatbazis_ÉÉÉÉ-HH-NN.json`** — automatikus napi biztonsági pillanatképek (az utolsó **30 nap** mentései maradnak meg automatikusan).
- **`*.elozo`** — az előző állapot biztonsági másolata minden mentés előtt.

> **Javaslat:** Érdemes hetente egyszer lemásolni az egész `C:\WebDB\` mappát egy pendrive-ra vagy külső tárhelyre is.

---

## 6. Jelszavak, felek és elfelejtett jelszó visszaállítása

- **Módosítás a programon belül:** Nyissa meg a **Beállítások → Jelszavak és felek** ablakot.
  - A felek nevei (`1. fél`, `2. fél`) kijelentkeztetés nélkül átírhatók, és azonnal frissülnek minden csatlakozott gépen.
  - Bármelyik jelszó módosítása, hozzáadása vagy törlése esetén a szerver **minden csatlakozott eszközt azonnal kijelentkeztet**, így mindenkinek újra be kell jelentkeznie.
  - A két fél jelszava nem lehet azonos, hogy a program mindig egyértelműen tudja, ki végezte a módosítást.
- **Védelem próbálkozások ellen:** 10 egymást követő hibás jelszó után az adott IP-címről 5 percig korlátozott a belépés.
- **Elfelejtett jelszó visszaállítása:** Ha valaki elfelejtette a jelszót, a host gépen indítsa el a **`jelszo_visszaallitas.bat`** fájlt (vagy futtassa parancssorból a `WebDB.exe --reset-passcode` parancsot). Ez **csak a jelszavakat állítja vissza** — minden adat, mező, név és biztonsági mentés teljesen érintetlen marad.

---

## 7. Használati tippek

- **Táblázat és Folyamat nézet:** A felső váltóval azonnal átválthat a klasszikus **Táblázat** és a kártyás **Folyamat** (Kanban) nézet között — ugyanazt a közös adatbázist látja mindkettőben. A **Folyamat** nézet bármelyik **Legördülő lista** mező értékeit oszlopokként jeleníti meg (ha még nincs ilyen, egyetlen kattintással létrehozható a *Beérkezett, Folyamatban, Kész, Elküldve* kezdő oszlopsor).
- **Oszlopok és kártyák kezelése:** Húzza a kártyákat az oszlopok között (vagy használja a `←` / `→` gombokat telefonon), adjon hozzá kártyát közvetlenül az oszlop alján a **`+ Új kártya`** gombbal, és a fejléc menüjéből nevezze át, rendezze át, csukja össze vagy távolítsa el az oszlopokat. Átnevezéskor az oszlopban lévő kártyák automatikusan frissülnek; eltávolításkor nem törlődnek, hanem a **Besorolatlan** oszlopba kerülnek.
- **Keresés és gyorsbillentyűk:** Az eszköztáron lévő keresőmező ékezet-érzéketlenül keres minden mezőben és a módosító felek nevében (pl. az `arviz` megtalálja az `Árvíztűrő` bejegyzéseket is). A **`/`** billentyű a keresőbe ugrik, az **`N`** megnyitja az új sor ablakot.
- **Rendezés:** Kattintson a **`Rendezés...`** gombra (vagy közvetlenül bármelyik oszlop fejlécére) a növekvő/csökkenő rendezéshez. A magyar ékezetes betűk (á, é, í, ó, ö, ő, ú, ü, ű) a magyar ábécé szerint rendeződnek.
- **Másolás és visszavonás:** A sor szerkesztési ablakában a **Másolás** gombbal egy kattintással létrehozhat hasonló új sort; eltávolítás után pedig a felugró értesítésben lévő **Visszavonás** gombbal azonnal visszahozható a sor.
- **Ütközésvédelem:** Ha mindkét fél egyszerre nyitja meg és módosítja ugyanazt a sort, a később mentő fél figyelmeztetést kap a felülírás helyett, és egyetlen kattintással betöltheti a friss adatokat.
- **Változások követése:** A sor szerkesztési ablakában látható, ki és mikor hozta létre, illetve módosította utoljára; a **Lomtár** nézetben pedig megjelenik, ki távolította el a sort.
- **Exportálás és teljes mentés:** A **Beállítások → Exportálás (Excel / CSV)** magyar Excel-kompatibilis `.csv` fájlt tölt le (UTF-8 BOM és `;` elválasztó), a **Beállítások → Teljes mentés (.json)** pedig egyetlen fájlba menti az összes mezőt, aktív sort és a lomtár történetét (jelszavak nélkül).
- **Világos / Sötét mód:** A fejlécben lévő gombbal bármikor válthat világos és sötét megjelenés között (a böngésző megjegyzi a választást).
