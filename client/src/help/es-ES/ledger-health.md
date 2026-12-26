---
id: ledger-health
title: Comprobar que el libro está completo
screens: [report-ledger-health]
also:
  - meses que faltan
  - olvidé importar un extracto
  - qué falta por conciliar
  - movimientos sin ticket
  - puedo fiarme de los informes
---

Un informe es tan bueno como el libro que tiene debajo. [Estado del libro](screen:report-ledger-health) muestra, para cada cuenta, lo que falta o aún no se ha comprobado. No cambia nada: cada número abre los movimientos que cuenta, y **Abrir en Movimientos** te lleva a donde se hace el trabajo.

- **Los últimos 18 meses** tiene un cuadro por mes. Uno discontinuo no tuvo ningún movimiento, lo que casi siempre significa que su extracto no se ha [importado](help:import-statement). Los meses se nombran debajo.
- **Conciliada hasta** es la fecha del último extracto con el que se comprobó la cuenta. Se marca cuando hace más de 90 días.
- **Sin conciliar** cuenta los movimientos que el banco tiene y nadie ha comprobado, y los que el banco aún no ha mostrado.
- **Con ticket** es la parte de los gastos que tiene uno, en número y en importe, en las fechas elegidas debajo de la tabla. [Adjunta un ticket](help:attach-receipt) para aumentarla.
- **Sin categoría** cuenta los movimientos sin [categoría](help:categories). Las transferencias no la necesitan y no se cuentan.

**Las últimas importaciones** lista lo que trajo cada extracto: cuántos movimientos eran **Nueva**, cuántos **Ya estaban** y cuántos quedaron **Sin importar**. Una línea sin importar no se pudo leer o aún necesita una decisión.
