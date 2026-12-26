---
id: ledger-health
title: Check that the ledger is complete
screens: [report-ledger-health]
also:
  - missing months
  - forgot to import a statement
  - what is not reconciled
  - transactions without a receipt
  - can I trust the reports
---

Every report is only as good as the ledger under it. [Ledger health](screen:report-ledger-health) shows, for each account, what is missing or not checked yet. It changes nothing: each number opens the transactions it counts, and **Open in Transactions** takes you to where the work is done.

- **The last 18 months** has a square for each month. A dashed one had no transactions at all, which nearly always means that its statement was not [imported](help:import-statement). The months are named underneath.
- **Reconciled to** is the date of the last statement the account was checked against. It is marked when that is more than 90 days ago.
- **Not reconciled** counts the transactions the bank has that nobody has checked, and those the bank has not shown yet.
- **With a receipt** is the share of the spending that has one, by number and by amount, for the dates chosen under the table. [Attach a receipt](help:attach-receipt) to raise it.
- **Uncategorised** counts the transactions with no [category](help:categories). Transfers do not need one and are not counted.

**The latest imports** lists what each statement brought in: how many transactions were **New**, how many were **Already there**, and how many were **Not imported**. A line that is not imported could not be read or still needs a decision.
