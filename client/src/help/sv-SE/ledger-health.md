---
id: ledger-health
title: Kontrollera att boken är komplett
screens: [report-ledger-health]
also:
  - månader som saknas
  - glömt att importera ett kontoutdrag
  - vad som inte är avstämt
  - transaktioner utan kvitto
  - kan jag lita på rapporterna
---

En rapport är bara så bra som boken under den. [Bokens skick](screen:report-ledger-health) visar för varje konto vad som saknas eller inte är kontrollerat än. Den ändrar inget: varje siffra öppnar transaktionerna den räknar, och **Öppna i Transaktioner** tar dig dit arbetet görs.

- **De senaste 18 månaderna** har en ruta för varje månad. En streckad hade inga transaktioner alls, vilket nästan alltid betyder att kontoutdraget inte har [importerats](help:import-statement). Månaderna står under.
- **Avstämt till** är datumet för det senaste kontoutdrag som kontot stämdes av mot. Det markeras när det är mer än 90 dagar sedan.
- **Ej avstämda** räknar transaktionerna som banken har men ingen har kontrollerat, och de som banken inte har visat än.
- **Med kvitto** är den del av utgifterna som har ett, i antal och belopp, för datumen du väljer under tabellen. [Bifoga ett kvitto](help:attach-receipt) för att höja den.
- **Okategoriserad** räknar transaktionerna utan [kategori](help:categories). Överföringar behöver ingen och räknas inte.

**De senaste importerna** listar vad varje kontoutdrag gav: hur många transaktioner som var **Ny**, hur många som **Fanns redan** och hur många som är **Inte importerade**. En rad som inte är importerad gick inte att läsa eller väntar på ett beslut.
