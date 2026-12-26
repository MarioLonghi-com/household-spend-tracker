# Changelog

Every entry carries a **Reversible** field, because the question an operator
has at 23:00 is not what changed — it is whether they can go back.

| Value | What it means |
|---|---|
| `none` | no migration in this release. Check out the old tag and restart. |
| `clean` | migrations ran and every one of them can be undone without loss. |
| `lossy` | at least one migration cannot be undone. The only faithful way back is restoring the backup, and everything written since the upgrade goes with it. The entry names what is destroyed. |

Run `make upgrade-check` against your own instance before upgrading. It reads
the same declarations out of the migrations themselves and reports only the
ones between your database and the release you are moving to.

The three release classes are the ones the review asked for, mapped onto
SemVer: **major** is a code or UI overhaul or a backend restructure, **minor**
is a new feature or a functional change to one, and **technical** is a
dependency bump, a security fix, patching or a bug fix.

Issue numbers written in backticks (`` `#NNN` ``) refer to the project's
original private tracker and are kept for the record; they are not issues in
this repository.

**Public releases start at 0.6.2**, the first one tagged and published from
this repository. The sections from 0.6.1 down were released from the project's
earlier, private repository and are kept here as history: they have no tag
and no release on this one, deliberately, because a tag would point at
history this repository does not have.

---

## Unreleased

### Fixed

- **An agent's write with an `Idempotency-Key` is in its request log again,
  and no longer holds the ledger for five seconds.** A request's changes were
  committed after its answer had been sent, so the line the request log
  writes on its own connection met the lock the request still held: it waited
  five seconds, with every other write behind it, and was then lost -- such a
  request never counted against the key's hourly limit. The same went for
  any agent write that left something for that commit, a receipt upload
  among them. Every request now commits before it answers, so a write that
  could not be saved is an error, not a 201.

### Changed

- **CI answers sooner.** The suite runs in four shards instead of three, the
  browser tests in two halves side by side, the macOS and Windows suite in
  two shards each, and the self-update scenarios are dealt across ten
  runners instead of four. About thirty tests no longer wait five seconds
  each for the lock above.
- **A job GitHub never started is re-run, not left red.** When no runner is
  free, usually a Mac, GitHub cancels the job after fifteen minutes and the
  run fails with nothing wrong. `rerun-unstarted.yml` re-runs such a run's
  failed jobs, twice at most, and only when every job that did not pass never
  ran a step. A job that ran and failed is left as it is.

## 1.2.0 — 2026-12-26

**Reversible: lossy** -- migration `b3e9d1c47a08` adds the table
`report_definitions`. Undoing it drops every report a household has saved and
its own arrangement of the dashboard. No transaction is touched.

Reports open on a dashboard, and a household can build its own.

### Added

- **A dashboard of tiles** (#511, #71). The Reports section opens on it: net
  position, what is uncategorised, cash flow, spending by category, balances
  over time, a small line for each category group and a calendar of spending
  day by day. Tiles are moved, widened, added and removed with buttons, or
  dragged on a computer. The household shares one, and the app still opens on
  Transactions.
- **A report builder** (#511). Choose what to count, for each what, over which
  dates, in which currency and drawn how, and see the answer change. A saved
  report is the question and never the figures, so it always shows the ledger
  as it is. Changes are in History and can be undone, and a report can be
  downloaded as a file and added to another household. Currencies are never
  added together: each has its own chart unless the base currency is chosen.
- **Recurring payments** (#72): bills, subscriptions and regular income, found
  by payee and by the days between payments, with what a year costs, price
  changes, and the payments to expect in the next 90 days. Those are inferred,
  not scheduled, and nothing is stored.
- **Ledger health** (#83): for each account, the months with nothing in them,
  how far it is reconciled, and what is uncleared, without a receipt or
  without a category; and what each of the latest imports brought in.
- **Every list of transactions behind a figure can be opened in Transactions**
  with the same filters on.
- **Programs can use all of it** through the agent API and the MCP server: read
  the catalogue, check, run and save a report, open the rows behind a figure,
  and read recurring payments and ledger health. Saving needs a key that may
  write.
- Three help articles, in all four languages.

### Changed

- **Reports** in the menu opens the dashboard. The list it used to open is
  **All reports**, one line below.
- A list of three or more names in an English sentence reads "Jan, Feb and
  Mar" rather than "Jan and Feb and Mar".
- The demo household (`make seed`) has three monthly bills, and always runs up
  to last month.

## 1.1.0 — 2026-12-25

**Reversible: none** -- no migration in this release. Check out the old tag
and restart.

Bank downloads that call themselves Excel and are really web pages now import,
and Statement formats moves out of the menu to where it is used.

### Added

- **Bank files named `.xls` that are really web pages now import** (#518).
  Some banks' "Excel" download is an HTML page with the transactions in a
  table. The app recognises one by its content, whatever it is called, picks
  the table that looks like a statement and reads it as it reads any other;
  *This was read wrongly* works on it too. `.html` and `.htm` files can be
  chosen as well. Nothing in the page is run and nothing it links to is
  fetched. A page with no statement in it, such as a saved sign-in page, is
  refused with a sentence that says so.

### Changed

- **Statement formats** is no longer in the menu. A link on the Import page
  opens it, and the screen itself is unchanged (#519).

## 1.0.0 — 2026-12-24

**Reversible: lossy** -- migration `d5a8c3f19e62` adds the tables
`statement_formats` and `statement_format_versions` and the column
`accounts.statement_format_id`. Undoing it drops every format a household has
taught. No transaction is touched, and what was imported keeps the import ids
it was given.

The first version of every edition to carry the number 1.0. The headline is
teaching the app a bank's statement. 0.17.2 was prepared and never published,
so everything it held is here.

Three of the import fixes below do not change what is already in the ledger.
If you import OFX files, or files with amounts written like `Rs.500`, look for
**If** in bold under *Fixed* and check those rows.

### Added

- **A household can teach the app a bank's statement** (#79). When an import
  reads a delimited file or a spreadsheet wrongly, *This was read wrongly* on
  the preview shows the file as a table: say which row holds the column names
  and what each column is, and the reading underneath changes as you choose.
  Saved, the format reads the next file with the same column names with
  nothing typed. A format is data, not code, and holds no line of any
  statement.
  - A format can say which column is the date, the description, the amount or
    the money-out and money-in pair, the balance, the currency, the fee, the
    bank's own reference, a column whose word says in or out, and a status
    column; how dates and amounts are written; and that spending is written
    as a positive amount.
  - A **reference column** becomes the line's import id, so a file imported
    twice is recognised by the bank's own id rather than by date and amount.
  - A **status column** needs each of the bank's words placed: it happened,
    it did not happen, or not yet. A word the format was never told about
    holds its row back as *Needs a look* rather than guessing.
  - The preview says which format read the file and at which version, where
    the app's own guess would have differed, and when the format has changed
    since the account's last import.
  - An account can be read with one format first. When that account's file
    stops fitting, the preview names the columns that went and the ones that
    are new.
  - **Statement formats**, a new screen under Import, lists them with how many
    imports each read. A format can be renamed, taught again as a new version,
    deleted, downloaded as a file and loaded from one, so one household's
    teaching serves another.
  - Any member can teach a format. Teaching is on the screens only: the agent
    API reads no formats and writes none.
- The desktop app links to its privacy policy, from the app menu (Help on
  Windows) and from the About box. It opens in the browser. (#63)

### Security

- Dependencies with published advisories move to their fixed versions.
  In what an instance runs: dnspython 2.9.2, in the updater. In the build and
  test tools only: vite 8.3.7, tar, minimatch, glob, cross-spawn, semver,
  parse5 and filelock. Two advisories stay open because nothing here can reach
  them: Pillow's `ImageMath` division has no fixed release and the app never
  calls it, and plist's binary parser is used only on the desktop build's own
  files.
- Links an owner has sent -- invitations and account resets -- stop working
  when that owner is demoted or disabled.
- The last owner who can still sign in can no longer step down. A disabled
  owner used to count as the one left.
- A recovery code is accepted once, even by two requests at the same moment.
- When the ledger is busy, the log line about the refused request no longer
  holds the link it carried.
- Asking for passkey sign-ins over and over no longer stops other people from
  signing in with one.
- Going back to the previous version, and finishing an update that was
  interrupted, now set the app up exactly as the app you are running is: the
  same ports, networks, volumes, user and settings, read from the container
  engine itself. If you changed the compose file since the update, going back
  keeps your change. The updater also holds the app's containers to a tighter
  list of what they may ask for, and leaves an interrupted update's record
  alone, saying so, when it names a container that is not the app's.

### Changed

- Routine updates to what the app is built on. In what an instance runs:
  FastAPI, SQLAlchemy, pdfplumber, pypdfium2, pyotp, python-multipart, the
  updater's sigstore, Lingui, TanStack Query, the Chainguard Python base image
  and, for a tailnet install, Tailscale v1.106.6. The rest are build and test
  tools. No setting or database changes.
- Ticking a row in the register, or typing in its search box, no longer draws
  every row on the page again, so a long page answers at once.
- The app opens faster: the first visit downloads about a third less code. Each
  screen other than Transactions is fetched when you first open it. If one
  cannot be fetched, because the app was updated while the page was open or
  the connection dropped, the page says so and offers to reload or try again.

### Fixed

- *Clear*, beside a date range, was in English whatever the language chosen.
- The self-update tests no longer collide with the proxy GitHub's runners now keep
  on port 443. Nothing an instance runs has changed.
- Losing the only device with your passkey now costs one recovery code, not
  two: signing in with it offers to set up an authenticator straight away
  (#464).
- An agent key stuck in a loop no longer fills the ledger with its refusals:
  they are recorded once a minute.
- A number or a date out of range in a list or match request is refused, or
  stops at the end of the calendar, instead of failing with an error 500.
- A backup that fails halfway, on a full disk for instance, is no longer
  listed under *Backups* as if it were a good one.
- `make snapshot` no longer leaves a half-made copy behind when it stops
  partway; the last good snapshot stays where it was.
- Restoring from a zip that has a password, or is packed in a way this cannot
  read, now says so in a sentence.
- The updater refuses a malformed request, and passes over a file of the wrong
  type in its shared volume, instead of stopping on it.
- The Docker image's web client is built with Node 22, the supported release
  the tests run on, instead of Node 25, which no longer gets fixes.
- The Mac App Store upload step reads Apple's answer again. Xcode 26.3's
  altool reports `BUILD-STATUS: VALID`, which `upload-mas.sh` did not
  recognise, so 0.17.0's and 0.17.1's release jobs waited half an hour on
  builds Apple had accepted at once, and went red.
- A One-time import of a few thousand rows no longer stands still for five
  seconds per thousand of them, with every other screen refused as busy
  meanwhile. The database's statistics were refreshed after each part of the
  import, while the import itself still held the write lock; they are now
  refreshed once, after it is committed.
- An amount with an absurd exponent, such as `1E999999`, is refused as too
  large to record as money, in a statement and in an agent's search alike,
  instead of ending in a server error.
- Adding or renaming a category or a group to a name that is already there,
  when the name starts with or contains an accented capital such as
  *Économie*, says the name is taken instead of ending in a server error, and
  an import finds such a category instead of trying to make it twice.
- The import preview shows the category a line will really land in when a
  rewrite rule has renamed its payee. It looked the payee up by the bank's
  words, and the commit by the rewritten name.
- A receipt photograph with a damaged metadata block is kept, the right way up
  when its orientation can still be read, instead of being refused with a
  server error.
- The housekeeping that deletes receipt pictures nothing points at no longer
  reads the pictures into memory to do it.
- Importing a file with more than about sixteen thousand different amounts no
  longer fails while looking for transfers.
- An OFX file that writes its amounts with a decimal comma is read right:
  `-12,50` was read as 1,250. A comma on its own is now the decimal mark, and
  where a file has both marks the last one is. An amount like `1,234` can mean
  either; it is still read as thousands, and the preview now says so and how
  many there are. **If you have imported OFX files from a bank that writes
  decimal commas, check those amounts in the register**: a wrong one is a
  hundred times too large (ten times where the bank wrote one decimal).
  History can undo a whole import, and the file can then be read again.
- An OFX file that holds several accounts is read one account at a time, each
  in its own currency. Everything in it was read as the first account's, in
  the first account's currency. The import now asks which of them an account
  is, as it does for a Revolut export: set the account's *statement product*
  on the Accounts screen to the number the message shows. **If you have
  imported such a file, check that account for rows that belong to another
  one**, and for amounts recorded in the wrong currency.
- An amount written with an abbreviated currency is read whole: `Rs.500` in a
  CSV, spreadsheet or PDF was read as 0.50, and `45,20 kr.` could make a whole
  file read with the wrong decimal mark. **If your bank writes amounts like
  that, check the ones already imported**: they are too small, or in the
  second case a hundred times too large.
- A statement with an empty row of cells in the title block above its table
  can be read again. The header was looked for one row too low, so every line
  was refused.
- *Fetch now* brings in the exchange rates that older transactions need. After
  an import had added rows from before the first stored rate, only dates after
  the last stored one were ever asked for, and those rows stayed without a
  rate unless the range was refetched by hand. Dates the ECB has already been
  asked for and had nothing on are not asked for again on every press.
- The register counts its rows once rather than two or three times, so a
  search over a large ledger answers sooner. The figures are the same.
- History, and a file of exchange rates entered by hand, no longer ask the
  database once for every entry or line.
- Switching household from the menu while its settings are open no longer
  keeps the first household's name, currency and note in the form, where Save
  wrote them over the second household's. Every screen now starts afresh on a
  switch.
- Picking a suggested payee and then typing on keeps what you typed. Choosing
  "Tesco" and carrying on to "Tesco Express" used to save "Tesco".
- Closing a transaction's panel with an edit the server refuses no longer
  loses the edit without a word. The panel stays open, says why, and asks
  before it discards anything. It asks too when the transaction was changed
  somewhere else, or is locked.
- Replacing a receipt replaces it even when the first file you pick is
  refused. The next one used to be added beside the old receipt instead of
  taking its place. Picking more than three files as the replacement no longer
  leaves the fourth and later ones out.
- Snap a Receipt sends a photo even when the phone has no room left to keep a
  copy of it. The photo, and any picked with it, used to disappear without
  being sent. Signing out now clears the photos kept on the device while the
  Snap page is open in another tab, and a note you are typing stays put when
  another photo finishes sending.
- Desktop app: large downloads and backups no longer slow to a crawl. A 100 MB
  file spent half a minute being copied over and over on its way to the window.
- The sample agent client (`agent/mcp/`) keeps its key to the server it was
  given. A redirect to another address used to be followed with the key
  attached; it is now refused, and the error names the address. If your
  instance is reached by a redirect, from `http` to `https` for example, give
  the client the final address.

## 0.17.1 — 2026-11-13

**Reversible: none** — no migration in this release. To go back to
`0.17.0`, use *Go back to 0.17.0* under Updates, or follow *Going back after
a successful update* in `deploy/UPGRADING.md`. From a checkout, check out
`v0.17.0` and restart.

Fixes to 0.17.0's first-run wizard (#470, #471), and the Mac build declares
its export compliance so App Store Connect no longer holds it.

### Fixed

- First-run wizard: on the *Household* step each choice's radio sits to the
  left of its title again, instead of centred on a line of its own above it;
  the step title no longer wears a thick focus ring when the wizard moves to
  it; and *About this step* no longer runs off the right edge of a
  1000-pixel window; where the window is too narrow for it beside the step,
  it moves under the step. The notes that said to invite people, or to add
  another household, "from Household" now say *Admin*, where both are, in
  all four languages (#470).
- First-run wizard, *Categories*: the four starting-category cards are one
  even grid, two by two on a desktop and one per row on a phone, never three
  and one, with the cards in a row one height and their names and
  descriptions level; the chosen one is marked inside its own box. *Bring
  from YNAB* is now **I'll bring my data from another app**, offered on every
  edition: it creates only Income and Reimbursements, and after setup its
  next step opens the import itself -- One-time Import on the Household page,
  already open, where that import is offered, and Import otherwise -- rather
  than just the Household page. The review's *Categories* row says which
  one opens (#471).
- The Mac App Store build now declares its export compliance itself (it
  uses only exempt encryption), so App Store Connect no longer holds each
  build until the encryption question is answered by hand, and the release
  job no longer waits on that (0.17.0's did). `package-mas.sh` refuses an
  app without the declaration.

## 0.17.0 — 2026-11-13

**Reversible: clean** — one migration.

- `a7d3f5c20b64` — clean: adds `households.week_start` (#452). Rolling it
  back drops the column and loses only the choice of day: every household's
  weeks go back to starting on Monday.

To go back to `0.16.1`, use *Go back to 0.16.1* under Updates, or follow
*Going back after a successful update* in `deploy/UPGRADING.md`.

A first-run wizard for every edition (#458), a passkey as the second step
(#456), a household's first day of the week (#452) and an in-app Help panel
with articles in all four languages (#460). Fixes for a restore cut short on
the desktop (#442), an updater stuck after a crash (#443) or on Podman 6
(#439), an exchange-rate fetch stuck on running (#444), and edits lost in the
transaction panel and elsewhere (#445, #462).

### Added

- **Help: ask the app how to do something** (#460). *Help* at the foot of
  the menu opens an "Ask how to…" panel: type a question in your own words
  ("my employer owes me", "configuracion") and it finds the articles that
  answer it, accents or no accents; with no question, or none that matches,
  it lists the articles about the screen you are on. A **?** beside each
  screen's title opens the same panel at that screen's articles. The first
  fifteen articles cover receipts and photographing them, splitting a
  transaction, money owed back, transfers, exchange rates, backups and
  restoring, categories and groups, payee rules, setting up the household,
  and importing (a statement, how a file is read, how transfers are matched,
  account identifiers, the One-time Import). Every article is written in
  English, Brazilian Portuguese, Spanish and Swedish, follows a change of
  language, and works offline in the desktop app as on a server; articles
  about something an installation does not offer, such as photographing
  receipts on the desktop, are left out there.
- An agent can read the same articles (#460): `GET /api/agent/v1/help` and
  `GET /api/agent/v1/help/{id}`, with a `read` key, in the language `lang`
  or `Accept-Language` asks for, each with its title, screens and body as
  Markdown. Both are in the manifest.

- **A first-run wizard for every edition** (#458): one guided setup in the
  browser, on the Mac and on Windows, with the steps on a rail at the side
  (a progress bar on a phone). It starts with the language, which switches
  the whole wizard at once and names the starter categories; then a picture
  of how the app fits together; then the security steps (the setup token,
  you and your password, Touch ID on a Mac that has it, a passkey or an
  authenticator on a server, the recovery codes); then the household, its
  country, base currency, date format and first day of the week, the starter
  categories (Recommended, Essentials, Start empty, or Bring from YNAB, each
  one untickable except Income and Reimbursements), and an optional first
  account whose opening date can go back years. Nothing is saved until
  *Create my household*, which makes the owner, the household, its categories
  and the account together or not at all. The finish screen says where to go
  next and, under *Technical details*, where this installation keeps its
  data and how it is backed up and upgraded. A bank file dropped on the
  account step opens in Import right after setup.
- A household made from the API can be given its first day of the week as
  it is created (#458).

- **A household chooses the first day of its week** (#452): Monday, Sunday
  or Saturday, under *First day of the week* on the Household page, with the
  days named in your language. Any member can change it. Weekly totals start
  on that day and are still named by the date of their first day, so a week
  across New Year stays whole whichever day it starts on. The agent API shows
  `week_start` in the household descriptor and its weekly timeseries follow
  it. Every existing household reads Monday, so no figure changes. One
  migration, `a7d3f5c20b64` — clean: adds `households.week_start`; rolling it
  back loses only the choice of day.
- A passkey can now be your second step instead of an authenticator, on the
  web edition (#456). An account needs its password and at least one of the
  two; either does everything the other does. After the password, an account
  with a passkey is offered "Use your passkey", and an account with no
  authenticator is never asked for a code. The password-and-code check before
  creating a key for a program, adding a passkey, making someone an owner,
  downloading a backup with its key or installing an update takes the
  password and a passkey too, and History says which one was used ("confirmed
  with a passkey"). First-run setup, invitations and reset links offer a
  passkey in place of the authenticator wherever passkeys can work. Accounts
  that use an authenticator see no change.
- Your account → Sign-in methods: the authenticator and passkeys are two equal
  rows. An authenticator can be added to a passkey-only account, or removed
  when a passkey remains; removing the last second step is refused with a
  sentence saying why. Recovery codes belong to the account and stay when the
  authenticator goes. The authenticator reads "Not set up" when a passkey is
  the second step by choice, and "Cleared" only after a reset (#456).

### Changed

- **How import works is now a help article**, in four languages instead
  of English only (#460). It moved out of the Admin menu into Help, split
  into the articles named above; the Import screen's link to it, and
  anything else that opened the old page, opens the article.
- An owner's reset of "the authenticator" is now a reset of the second step:
  it clears the authenticator and every passkey, and the link lets the person
  set up either. A reset of a passkey-only account always covers its second
  step, since its passkeys go with every reset (#456).
- A replaced `secret.key` no longer sends a passkey-only account to its
  recovery codes, and an account with both keeps signing in with its passkey
  while it sets up the authenticator again (#456).

- The Exchange rates page no longer repeats a currency's account names under
  its code (#454). The (i) beside the code lists them, as before.

### Fixed

- New recovery codes and a new key's token are no longer lost to Escape,
  the panel's cross or a click outside it. Making codes stops the old ones, so
  closing used to leave you with none you could read. Your account now asks
  "Close without storing the new recovery codes?" (or "...copying the key?")
  first, closing the recovery row asks the same, and a click outside does
  nothing while they are on screen (#445).
- The transaction panel no longer drops an edit made while the previous one
  was still saving: it is sent as soon as that save comes back, and the
  answer to the first save no longer puts the old value back in the field
  you had already changed. Escape and the cross now save what is unsaved,
  the way Done does, instead of discarding it (#445).
- A save from the transaction panel sends only the fields you changed. It
  used to send every field, so changing a date put back a memo or category
  that another member had changed a moment earlier. A field you have not
  touched now takes whatever the server answers (#445).
- A category picked in the transaction panel is saved as you pick it. It used
  to wait until you left another field or closed the panel, so switching tab
  or closing the browser lost it, and the list beside the panel kept the old
  category meanwhile. Moving through the list with the arrow keys saves
  nothing; only the one you take is saved (#462).
- Setting a locked transaction back to cleared from its panel is saved again;
  the panel skipped every save on a locked row, the unlocking one included
  (#445).
- On Import, the account guessed from a file no longer overrides an account
  you picked by hand while the guess was being made, and a guess for a file
  you have since replaced is ignored (#445).
- On Import, a line whose category or memo failed to save keeps "Import these"
  held until that line is finished, as it is while you are editing it, and a
  failed import is no longer shown over the next file you read (#445).
- Reconcile counts and sends only ticks on rows the worksheet shows. A tick on
  a row that had since left the sheet was still sent, so the screen could say
  balanced while the server refused the rows (#445).
- The Mac App Store upload now actually waits for Apple's verdict. On the
  macos-15 runner it used Xcode 16.4, whose altool has no `--build-status`:
  every check printed altool's usage, so 0.16.0 and 0.16.1 each waited 30
  minutes and went red after builds Apple had accepted. The upload step
  now uses Xcode 26.3. `upload-mas.sh` reads altool 26's `processingState`
  as well as the older `IMPORT-STATUS`, prints altool's first answer whole,
  and stops before uploading when altool has no `--build-status`.
- Fetch now on the Exchange rates page works in the desktop app (#455). It
  verified the ECB's certificate against the system trust store, which the
  packaged backend does not carry, so every fetch failed with
  `CERTIFICATE_VERIFY_FAILED`. Every outbound request (exchange rates, the
  update check, the YNAB import) now verifies with certifi's bundle through
  one helper, `outbound.trust()`, and a test fails if a module builds a TLS
  context of its own.
- The desktop app no longer opens an empty ledger after it was closed, or
  the computer lost power, in the middle of a restore (#442). The restore
  copied the backup straight onto the ledger's name, so a restore cut short
  left no ledger, or half of one, and the next start made a new, empty one in
  its place. The backup is now copied under a temporary name, flushed to the
  disk and renamed into place in one step, and a mark beside the ledger says
  a restore is under way. The next start finishes a restore that got as far
  as the rename, puts the ledger back as it was otherwise, and says so. A
  ledger file that is not a database stops the start and is left untouched,
  and a second restore no longer drops the set-aside copy of the real ledger
  that a cut-short one left. Quitting during a restore now waits for it.
- More desktop backup and restore fixes (#442): the backup on quit is no
  longer skipped after restoring an older ledger; two backups at once (the
  day's first, "Back up now", the one on quit, the one before a restore) no
  longer delete each other's copy; "Restore from backup…" cannot be started
  twice at once; a refused restore no longer turns Touch ID off; and a
  backend that hangs while starting, restoring or making a backup is
  stopped and reported, where the splash used to stay up for ever.
- Updates no longer stays stuck on "another update request is waiting or
  running" after the updater was stopped in the middle of one (#443). A
  prepare, a discard or an updater update it was restarted in -- or an
  update it had taken but not begun -- left that request unsettled for good,
  and every later Check for updates, Update or Go back was refused until
  someone edited the update volume by hand. The updater now settles such a
  request when it starts: a prepare as failed ("the updater restarted before
  it finished", so Try again works), the others as not started, and one that
  had already finished as it finished. An unfinished update or go-back is
  still resumed from its journal, as before. The app also stops counting a
  request as running once its record says it ended.
- Preparing an update no longer fails with "the free disk and memory could
  not be measured" on Podman 6 in its upstream container image (#439). That
  Podman logs to journald by default, with no journal running, so the
  updater's measuring container printed nothing the updater could read back.
  Every container the updater runs for itself now logs to `json-file`, which
  Docker and Podman both keep and read back, and a measurement that still
  fails says why: the exit code, no output, or output that was not a
  measurement.
- An exchange-rate fetch can no longer stay "running" until the app restarts
  (#444). A "database is locked" on any of its commits, or a failure in the
  request after it was recorded, left the fetch marked as running, and every
  later Fetch now answered "a fetch is already running". Such a fetch now
  ends as failed, and one nothing is working on any more shows as
  interrupted and no longer blocks the next press.
- Fetch now stops asking for currencies the ECB does not publish (#444). A
  currency it has never published, or one it stopped publishing (RUB, HRK,
  BGN and the currencies replaced by the euro) once its last published day
  is stored, is left out of the request, so the fetch no longer starts from
  the earliest transaction on every press. A household whose currencies are
  all unpublished is told so instead of fetching nothing, and a currency
  held only after the ECB stopped publishing it is listed under Not covered.
- The column headings on the Categories screen no longer run into each
  other (#451). The Transactions and Payees columns were too narrow for
  their headings in Spanish, Portuguese and Swedish -- and by two pixels in
  English -- so "Movimientos" and "Beneficiarios" overlapped. Both columns
  are wider now, and a heading that still does not fit wraps inside its own
  column.

## 0.16.1 — 2026-11-12

**Reversible: none** — no migration in this release. To go back to
`0.16.0`, use *Go back to 0.16.0* under Updates, or follow *Going back after
a successful update* in `deploy/UPGRADING.md`. From a checkout, check out
`v0.16.0` and restart.

Two fixes from 0.16.0: the desktop app can update a ledger that needs an
update that cannot be undone, and the Mac App Store upload waits for Apple.

### Fixed

- The desktop app no longer quits when "Update the ledger" is chosen for an
  update that cannot be undone. The splash, the only window open, was closed
  before the question, so the app's quit-when-no-windows rule ended it the
  moment the question was answered and the ledger was never updated. The
  splash now hides behind the question and comes back for the upgrade.
- The Mac App Store upload step no longer fails on altool's first answer
  about a delivery it does not know yet: `upload-mas.sh` asks again, as it
  was meant to, and prints altool's last answer when it runs out of patience.
  0.16.0's build 24 was uploaded and accepted while the job went red.

## 0.16.0 — 2026-11-11

**Reversible: clean** — one migration.

- `e4b7a2c91d05` — clean: adds the `device_unlocks` table (#432), the hash of
  the secret the desktop app presents after Touch ID. Rolling it back drops
  the table; whoever had Touch ID on turns it on again from Profile.

### Added

- **A release builds the Microsoft Store package** (#63), as it has built
  and uploaded the Mac App Store one since 0.13.0. The tag's run freezes the
  backend on Windows, packages the MSIX with the Store's identity (three
  repository variables, `MSIX_IDENTITY_NAME`, `MSIX_PUBLISHER` and
  `MSIX_PUBLISHER_DISPLAY_NAME`; a tag with them unset fails before anything
  is published) and reads the identity, the version and the four languages
  back from the package itself. Once the release is public it attests the
  package and attaches it as `household-spend-tracker-<version>-microsoft-store.msix`,
  for a person to upload in Partner Center. The package declares the four
  languages the app speaks; `desktop/README.md` has the steps.
- Desktop: the store builds have Electron's fuses on (#63) -- no
  `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no `--inspect`, the app loaded
  from its asar only and that asar's integrity checked -- flipped before
  signing and read back from the binary by the build; CI proves the smoke
  test's build unfused and the store's fused, and that the fused app starts.
  About → Licences shows the licence, the link to this version's source and
  the third-party notices, generated at build time from what the app ships
  (`pip-licenses` over the frozen set, a licence tool over what Vite
  bundled); the build refuses to package without them.
- **Open with Touch ID** on the Mac desktop app (#432, from #112). A
  convenience on top of the password, never instead of it: once turned on in
  Profile, with the password, the next launch asks for Touch ID and opens
  signed in. The password is never stored. What the app keeps is a secret the
  backend issued for this one purpose, bound to this ledger, held encrypted by
  macOS in the app's own folder, and presented only after the prompt; the
  backend keeps its hash, like a session. A cancelled or failed prompt shows
  the password screen as before, with nothing counted. Turning it off,
  changing the password, replacing a forgotten password with the recovery
  code, restoring a backup and an account reset all end it. The server
  profile has none of it, and a Mac without a sensor shows nothing. Windows
  Hello stays open on #432.

## 0.15.0 — 2026-11-10

**Reversible: lossy** — one migration.

- `ce59881171a4` — lossy: how far each fetch of exchange rates got (#409).
  Four columns on `fx_fetches`: `chunks_total`, `chunks_done`, and
  `chunk_since`/`chunk_until`, the dates of the request in flight or of the
  one a failed fetch stopped on. A fetch recorded before it reads as 1 of 1.
  Rolling it back drops the four columns, so the fetch history forgets how
  far each fetch got; the rates themselves stay, and nothing in the ledger
  changes.

### Added

- **Three languages beside English: Brazilian Portuguese, Spanish (Spain)
  and Swedish** (#48, #58). Profile's language picker now offers them to
  everyone, each named in itself; the choice is per device, and a first visit
  takes the browser's language when it is one of them, English otherwise. The
  whole app speaks the language: every screen, the error sentences a screen
  shows for a refusal (by its code), History, the desktop app's menus and
  dialogs, and a new household's starter categories and *Opening balance*
  payee, seeded in the language of the device that made it. Amounts and dates
  are written the way the language writes them. The household reviewed the
  translations in the app (0.10.0's review mode); review mode stays, and on a
  screen shown in a translated language still offers *Suggest a better
  wording*. English is unchanged.
- **Exchange rates: an (i) beside each currency lists the accounts in it**
  (#411), so it is clear why that currency is being fetched: each account's
  name, bank and country, a closed one tagged *Closed*, sorted by name. A
  long list scrolls inside the bubble, which stays inside the window at every
  width, on a phone too and for a currency at the right of the table. It is a
  button named *Accounts in SEK* and so on; Tab reaches the list and Escape
  closes it. The status endpoint's account entries now carry `institution`,
  `country`, `country_name`, `flag` and `closed`.
- **Browse rates on the Exchange rates page reads a long range a page at a
  time** (#410). The server orders the rates and answers a hundred at once
  (`GET …/fx/rates` takes `offset`, `sort` and `direction`), so years of daily
  rates for several currencies no longer arrive, or draw, all together. Every
  column sorts at its heading through the server, and the headings stay in
  view while a page scrolls. **Show** lists every rate by day, or one line per
  currency per month at the monthly average or the month-end rate
  (`granularity`), found exactly as a report finds it under that rate policy,
  with the date of the rate it used; the household's own policy is marked.
  The dates are the shared date range control, and **Jump to** a date or a
  month opens the page holding it (`at`) with that row marked. The currency,
  source, dates, view, order and page are kept in the address, so a reload or
  a bookmark opens the same list. The agent route takes the same paging,
  ordering and granularity.

### Fixed

- **A fetch of exchange rates over a long range no longer fails as one
  request** (#409). *Fetch now* asked the ECB for the whole range at once, so
  a backfill to the first transaction years back could pass the 32 MB or
  120 s limit on one answer, and then kept nothing. It now asks for one
  calendar year per request, oldest first, and stores each year as it
  arrives: a failure part-way keeps the years before it, the history says
  which request it stopped on and its dates, and the next Fetch now carries
  on from the last stored rate.
- **The fetch belongs to the household, not the page.** It keeps running
  when whoever pressed leaves the page or signs out. Anyone in the household
  who opens *Exchange rates* sees that it is running, who started it, the
  currencies and dates being fetched and how far it has got ("4 of 12", with
  a progress bar), and the page asks again every second until it ends. A
  second Fetch now while one runs is still refused with the existing 409.
  `fx/status` gives the progress on each fetch, `running_fetches` and
  `history` alike.

### Fixed

- **Screen-reader-only text in a table no longer widens the page on a
  phone.** The Income vs Expense report says each month and "surplus" or
  "shortfall" to a screen reader in text drawn off screen; that text was
  positioned against the page rather than the table's scroller, so on a phone
  the page itself could be dragged sideways while the table stayed put. Both
  table scrollers now contain it.
- **Recovery restores a backup by whichever digest of the old release
  verifies** (#421). The journal records the reference the app ran by, which
  on Podman can be the platform manifest's digest rather than the index
  digest a release attests (#287, as for the updater's identity and for
  going back). *Restore this backup* and *Start the version that matches*
  verified that one digest alone and refused -- "no longer verifies
  (subject)" -- about every other time on rootless Podman; every digest the
  engine lists for the image is now tried, the recorded one first, and the
  recovered app is started and pinned by the one that verifies.
- **The housekeeping sweep no longer runs beside the first requests.** It
  starts thirty seconds after the app does, and a sweep still writing when
  the app stops is finished before the shutdown checkpoint rather than left
  running beside it. On a slow disk the old timing held the ledger's write
  lock past `busy_timeout` for the first write after setup ("ledger busy",
  409) and left the WAL unfolded at shutdown.

### Changed (CI)

- **The self-update drill's E8 fails at once when the recovery restore is
  refused**, naming the updater's reason, instead of waiting ten minutes for
  the old release to answer (#421).

- **A pull request into `dev` runs the Linux tier of CI only**, and the push
  that lands it runs the rest. The suite on macOS and Windows, the packaged
  desktop app and four of the five self-update legs moved to that push, the
  release pull request and the Monday run, unless the pull request changes
  the desktop shell or the updater. Pull request runs took 15 to 26 minutes,
  about 10 of them queueing behind the free plan's limit of twenty jobs at a
  time, five on macOS. A tree that passes the Linux tier is recorded as
  `green-fast-<tree>`; `release.yml` still asks for `green-<tree>`, which only
  a run of every tier records.
- **The suite runs as three shards** of whole files, `PYTEST_SHARD=i/n` in
  `tests/conftest.py`, and a last job combines their coverage and applies the
  85% floor. Coverage measures through `sys.monitoring`
  (`COVERAGE_CORE=sysmon`), which cost 7% of a run where the trace function
  cost 18%. No change to `app/`.
- **`ci-ok` passes only a run that did the work** (#407). It failed on
  `failure` or `cancelled` and passed anything else, so two runs whose
  `changes` job GitHub abandoned -- everything after it skipped, nothing
  tested -- came out green. The verdict is now `scripts/ci_ok.py`: only
  `success` or `skipped`, and `changes` must have succeeded, since it decides
  every skip. A test keeps every job of the workflow in `ci-ok`'s `needs`.
- **A push to `dev` no longer cancels the run on the one before.** It
  queues: the run going finishes, and of those waiting only the newest tip
  runs next. Three merges ten minutes apart each cancelled the macOS and
  Windows suite on the previous tip at about its tenth minute, so no `dev`
  commit got that tier's verdict. Pull requests still cancel.

## 0.14.1 — 2026-11-09

**Reversible: none** — no migration in this release. To go back to
`0.14.0`, use *Go back to 0.14.0* under Updates, or follow *Going back after
a successful update* in `deploy/UPGRADING.md`. From a checkout, check out
`v0.14.0` and restart.

Two fixes to Income vs Expense from 0.14.0.

### Fixed

- **Total and Average are solid while the months scroll under them** (#413).
  Pinned in 0.14.0, the two columns kept a see-through tint, so the passing
  month figures showed through and mixed with them.
- **The (?) explanations stay inside the window** (#412). A bubble opened
  rightwards from its button whatever room there was; beside the currency
  choices it ran off the right edge. It now moves left as far as it needs to,
  keeping 16px from each edge, and its arrow still points at the button. This
  is the shared control, so every (?) in the app benefits.

## 0.14.0 — 2026-11-09

**Reversible: lossy** — two migrations, applied in this order. *Go back to
0.13.1* under Updates restores the backup taken before the upgrade, and
everything written since goes with it; see *Going back after a successful
update* in `deploy/UPGRADING.md`.

- `3b6f0d2e9a41` — lossy: exchange rates (#396). Three new tables,
  `fx_rates` (fetched rates, shared by the instance), `fx_manual_rates` (a
  household's own) and `fx_fetches` (who fetched what), and four rate settings
  on each household, set to manual then ECB, stale after 7 days, monthly
  average, own rates shown. Rolling it back drops all of them: fetched rates
  can be fetched again, rates entered by hand are lost. Nothing in the ledger
  changes.
- `8e1c4a7f5d02` — lossy: forint (HUF) and New Taiwan dollar (TWD) amounts
  have two decimals, as ISO 4217 gives them, where the code had none. Every
  stored HUF and TWD transaction amount and statement balance is multiplied
  by 100, so each keeps its meaning; a ledger without such an account changes
  nothing. Rolling it back divides them again, rounding away any fillér or
  cents entered since. An undo of a HUF or TWD batch from before the upgrade
  puts back the old figure.

Reports can now give one total in the household's base currency, at exchange
rates the household chooses and fetches by hand: Net worth is the first
report built on them, and Income vs Expense gains *All, in* the base currency
and a Latest 12 months card. Income vs Expense also keeps its month headings
in view, with a month map to move across, and the rows behind a figure open
in Transactions.

### Added

- **Reports → Net worth** (#397): how much the household has, all accounts
  together, at each month end, and what moved it. Every account type counts;
  credit cards and other liabilities subtract by their own negative balance.
  - Filters for dates, bank, country, currency and accounts, kept in the
    address so a filtered view can be bookmarked; *Closed months only* (on by
    default) stops at the last month that has ended, and *Show closed
    accounts* puts closed ones back in the table.
  - A headline, a trend chart split by currency, country, bank or type, what
    changed from the start of the range to its end, where the money is held,
    every account with its change, and a section explaining how each figure
    on the page was put together.
  - With one currency in scope everything is exact. With several, each
    account is converted into the base currency at the household's rate on
    each date (#396), marked "≈", with the exchange-rate effect split out and
    the "Rates as of" line on top. A currency with no rate is left out of the
    total and named; with no rates at all, each currency's own figures are
    shown side by side and never added.
  - Balances for every point come from one query, however long the range.
  - The agent API has the same report, answered by the same function, at
    `GET …/reports/net-worth`.
- **Exchange rates, chosen per household (#396, phase 1).** A new page,
  *Household → Exchange rates*, is both the settings and the sync dashboard.
  The ledger still never converts; this is what reports will convert with.
  - **Where rates come from** is a chain: manual rates, then the European
    Central Bank's reference rates, by default. The household's own linked
    transfers can be added, off by default and with a warning. The stale
    limit and the rate used for monthly figures (monthly average, month-end,
    or each row's day) are settings too. Any member may change them; the
    page asks first, because past converted figures change, and History
    records it.
  - **Fetch now** is the only way rates arrive from outside: no schedule, no
    fetch on page load. One request to `data-api.ecb.europa.eu` carrying only
    currency codes and dates; it backfills from the earliest transaction the
    first time and from the last stored rate after. *Refetch a range*
    replaces a bad download. One fetch at a time per instance; a fetch
    interrupted by a restart is marked failed at the next start. Who fetched
    what is kept for 90 days.
  - **Rates entered by hand**, one at a time or from a `currency,date,rate`
    CSV file (all or none, with a dry run), for a day or a whole month,
    shown with their inverse. Edits and deletions are undone in History.
  - **The dashboard**: last fetch, rates as of, coverage, gaps and manual
    rates; one row per currency with its source, span, age and coverage of
    transaction dates; a month-by-month strip; the fetch history; the stored
    rates beside your own transfers' rates; and the currencies no source
    covers, including an account in a code ISO 4217 never assigned.
  - **"Rates as of"**, the line every converting page will carry, saying
    how old its rates are and when someone last fetched them. It is shown on
    the Exchange rates page and on Income vs Expense in the base currency.
  - **For programs**: `GET …/fx/rates` and `GET …/fx/status` on the agent
    API, read only. A key cannot fetch, enter rates or change the chain. The
    manifest's currency convention now reads that reports may convert
    through the household's chosen rates and say which.
  - `docs/CURRENCY-CONVERSION.md`, *How the tracker converts currencies*.
- **Income vs Expense in the base currency (#396, phase 2).** The currency
  toggle has one more choice, **All, in {base}**: every currency on one
  report, each row converted on its own at the household's chosen rate for
  its date (the monthly average by default) and only then added. Nothing
  converted is stored.
  - Every converted figure is marked "≈", the "Rates as of" line sits under
    the filters and links to the Exchange rates page, and a folded list
    names every rate used, sortable at its headings.
  - A row with no rate is left out of every figure and named under the
    table, with its months; it is never counted as zero or at 1.
  - The report keeps its sections, groups and reimbursement block. A
    repayment's surplus or shortfall is still worked out in the claim's own
    currency, then converted at the repayment's rate; a claim whose expenses
    are in another currency stays uncounted, and the report says so.
  - The rows behind a figure keep their own amount and currency, with the
    rate and the converted amount beside them, and add up to the figure.
    They open Transactions in every currency, not one.
  - The report opens on it once the household has a working chain: a rate
    for every currency it holds. Until then it opens per currency, as before.
  - **Latest 12 months**, a card on the Reports index: Income vs Expense
    over the twelve closed months -- the month in progress left out -- every
    currency in the base.
  - **For programs**: `in_base=true` instead of `currency` on
    `…/reports/income-expense`, for a person and an agent alike, with
    `converted`, `rate_source`, `rates_used`, `not_converted` and
    `rates_status` in the answer. Asking for both, or neither, is refused.

### Changed

- **Income vs Expense keeps its headings in view and has a way across**
  (#401). The month headings now stay at the top of the page as you scroll
  down a long report; before, they scrolled away with it.
  - A month map travels with them: every month in the range, each with its
    net as a small bar, and an outline over the months on screen. Drag the
    outline, click a month, use the arrows or the arrow keys. It replaces the
    scrollbar that sat under the last row.
  - Total and Average stay pinned at the right while the months scroll, on
    anything wider than a phone.
  - A long report opens on its latest months.
- **The rows behind a figure open in Transactions** (#401). The list a
  figure opens is twice as wide, with a Category column. Click a
  transaction and Transactions opens in a new tab, filtered the way the
  figure was -- its category or group, its month, the report's currency and
  accounts -- with that transaction highlighted and its panel open. The
  report stays where it was.

### Fixed

- **Forint and New Taiwan dollar amounts have two decimals,** as ISO 4217
  gives them; the code had zero. Stored figures are rescaled by the
  migration above, and a test now holds the exponent table to ISO 4217.

## 0.13.1 — 2026-11-09

**Reversible: none** — no migration in this release. To go back to
`0.13.0`, use *Go back to 0.13.0* under Updates, or follow *Going back after
a successful update* in `deploy/UPGRADING.md`. From a checkout, check out
`v0.13.0` and restart.

Income vs Expense now counts what a work repayment came to beyond or short of
the expenses linked to it, and a folded category group shows its months.

### Changed

- **Income vs Expense counts what a work repayment differs by.** Each
  repayment in the Reimbursement category is compared with the work expenses
  linked to it. What it came to beyond them is income, on a *Reimbursement
  surplus* row in the repayment's month: 200 spent and 300 paid back is 100
  of income. What it fell short is an expense, on a *Reimbursement
  shortfall* row. The rest stays set apart as before.
  - The Work reimbursements block gains *Difference, counted above* and
    *Not matched to an expense*: a repayment linked to no expense states no
    difference until it is linked.
  - A claim whose expenses are in another currency states none either, and
    the report says how many there are.
  - Every new figure opens to the repayment and the expenses it covered,
    which add up to it.
  - The agent's report and manifest carry the same rows.
- **A folded category group reads as one line of the report.** Its heading
  shows the group's total for each month, its Total and its Average, and no
  longer says how many categories it folded away; a screen reader still
  hears the count.

## 0.13.0 — 2026-11-09

**Reversible: lossy** — two migrations, applied in this order.

- `a7e3c1d95b20` — lossy: a category group and a category can carry a role,
  Income or Reimbursement (#372), and the migration marks a group called
  `Income` and a category called `Reimbursement` or `Reimbursements`. Rolling
  it back drops both columns, so which group is Income and which category is
  Reimbursement, as moved on Categories, is forgotten. No transaction changes.
- `d2b8e6f41c07` — lossy: an agent key can be allowed to edit categories
  (#366), off for every existing key. Rolling it back takes the permission
  away from the keys that had it; they go back to categorising only. Nothing
  in the ledger changes.

The updater writes update requests up to protocol 2 for going back, so update
the updater along with the app; a 0.12 updater still takes every other request.

Fixes and the Register first. Income vs Expense decides a row's side by its
category group and gives work reimbursements their own block. The Register's
search takes AND, OR, phrases and exclusions, and an open page refreshes when
someone else changes the ledger. The owner can go back to the previous version
from the browser. Every dependency moved up, closing every Dependabot alert
that had a fix.

### Added

- **An open page notices changes made elsewhere and refreshes itself.**
  When the other member categorises rows, an agent commits an import, or
  you edit in another tab, the page on screen refetches in the background
  within about twenty seconds, keeping its scroll, the register's place and
  anything half-typed, and says *Updated just now* for a moment. It asks one
  small question of the household's audit log
  (`GET /households/{id}/changes/latest`), only while the tab is visible,
  less often while nothing changes (up to every two minutes), and the
  question writes nothing -- not even the session's last-seen time, so an
  idle tab does not keep a session alive. If the transaction open in the
  register's panel changed underneath unsaved edits, the panel says so and
  saves nothing until you choose *Show the new version* or *Keep my
  changes*. (#369)

- **A release uploads the Mac App Store build by itself.** Tagging a
  version now builds the store app, and once the release is public signs
  it, packages it and uploads it to App Store Connect, then waits until
  Apple has accepted it. Only a release tag uploads; submitting the build
  for review stays a person's step. The signing secrets are held in a
  separate `app-store` environment that only release tags can reach. (#351)
- **The Register's search takes AND, OR, phrases and exclusions.** Several
  words must all match, each in whichever field it is in -- payee Lidl,
  memo "birthday" -- where the box used to look for the whole text as one
  phrase; `OR` or `|` between two terms finds either, `"quotes"` keep a
  phrase together, and `-word` leaves out the rows that mention it. `%` and
  `_` stay literal in every form, and a stray `OR` or an unclosed quote is
  read as text rather than refused. Parsed on the server, so the agent's
  register read and summaries take the same language, and the manifest and
  `agent/README.md` describe it. A search that worked before finds at least
  what it found. (#367)
- **An agent can add a category, and delete one nothing uses, when its key
  allows it.** `POST …/categories` adds one in a group named by id or by name
  (making the group when there is none), and `POST
  …/categories/{id}/delete` deletes a category no row carries; one that is
  carried is refused and stays, since archiving it is a person's. Both go
  through the Categories screen's own service, one History entry each with
  the key named, and Undo takes them back. They need a new permission,
  *Let it add categories, and delete one nothing uses*, chosen when the key
  is made and shown in the key list and the manifest — `write` alone does
  not carry it. The MCP sample has a tool for each. Migration
  `d2b8e6f41c07` adds the permission, off for every existing key.
  **Reversible: lossy** -- downgrading takes the permission away from the
  keys that had it; nothing in the ledger changes. (#366)
- **Go back to the previous version from the browser.** After a successful
  update, *Updates* offers *Go back to X.Y.Z*: one step, to the release the
  last update came from, while its backup is one of the newest five. The
  confirmation counts what would be lost, the changes since the update's
  backup in each household, and says what happens to passkeys registered
  since; it asks for the version typed, a recovery code saved, and your
  password and a code. The updater checks the previous image and the backup
  verify before it stops anything, restores the backup with the previous
  image, and starts the previous version from the configuration it kept
  after the update. The app now writes update requests up to protocol 2,
  which adds going back; an updater of 0.12 or older takes every other
  request as before. (Part of #50, #173)

### Security

- **Every dependency moved up, and every open Dependabot alert with a fix
  is closed.** Python: Pillow 13.0.0, certifi 2026.10.23, pyasn1 0.6.5,
  dnspython 2.9.1, FastAPI 0.162, Starlette 1.10, SQLAlchemy 2.1.6, Pydantic
  2.14, sigstore 4.5.1 and the rest of the weekly groups; the dev tools uv
  0.13.6, filelock 4.2.6 and setuptools 84.2.1. Client and desktop: Lingui
  6.11, Babel 8.0.10, Vite 8.3, Vitest 5.0; the desktop shell Electron
  44.10.1 (45 below) with undici and fast-uri patched underneath. Every version is at
  least seven days old, the same cooldown Dependabot keeps. The ten
  Dependabot pull requests are replaced by this one: their lock files did
  not match `make lock`. (#373)
- **The GitHub Actions move up too**, all still pinned to a commit.
- **The desktop shell moves to Electron 45.2.1** (#384), and the tailnet
  sidecar's Tailscale image to v1.104.4 (#383). Both came from Dependabot
  after the round above. Its `@rolldown/plugin-babel` 0.3.0 bumps (#385,
  #386) are not taken: Lingui 6.11's Vite plugin accepts only 0.1 and 0.2.
- **The desktop build tools no longer carry a vulnerable minimatch**
  (GHSA-g3hv-75wg-m249, Dependabot alert 245). electron-builder 26.18 still
  asks for minimatch 9 and 10, so an npm override lifts just the copies in
  the vulnerable range to 11.0.1; the 3.x and 5.x copies other tools need
  stay. Build time only: nothing in the app or the installers runs it.

### Changed

- **Every workflow installs with `python -m pip`.** On Windows a bare
  `pip install` refuses to replace pip itself, and the dev lock pins pip
  (pip-audit needs it), so the Windows pytest leg failed whenever the
  runner's pip and the pin differed.
- **Dependabot also watches `deploy/tailnet/compose.yaml`**, so the pinned
  Tailscale sidecar tag moves like everything else. (Part of #99)
- **Income vs Expense puts a row on a side by its category group, not its
  sign, and sets work reimbursements apart.** The group marked Income is
  income; every other category, and Uncategorised, is an expense line where
  refunds and charges net per month, with a subtotal per group, largest
  spend first. Rows in the category marked Reimbursement, flagged expenses
  already repaid, and flagged ones still waiting are three lines in a
  *Work reimbursements* block under Net, for information only and counted
  in neither income, expenses nor net; a payment in any other category (a
  salary that also repaid a claim) stays where its category puts it.
  Headline figures sit above the table, and Total and Average stay pinned on
  the right on wide screens. Which group is Income and which category is
  Reimbursement are shown and moved on Categories, and the agent manifest
  lists them. Migration `a7e3c1d95b20` adds the two markers and sets them on
  a group called `Income` and a category called `Reimbursement(s)`. A new
  household's starter tree now has a *Reimbursements* category in Income,
  already marked, so the block works from the first day.
  **Reversible: lossy** -- downgrading forgets which group and category
  carry the markers; no transaction changes. (#372)

### Fixed

- **Select none in a category filter means none.** On the Register it
  used to leave *Needs a category* ticked, so the register showed the
  uncategorised rows and switched to oldest first; it now clears that
  tick too and shows the "nothing ticked" notice, and Select all ticks
  it again so the filter reads *All categories*. The Income vs Expense
  report's *Uncategorised* tick follows the same buttons. (#371)
- **The Import screen names each account with its bank.** *Into which
  account* lists an account as `Current | Harbour Bank (EUR)` rather than
  `Current (EUR)`, so two accounts with similar names at two banks can be
  told apart; an account with no bank set reads as before. (#365)
- **An update on rootless Podman goes on when the app is started by hand
  as it stops.** Podman answered that stop with "container state improper"
  and the update ended as *Not started: the app could not be stopped*. The
  updater now waits a moment, looks again, and stops the app once more if
  it is running; a stop refused a second time is still *Not started*, with
  the app back as it was. (#344)
- **An update refused for want of disk says how much to free.** It read
  "Needs about 0.9 GB free, there is 0.9 GB" when the shortfall was a few
  megabytes. The need is now rounded up and the free space down, the
  megabytes to free are named, and so is what the need is made of: the new
  images, two copies of the database and the margin. It offers deleting
  older update backups only when there are more than the five that are
  kept, and says how much they hold. The refusal links to a new section,
  *Freeing disk for an update*, in `deploy/TROUBLESHOOTING.md`. (#330)
- **Showing one currency and sorting by its amount no longer empties the
  Register.** The currency toggle used to hide rows in the browser after a
  page of 500 had arrived, and the amount sort puts one currency's rows
  before the other's, so the first page could hold none of the currency
  shown. The register now asks the server for the currencies shown
  (`currency=`, repeatable, on `GET /households/{id}/transactions`), so the
  pages, the count and the *Needs a category* badge are about the rows on
  screen, and the reply's `hidden_by_currency` says how many the toggle
  left out. (#370)

## 0.12.0 — 2026-10-15

**Reversible: none** — no migration in this release. To go back to
`0.11.1`, follow *Going back after a successful update* in
`deploy/UPGRADING.md`. From a checkout, check out `v0.11.1` and restart.

The desktop app takes the name it is listed under on the Mac App Store and the
Microsoft Store, Household Spend Tracker, and can be built, signed and
packaged for the Mac App Store. Nothing a server's users see changes.

### Added

- **A Mac App Store build to upload.** `scripts.desktop_build store` builds
  the app for distribution, `desktop/scripts/package-mas.sh` wraps the
  store-signed app in the installer package the store takes and checks both
  signatures, and the desktop README has the steps through to the upload.
  (#63)

### Fixed

- **A write just after the app starts is no longer refused as "ledger
  busy".** The tidy-up that runs at every start compacts the ledger's log,
  and when somebody was reading at that moment it waited for them, holding up
  every change behind it, for up to five seconds. It no longer waits: a
  compaction that meets a reader finishes on the next tidy-up. (#349)

### Changed

- **The desktop app is called Household Spend Tracker**, the name it is
  listed under on the Mac App Store and the Microsoft Store: the window, the
  menus, the dialogs, and the headings and sentences of the app inside it. The
  server and the web app are still Spend Tracker. The ledger stays where it
  was, so an install from before the rename opens the same ledger. (#346)

## 0.11.1 — 2026-10-14

**Reversible: none** — no migration in this release. To go back to
`0.11.0`, follow *Going back after a successful update* in
`deploy/UPGRADING.md`. From a checkout, check out `v0.11.0` and restart.

The fixes from a review of 0.11.0. Two change figures a household sees: a
split statement line could be imported a second time, and merging the
"Opening balance" payee put opening balances into the income report. The
rest harden the server and the self-updater, and tidy four things on screen.

### Fixed

- **A split statement line is not imported twice.** Splitting an imported
  row gave the parts none of the line's identity, so sending an overlapping
  statement again brought the split amount in a second time and moved the
  balance. Every part now keeps the line's key, and the import skips it.
  (#331)
- **"Opening balance" and the transfer payee cannot be merged.** Merging
  "Opening balance" into another payee made every account's opening balance
  count as income in the reports, and merging a payee into it hid that
  payee's money as opening balances. Both are refused now; renaming either
  is still allowed. (#332)
- **Unlinking a transfer names each row's payee through your payee
  rules.** It made a new payee spelled exactly as the bank wrote it, so a
  rule mapping a card descriptor to "Mercadona" was ignored and the payee
  list gained a duplicate. (#333)
- **An unexpected server error carries the security headers.** A 500
  nothing else handled was answered outside the middleware that sets them,
  so it went out with no content policy or framing protection. And an
  address with an encoded NUL in it is the app's page, not a 500. (#336)
- **Large uploads are read only for somebody signed in.** The receipt,
  statement and agent batch endpoints accepted bodies of up to 32 MB from
  anyone, and read them in full before saying "sign in first". Without a
  live session or agent key they now take the ordinary 1 MB, and the
  refusal says what would raise it. (#337)
- **Resetting a password with a recovery code takes as long for an
  unknown address as for a real one.** It answered both alike but did no
  work for an address with no account, so the time taken said which
  addresses were registered. This route is only offered by the desktop
  app. (#338)
- **Rejoining the app to a replaced network sidecar no longer risks
  losing the app.** The updater removed the app before creating its
  replacement, so an engine that refused the create left no app running.
  It now sets the old one aside and puts it back if the create fails.
  (#335)
- **The import queue shows when a file was staged in your own time
  zone.** It showed the server's UTC time as if it were local, two hours
  early in Madrid in summer, and disagreed with History. (#339)
- **An update that has not come back after half an hour is checked once
  a minute, not every three seconds.** The panel kept asking every three
  seconds for as long as the tab stayed open. It still notices the app
  coming back. (#340)
- **The authenticator's enrolment link is shown only when it is one.**
  The Profile screen put whatever link the server sent into the page; it
  now offers it only for an `otpauth://` address and otherwise shows the
  secret alone. Nothing sends anything else today. (#342)
- **The register no longer skips a row when somebody else deletes one
  while you scroll.** The next 500 rows were asked for by position, so a
  row deleted further up between two loads moved the boundary and one row
  was on neither page. Each page now reaches back over the last rows in
  hand, and the register starts again from the top if more went than
  that. (#341)

### Security

- **The updater is held to its own installation, whatever its shared files
  say.** The app and the updater share a volume by design, and a
  compromised app could have written an update journal that pointed the
  updater at another installation's ledger on the same machine, or at the
  updater's own container. A container the updater creates may now mount
  only this project's own volumes, never a volume with its own driver
  settings; the updater never removes or stops its own container except
  when handing over; it reads at most 4 MB of any file it shares with the
  app; and a resumed update checks the new image's signature again before
  it runs it. `SECURITY.md` now says what a compromised app can still do.
  (#334)

## 0.11.0 — 2026-10-14

**Reversible: none** — no migration in this release. To go back to
`0.10.1`, follow *Going back after a successful update* in
`deploy/UPGRADING.md`. From a checkout, check out `v0.10.1` and restart.

The desktop app, built and tested; not yet in the stores. The same backend and
client now also run as a desktop app for the Mac App Store and the Microsoft
Store (#49). This release carries its core, its Electron shell and its builds,
tested on macOS and Windows 11. Store submission is a later release (#63).

On a server, two things are new:
- `GET /api/capabilities`, which says what this deployment offers;
- the ledger is folded back into one file when the app stops.

The YNAB import shows that it is still working, and four tests that failed now
and then, mostly on Windows, no longer do.

### Added

- **A slow step says it is still going.** The YNAB import's four steps show
  a banner with a spinner, and after a few seconds the time so far and "keep
  this window open", where they showed a grey line. A large budget takes
  minutes, and looked stuck. (Found testing the desktop app, #62)
- **The desktop app has a right-click menu**: Cut, Copy, Paste and Select all
  in a field, Copy for a selection, Copy link on a link, and spelling
  suggestions, in the window's language. Electron shows none unless the app
  builds one. (Found testing the desktop app, #62)

- **The desktop app.** `desktop/` is the Electron shell for the Mac App
  Store (Apple Silicon) and the Microsoft Store (Windows 11 x64): one window on
  `app://localhost`, every request forwarded to the frozen backend, no port
  opened. It shows "Opening your ledger…" while the backend starts and
  "Upgrading your ledger…" while it migrates, and a dialog for a ledger a
  newer version wrote, an upgrade that cannot be undone (asked first), or one
  that failed. A second launch focuses the first window; closing it quits.
  The File menu backs up now, restores from a backup, chooses the backups
  folder and shows it and the ledger's. A backup is a bare `.sqlite3` in a
  folder the person can see (`Documents/Spend Tracker Backups` on Windows, a
  folder chosen once on a Mac), made on demand, on the first launch of each
  day and on quit after changes; the folder keeps all of the newest day's,
  the newest of each of 30 days and of 12 months, and never overwrites one.
  Restore backs the ledger up first and asks for the password again. The
  shell's menus and dialogs are Lingui messages in the client's catalogs and
  follow the window's language, and money and dates follow the operating
  system's regional format. `python -m scripts.desktop_build mac|mas|win`
  builds it, `requirements-desktop.txt` is the hashed lock it freezes from,
  and CI's `desktop-app` job builds both, drives the packaged app end to end in
  English and the pseudo-locale, and opens the last release's ledger with the
  new backend, counting every table before and after. (#61, #62)
- **The app folds the WAL back into the ledger when it stops,** so a stopped
  ledger is one file. (#62)
- **A desktop ledger that arrived without its `secret.key` is upgraded
  anyway.** The key is made before the backup that precedes an upgrade, and a
  backup that cannot be made stops the start with its reason, unmigrated,
  instead of ending the backend. (Found on Windows, #61)

- **The backend can be served over stdin and stdout, for the desktop app.**
  `python -m app.desktop.stdio_adapter` runs the desktop start -- the ledger
  held, brought up to date, or a reason not to -- tells the shell how it went,
  and then serves every request the shell forwards, with no network at all.
  It refuses to start outside the desktop profile or without UTF-8 mode, and
  stops when stdin closes. `desktop/backend.spec` freezes it with PyInstaller
  (one folder; the data files, migrations and native libraries the analysis
  cannot see named in it; UTF-8 mode built in, since a frozen interpreter
  ignores `PYTHONUTF8`), and `desktop/smoke_backend.py` checks a frozen build.
  A frozen build reads its commit from its stamp and never starts `git`, and
  the schema check finds the migrations without `alembic.ini`. (#319)
- **The ledger is held by the process using it.** The app takes an
  operating-system lock on `.lock` in the data directory while it runs, and
  the upgrade drill, restore and reset take it before they touch the ledger,
  so they now also refuse a running app they could not see by its port -- a
  second container on the same volume, or the desktop app, which has none.
  The lock is released by the operating system when a process ends, however
  it ends. The drill also migrates in its own process now rather than through
  `python -m alembic`, which a frozen desktop build would have relaunched
  itself for; its output and `--report` are as before. For the desktop app,
  `app/desktop/launch.py` brings a ledger up to date before the app opens it:
  it holds the ledger, refuses one a newer version wrote, asks before a step
  that cannot be undone, backs up, migrates, and counts the rows again. (#318)
- **On the desktop profile, a password opens the app and one recovery code
  replaces a forgotten one.** Setup asks for no token -- only the app itself
  can reach it -- and enrols no authenticator: you, then a single recovery
  code to keep. Sign-in is the password; a step-up, and making a new recovery
  code, take the password alone. *Forgot your password?* takes the recovery
  code and a new password, spends the code, ends every other session, and
  shows the code that replaces it (`POST /api/session/recover`, desktop
  only). The authenticator screens and routes, passkeys, and the Backups
  option to include `secret.key` -- which protects only authenticators --
  are not there. Which applies is decided by the profile, never by an empty
  authenticator, which keeps meaning "cleared by a reset". **Nothing changes
  on a server.** (#320)
- **One setting says how the app is deployed, and what it offers there.**
  `SPENDTRACKER_PROFILE` is `server` -- the default, and everything this app
  has been until now -- or `desktop`, for the desktop app to come (#49). The
  desktop profile leaves out what needs a network, a second device or a second
  person: `/snap`, the agent API and agent keys, `/llms.txt`, invitations,
  account resets, the self-updater and `/db`. Their routes are not mounted, so
  they answer as paths that do not exist; the client reads the new
  `GET /api/capabilities` at startup and hides them. The profile also refuses
  `SPENDTRACKER_PUBLIC_URL`, `SPENDTRACKER_RP_ID` and any allowed host but
  `localhost` at boot, and sends no HSTS. **Nothing changes on a server.**
  (#316)

- **The test suite also runs on macOS and Windows** in CI, for changes to the
  backend, the statement readers, the scripts, the migrations or the tests
  (#315). Ruff now refuses a `print` in the app itself (T20), and a test boots
  the whole app -- import, startup, first-boot setup, requests, with and
  without `SPENDTRACKER_ECHO_SQL` -- and asserts nothing reached standard
  output.

### Changed

- **Importing the app writes nothing to disk.** `secret.key` used to be made
  when the settings were read, and the data directory when the database
  module was imported -- so any import, a script's or a test's, could leave
  an empty data directory or a fresh key behind. The key is now made the
  first time it is needed (the server's startup asks, so a running instance
  always has one) and the directory just before the first connection. Every
  file the app keeps is named in one module, `app/paths.py`. Under the
  desktop profile the data directory must be named, and is refused inside a
  folder iCloud, OneDrive, Dropbox or Google Drive syncs, where SQLite's
  three files cannot be kept together. (#317)
- **`SPENDTRACKER_ECHO_SQL` writes to standard error, not standard output.**
  It showed the statements run before logging is configured by way of
  SQLAlchemy's `echo`, whose handler writes to standard output -- which the
  desktop build will use to talk to its shell, so one statement there is a
  corrupt message. It now attaches a standard-error handler for the same
  window. Handing over to the logging style at startup also resets that
  logger's level, which would otherwise have kept every statement flowing
  into `sql.log` at a style that never asked for it. (#315)

### Fixed

- **An update waits a moment for a ledger that is being let go.** The upgrade
  drill tries for up to a minute to take the ledger's lock before refusing.
  A previous version started by hand during an update is stopped by the
  updater, and its lock goes a moment after the stop; a drill that tried
  once in that moment rolled the whole update back. (Found by the
  self-update test on rootless Podman, #318)

- **The code the desktop app will run no longer assumes Linux.** Two
  `os.open` flags and `os.fchmod`, which Windows lacks (`fchmod` until Python
  3.13), are now guarded, and the startup check for files other users can
  read no longer names every file in the data directory on Windows, where
  permission bits do not say who can read a file. (#315)
- **Found by running the suite on Windows 11** (#315):
  - **The register's running balance and its pages no longer depend on two
    rows having different creation times.** After the date, the register
    broke ties by when each row was created -- which is not unique: rows
    written within one tick of the clock share it (on Windows a tick is
    about 15 ms, so most of an import did). The running balance then summed
    those rows in whatever order they came, so the newest row could show the
    wrong balance, and a page boundary between them could skip or repeat a
    row. Every register order now ends with the row's id, and the balance
    follows the same order.
  - **A log file is never overwritten when two rotations fall in the same
    second.** The second used to take the first one's name -- replacing that
    file on macOS and Linux, and failing on Windows. It now gets a counter
    after the stamp, and pruning orders by stamp and counter.
  - **Windows reports its memory**, so SQLite's cache is sized there as
    elsewhere rather than as for an unknown host.
  - Tests that restored a ledger under their own running app stop it first,
    as an operator does: Windows cannot rename a file that is still open.
    Tests of what runs only in the Linux container are marked so, in one
    place in `tests/conftest.py`.
- **Every SQLite connection the app opens on the ledger or a backup is now
  closed when it is done.** Python's `with sqlite3.connect(...)` commits but
  leaves the connection open until the garbage collector reaches it, and
  thirteen places used it -- the key check at startup, Back up now, the
  backup and upgrade scripts among them. On macOS a ledger renamed under one
  could not be opened again ("disk I/O error"), which is what made the reset
  test fail now and then (#108) and every time under coverage; on Windows an
  open handle stops the rename that restore, reset and an upgrade make. A
  test now refuses the pattern. (#315)

## 0.10.1 — 2026-10-09

**Reversible: none** — no migration in this release. To go back to
`0.10.0`, follow *Going back after a successful update* in
`deploy/UPGRADING.md`. From a checkout, check out `v0.10.0` and restart.

Fixes from the self-update test matrix: the launcher picks the install that
is running when both Docker and Podman hold one, the updater rejoins the app
after a Tailscale sidecar restart, an update's outcome names the version it
went to, the updater logs what it does, and an update is no longer refused as
"ledger busy". The zip's README explains the first-run warning, and the tests
that failed now and then no longer do.

### Changed

- **The release zip's README explains the first-run warning where you
  double-click.** Step 3 now says that macOS or Windows stops the launcher the
  first time, and what to press. On macOS the launcher starts by itself after
  *Open Anyway*; the README used to say to double-click it again. It also no
  longer calls the Windows launcher untested: it has run with Docker Desktop on
  Windows 11, and only Podman on Windows is still untried. (#170)

### Fixed

- **With Spend Tracker in both Docker and Podman, the launcher uses the one
  that is running.** It used to take Docker's whenever both held an install,
  so a stopped, older install in Docker Desktop was started while the one in
  a Podman machine was running: the launcher replaced the Docker install's
  updater, then failed on the port the running one held, and left a
  half-started stack behind. Now the install whose app is running wins. When
  both hold one and neither runs, the launcher says which release each
  ledger is at and when each was last started, and starts the newer; at the
  same release it stops and asks the owner to remove the one they no longer
  use, which the zip's README.txt now explains. Before it changes anything,
  it checks that nothing else holds port 8848 and, if something does, says
  what -- the other engine's Spend Tracker, or another program -- and
  changes nothing. A failed start names that cause too, rather than "the
  lines above say why" (#300).
- **A restart of the Tailscale sidecar no longer leaves the app unreachable.**
  The sidecar's restart gave it a new network namespace while the app stayed
  in the old, empty one, and nothing restarted the app. In the sidecar layout
  only, the idle updater now checks every 45 seconds whether the sidecar has
  started since the app did; if so it restarts the app (or recreates it, when
  the sidecar was replaced by a new container) so it joins the sidecar's
  network again, and records it in the update history. At most three times in
  an hour; after that, or when a repair fails, the Updates screen says so and
  names `docker compose up -d --force-recreate app` (#275).
- **An update's outcome names the version it updated to.** The Updates
  section said "Updated to" the version running now, so after going back to
  the previous release by hand it named that one. The outcome now carries
  the release the update went to, from the updater's record, and an older
  record that does not name it shows the updater's own sentence. A
  rolled-back update no longer says it "failed at 5", the updater's number
  for the step, but where in words: "failed while backing up and migrating
  the ledger". (#260)
- **The updater says what it is doing in its log.** `docker compose logs
  updater` was empty in normal operation; the only trace of a failed update
  was a traceback. It now prints one line per request it takes, per step of
  a prepare, an update or a rollback it starts and ends, per step of a
  handover to a new updater and its outcome, and per request finished: the
  request's id, the step, the sentence the screen shows and the time since
  the request was taken. No token, recovery-code hash or image digest is
  printed whole. (#278)
- **The update confirmation follows the updater's own rules.** It said the
  update changes the ledger's schema even when it also said no migrations
  would run; that is now said only when one does. Its Updater row said the
  release's updater takes over before anything is stopped in every case. It
  now follows the rule the updater uses: the same image stays as it is, a
  newer release's updater goes first, a running updater newer than the
  release's stays, and a rebuild at the same version takes over once the
  update has finished. A release that brings an earlier one's changes with
  it no longer says it "also installs" what it "skips over". (#277)
- **An update, or any act that asks for the password and code again, is no
  longer refused as "ledger busy" after a minute on its form.** The first
  request after a minute's pause records that the browser's session is still
  in use, and it wrote that on the request's own transaction. The step-up
  check then wrote on a connection of its own and waited for the lock the
  same request held, until SQLite gave up: the owner was told the ledger was
  busy with another change when nobody else was there. The session is now
  recorded on its own short transaction, committed at once. A request
  refused as "ledger busy" is also logged now, at WARNING, with its method
  and path. (#273)
- **A fresh install no longer warns about its own `.keep` file.** The first
  start of every new install logged that `/var/lib/spend-tracker/.keep` could
  be read by other users and told the owner to `chmod` it, in a container
  with no shell to do it in. The image now makes the file 0600, and an empty
  `.keep` is left out of the check, so a volume made by an older image stops
  warning too. Anything else in the data directory that others can read is
  still named. (#279)

- **The tests that failed now and then no longer do.** Each one waited on
  the wrong thing: a report test matched digits a random id can hold, the
  statement-limit budgets counted wall-clock seconds a busy machine spends
  waiting, the reset tests moved the ledger with the app still running, the
  traversal test skipped in CI and raced another worker's stand-in client,
  four end-to-end specs counted rows before they arrived, and the client
  suite had a one-second wait deadline that a busy machine ran past. Tests
  only, apart from `SPENDTRACKER_CLIENT_DIST`, which moves where the app
  looks for the built client and is set only by the tests. (#108, #292,
  #296, #297, #304, #305)
- **The self-update check of a handover whose successor fails no longer
  fails now and then on Podman.** Release A's updater is started by tag with
  nothing pinned, so it cannot tell which of its image's two digests is the
  release's index, and writes the one Podman lists first, in either order.
  The check wanted the index; it now accepts either of A's digests, and
  asks instead that the heartbeat, the lock, the journal and the pin all
  name the same one. Tests only. (#309)

## 0.10.0 — 2026-10-09

**Reversible: lossy** — one migration.

- `c4d9e2a7b318` — lossy: adds the `translation_suggestions` table (#272).
  Rolling it back drops every stored suggested wording, so export them first;
  nothing in the ledger changes.

Localisation is finished in code: History, sign-in, imports and the last
refusals now carry codes and structure a screen in another language can word
from its own catalog, and a new household can be seeded in its own language.
The three languages, Português, Español and Svenska, stay hidden: the
household reviews the drafts in the app through an owner-only review mode,
off by default and per device, and English stays the default everywhere.

### Added

- **The household reviews the draft translations in the app.** An owner can
  turn on *Review translations on this device* in Application management;
  Profile's language picker then offers Português, Español and Svenska as
  previews, machine translated and under review, and a *Suggest a better
  wording* button finds any message by its words and keeps the owner's
  better wording, with the English and the translator's note beside it.
  Suggestions are listed, downloaded as a `.po` patch or JSON, and applied
  to the catalogs with `scripts/apply_translation_suggestions.py`, which also
  reports how much of each language is reviewed (0% today). Off by default
  and per device: nobody else is offered the languages, English stays the
  default everywhere, and the routes answer only a household's owners.
  New table `translation_suggestions` (migration `c4d9e2a7b318`; rolling
  it back is lossy -- it drops every suggested wording, so export them
  first; nothing in the ledger changes). (#272)

### Changed

- **A new household can be seeded in its own language.** Creating a
  household, from the first-household form, Admin or *Add the defaults* on
  Categories, takes the device's language when that language is served, and
  seeds the category tree and the "Opening balance" payee in it. Only
  reviewed translations are seeded (`app/seed_catalog.json`, written from the
  catalogs by `scripts/seed_catalog.py`); a draft never is, so until a
  language ships every household is seeded in English exactly as before. The
  names are ordinary names, and no language is stored on the household. (#268)
- **History's sentences go out as structure too.** Beside every sentence it
  has always sent -- a batch's detail, the undo lines, a changed row's
  summary, a row's own history -- History now sends a `*_phrase`: a key and
  its raw values (money in minor units with its currency, ISO dates, enum
  values, names as stored), and each changed field's `was_value` and
  `now_value` beside its words. A screen in another language words them from
  its own catalog; English shows the server's sentences exactly as before,
  and the English is now rendered from the same structure, so the two cannot
  disagree. (#266)
- **Signing in and its refusals carry codes for translation.** Sign-in,
  step-up, recovery codes, passkeys, invitations, account resets, the setup
  wizard, keys for programs and the people screens now answer with a stable
  `code` and raw `params` beside the same English `detail`, and the
  password complaints say which complaint it was (too short, too common, the
  email address) with the length or list size as a number. The rate limit
  sends its wait in seconds as a number. English and agents' answers are
  unchanged. (#267)
- **Import refusals carry codes too.** A statement import, an accounts CSV,
  a One-time Import from YNAB (its file, its plan and YNAB's own answers) and
  an oversized upload refuse with a stable `code` and raw `params` -- when an
  earlier import was made as a timestamp, line numbers and limits as numbers,
  column names and currency codes as the file wrote them -- beside the same
  English `detail`. (#267)
- **What an import says about its lines and files carries codes.** Why a
  statement line was skipped, matched or flagged, what reading the file
  could not settle, a row of an accounts file that cannot be imported, and a
  One-time Import row that was not, now come with a code and raw params
  (`reason_code`/`reason_params`, `warning_codes`, `problem_codes`,
  `sentence_code`/`sentence_params`), and the Import, accounts-import and
  One-time Import screens word them in another language. They are read back
  from the sentences by `app/notices.py`, so nothing new is stored, no
  migration is needed, and a line staged before this upgrade reads as well
  as a new one. English and agents' answers are unchanged. (#267)
- **The last refusals carry codes, and so does "Uncategorised".** A request
  the schema refuses keeps pydantic's list in `detail` and adds one code,
  `request.invalid`, naming the fields as the API spells them; a cross-site
  write, a fresh instance's setup gate and a busy ledger carry theirs; a
  statement the library refuses whole is read back into one of
  `app/notices.py`'s codes, or a generic one. A report's and a breakdown's
  "Uncategorised" and "No payee" carry `name_code`, and the payee breakdown
  on Categories words "No payee" from it in another language. An agent's staging warnings have codes too, but
  an agent is still sent none. English and agents' answers are unchanged.
  (#267)

## 0.9.3 — 2026-10-09

**Reversible: none** — no migration in this release. To go back to
`0.9.2`, follow *Going back after a successful update* in
`deploy/UPGRADING.md`. From a checkout, check out `v0.9.2` and restart.

Two fixes to the updater: on Podman, 0.9.2's updater could not hand over
to a newer one, so the fixes it carried never reached a Podman install from
the browser; and a shutdown or sleep in the ten minutes after an update made
the previous updater take back over when the machine woke. Alongside them,
the screens' English is made consistent ahead of translation, counts read
"1 row", and the client's build no longer pulls in `braces`.

### Added

- **Every screen is checked in each draft language before review.** The
  end-to-end suite walks every screen in Brazilian Portuguese, Spanish and
  Swedish, on a desktop and on a phone, and fails on a message left in
  English, a placeholder shown as written, text cut off or pushing the page
  sideways, an amount not written the language's way, or a wrong `lang`. Only
  the test build can show the drafts; the languages stay hidden everywhere
  else. The walk found the Transfers screen and a few shared controls never
  prepared for translation, and Application management's places, log files
  and logging styles arriving in English from the server; all of them now
  translate, with English unchanged. On a phone, the Accounts screen's two
  buttons and a long screen title could push the page sideways in a longer
  language; they wrap now, and English, which fits, is laid out as before.
  (#271)

### Changed

- **One English word for each thing.** The headings that group accounts by type
  now say "Current accounts" and "Other debts", the plurals of the account
  types they group, rather than "Checking" and "Other liabilities"; and the
  report is "Income vs Expense" everywhere, in the import's reasons, the
  Transfers screen, the import guide and the agent's tool descriptions, where
  some said "Income v Expense". The glossary gains rows for the words the
  update screens use (updater, container engine, image, migration,
  downgrade, launcher, recovery page, release, version), and the update,
  application-management and backup screens' short messages carry translator
  notes. (#270)
- **The client's build tooling no longer installs `braces`**, which carries a
  high-severity advisory with no fixed release (GHSA-vfj7-8cjw-p6xm). It came
  in through micromatch under the translation tooling, which runs at build
  time only and never reached a browser; micromatch is now replaced by the
  two functions the tooling calls, so the dependency review allows no
  advisory at all. (#270)

### Fixed

- **English counts say "1 row", not "1 rows".** While the screens were being
  prepared for translation, a count kept its English exactly as it was, wrong
  plural included: "Try again in 1 seconds", "1 legs", "Its 1 row are left
  out", "1 transaction match the filters", and a few more like them on the
  Rules, Import, Household, Accounts and Register screens. Every English
  message with a count now has its singular, and the translations follow.
  (#269)
- **On Podman, the updater hands over to a newer one again.** Since 0.9.2 an
  updater has known itself by its image digest, and it took that digest from
  the last entry the engine listed. Podman lists two for a release's image:
  the multi-architecture digest the release publishes, and the digest of
  this machine's part of it. The new updater picked the second, decided it
  was not the image it had been started as, and refused to take over, so
  every handover on Podman failed with "failed its own check" and the
  updater stayed on the old version. An updater now counts every digest its
  image carries as its own, writes the published one wherever it can tell
  which that is, and the check, the "already the updater of" decision and
  the standby's checks all use the whole set. (#287)
- **Closing the laptop during the updater's standby no longer brings the
  old updater back.** For ten minutes after a handover the previous updater
  stays on standby, ready to take back over if the new one stops answering.
  A machine shut down or asleep in those minutes came back with the new
  updater's last heartbeat as old as the time it was off, and the standby
  read that as silence: within seconds of starting it stopped the healthy
  new updater, took back over and pinned the old one in `.env`. The standby
  now counts silence only from its own return, gives a new updater that is
  still starting up the same two minutes to come back, and does not count
  time the machine was off towards its ten minutes. (#288)

## 0.9.2 — 2026-10-09

**Reversible: none** — no migration in this release. To go back to
`0.9.1`, follow *Going back after a successful update* in
`deploy/UPGRADING.md`. From a checkout, check out `v0.9.1` and restart.

Fixes found by testing 0.9.1's updates from the browser on Docker Desktop
(macOS, Windows), rootless Podman and a Tailscale server: an update cut off
by a power cut now rolls back by itself, the updaters hand over cleanly, the
launcher uses the engine Spend Tracker is in, and the page opens on the
outcome after an update.

### Fixed

- **After an update, the page opens where the outcome is.** Once the app was
  back, the Updating panel reloaded the page, and the reload landed on
  Transactions, so whether the update worked, or was rolled back, was only
  seen by going back to Application management by hand. The page now opens
  on Application management, scrolled to its Updates section, where the
  outcome is. (#255)
- **A power cut during an update no longer leaves the updater restarting
  forever.** Cut off a second after the updater made its maintenance page and
  its drill, those two containers could come back without their files, and
  the container engine then refused to list any of the installation's
  containers. The updater stopped at that on every start -- hundreds of times
  -- with the app down and nothing to say why. It now finds itself anyway,
  removes its own two broken containers, and rolls the update back as after
  any interruption. If something else is broken, it says so on the Updates
  screen and in the update's progress, and tries again every so often instead
  of exiting; running the launcher again removes the updater's own broken
  containers, or names the one to remove. (#262)

- **The previous updater exits cleanly when its ten minutes of standby are
  up.** It asked the engine to stop its own container and then waited for the
  answer, which the engine gives only once the container has exited, so the
  updater could not see its own stop signal and was killed ten seconds later:
  every handover ended with the previous updater shown as Exited (137). It now
  asks without waiting and exits 0. (#257)

- **An update no longer hands the updater over to a copy of itself.** After
  *Update the updater only*, updating the app to the same release started a
  second updater from the same image, removed the previous updater that was
  still standing by, and recorded a takeover the confirmation had said would
  not happen. An updater is now known by its image digest: the one already
  running the target's image stays as it is, and says so in the record.
  (#258)

- **A `compose up` while the previous updater stands by no longer makes it
  crash.** When compose replaced the new updater with a container of another
  image, the replacement mistook itself for the previous updater and went
  quiet for minutes, and the previous updater then tried to take back over
  under a name that was in use, and died. The replacement now starts as the
  updater and keeps its heartbeat; the previous one records that it stood
  down, rather than a take-back that did not happen, and stops itself. A
  take-back the engine refuses ends the same way. (#259)

- **The launcher uses Podman when that is where Spend Tracker runs.** With
  both Docker and Podman on a computer, the launcher picked Docker whenever
  its command was installed, even with Docker Desktop stopped and a Podman
  machine running, and then asked for Docker to be started. It now uses the
  engine Spend Tracker is already installed in, or else the one that is
  running, and only when neither is running says which are installed and
  that one of them must be started. (#264)

## 0.9.1 — 2026-10-09

**Reversible: none** — no migration in this release. To go back to
`0.9.0`, follow *Going back after a successful update* in
`deploy/UPGRADING.md`: after an update from the browser, `.env` and
`pin/release.env` name the image, so `SPENDTRACKER_VERSION` alone no
longer moves it. From a checkout, check out `v0.9.0` and restart.

Three fixes to updates from the browser, found while testing 0.9.0 on real
engines.

### Fixed

- **Starting the previous app by hand during the drill no longer touches the
  ledger.** Between stopping the app and starting the new version, the
  stopped app could be started from Docker Desktop's or Podman Desktop's list
  and run the old version against the ledger while the update backed it up
  and migrated it. Before the drill starts, and every second while it runs,
  the updater now stops anything of the project that has the ledger mounted;
  if it cannot, the drill is not started, or is stopped, and the update rolls
  back. (#246)

- **An engine that stops answering is treated as one that went away.** A
  socket timeout escaped the updater's engine client as a plain error, so an
  update caught by it failed instead of waiting for the engine and resuming
  from its journal. (#247)

- **The release zip's launcher runs the compose that created your Spend
  Tracker.** With both docker-compose and podman-compose installed, `podman
  compose` hands the work to docker-compose, which refuses a stack
  podman-compose made. The launcher now reads which one made it from the
  containers' labels and tells Podman to use that one. (#247)

## 0.9.0 — 2026-10-09

**Reversible: none** — no migration in this release. To go back to
`0.8.0`, follow *Going back after a successful update* in
`deploy/UPGRADING.md`: after an update from the browser, `.env` and
`pin/release.env` name the image, so `SPENDTRACKER_VERSION` alone no
longer moves it. From a checkout, check out `v0.8.0` and restart.

**Updates from the browser.** A container install can now update itself from
Admin → Application → Updates: check for a release, see every skipped
release's notes and each migration's `Reversible:` line, confirm with your
password and code, and save a one-time recovery code. A small updater
container beside the app verifies the release's build attestation, takes a
verified backup after the app stops, migrates, checks the new version's
health, and rolls back to the backup and the previous version by itself if
anything fails; if even that fails, a recovery page opens in the browser
behind the recovery code. The updater replaces itself with each release's
updater, before the app stops when it is newer. It works on Docker Desktop
(macOS, Windows), Docker Engine (rootful and rootless) and Podman (rootful,
rootless, and Podman Desktop), with the Tailscale sidecar or without; a
release zip with double-click launchers installs it without a terminal.
Release images are now built for amd64 and arm64. Alongside it: Safari signs
in at `http://localhost`, and a fresh install no longer needs
`SPENDTRACKER_AUTO_MIGRATE=1` for its first start.

### Fixed

- **Starting the previous app by hand no longer spoils an update.** While an
  update runs, the stopped app is kept as `…-previous`; started from Docker
  Desktop's list, its `unless-stopped` policy kept it coming back and it
  held the port the new version needed, so the update rolled back. The
  updater now parks it with restart policy `no`, stops it once if it is in
  the way and starts the new version again, and gives it its own policy back
  if the update rolls back. The updater's engine client gains one call for
  this, which changes the app's restart policy and nothing else. (#169)

- **Stopping a container that ignores SIGTERM no longer crashes the
  updater.** The engine answers a stop only after the grace period and the
  kill, and the updater's socket gave up at the same 30 seconds, so it
  crashed and the update rolled back as interrupted. It now waits the grace
  period on top of its usual timeout. (#169)

- **The updater starts under rootless Podman.** Running as in-container root
  without capabilities, it tried to change the mode of the `update`
  volume's directory, which it does not own, and exited before its first
  heartbeat. It now leaves a directory that is already right alone. (#169)

- **Updates finish under rootless Podman.** The drill wrote its report
  readable by its own user only, and the updater -- root inside its
  container, without capabilities -- could not read it, so the apply stalled
  at the drill and the updater restarted over and over. The report is now
  written for the `update` volume's group, like every other file the app
  writes there. (#169)

- **On Podman 4 the new app keeps a healthcheck that can pass.** Podman 4's
  Docker-compatible API split the copied healthcheck command on every space,
  so the updated app was reported unhealthy for good. The updater now sends
  it in the form Podman 4 reads back unchanged. (#169)

- **Recreating the updater soon after an update no longer leaves two
  updaters running.** For ten minutes after it hands over, the previous
  updater stands by and takes back over if the new one stops. A `compose up`
  that recreates the updater (podman-compose always does), or the release
  zip's launcher replacing it, looked like the new one stopping. The standby
  now counts a container of the new updater's image as the new updater and
  allows twenty seconds for the replacement, and the launcher stops a
  standby before it replaces the updater. (#169)

- **The release zip's launcher replaces the updater under Podman.**
  podman-compose cannot replace a running container and said nothing, so a
  newer zip's launcher left the old updater running. The launcher now stops
  and removes the app and the updater before starting them again. (#169)

- **Updates work on a Podman that shares the host's IPC and UTS namespaces**
  by default (containers.conf, as in Podman's own image). The copy of the app
  and of the updater carried a shared-memory size and a hostname that such a
  Podman refuses in a create, so step 7 and the handover to the new updater
  failed; neither is carried beside a shared namespace any more. (#169)

- **Safari can sign in at `http://localhost`.** The cookies carried the
  `__Host-` prefix, which Safari refuses on plain-HTTP `localhost` while
  keeping an unprefixed `Secure` cookie, so the container on your own
  computer answered the sign-in, lost the cookie and showed the sign-in
  screen again, with nothing in any log. At `localhost`, `127.0.0.1` and
  `[::1]` the cookies are now named without the prefix and are still
  `Secure`; every other address, the tailnet included, keeps it. HSTS is no
  longer sent over plain HTTP to those three, where browsers ignore it.
  After upgrading, expect to sign in at `localhost` once more, code
  included, in any browser: the old names are no longer read there. (#196)

### Changed

- **A hundred more refusals carry a code for translation.** Transactions,
  transfers, splits and work expenses, payees and their naming rules,
  categories, money and the profile panel now answer with a stable `code`
  and raw `params` beside the same English `detail`, and the client has a
  catalog message for each. The English a person or an agent reads is
  unchanged, byte for byte, and agents still get no codes. (#57)

- **History says what kind of act, which field and which table as keys,**
  beside the English it always sent (`headline_key`, a field's `column`, a
  row's `table_key`), and a screen in another language words them from its
  own catalog. English shows the server's words exactly as before; the
  sentences themselves are still the server's. (#57)

- **A fresh install starts without `SPENDTRACKER_AUTO_MIGRATE=1`.** A first
  `docker compose up -d` against a new volume used to be refused until you
  passed the flag once from a terminal. A database with no tables at all --
  or none yet -- is now migrated on its first start, with one line in the log
  saying so, because there is nothing in it to lose. Every other mismatch is
  still refused, including a database with tables but no migration stamp and
  one stamped at a revision the code does not know. The flag keeps its
  default (off) and its meaning: a deliberate migration of an existing ledger,
  which `make upgrade` does with a backup first (#167).

- **The recovery code for an update is issued by `POST`**
  (`/api/admin/application/update/recovery-code`), not `GET`. Issuing one
  replaces the code held for the prepared update, so a cross-site `GET` could
  rotate it and make *Update* fail; as a `POST` it is behind the Origin check.
- **The updater's heartbeat sentence reaches the screen**: `GET
  /api/admin/application/update` carries `heartbeat.socket_sentence`.

- **Short messages carry a note for the translator.** Every message of one
  or two words, and any whose English alone is ambiguous, says in one line
  what it is -- a button, a column heading, a state, which sense of
  "Balance" -- through Lingui's own `comment`, so it reaches every
  language's catalog. "New" and the authenticator's "Set up" now have a
  context of their own, because they need different words in other
  languages. The rule is in `client/src/locales/README.md`, and the catalog
  tests refuse a bare short message. English is unchanged. (#228)

- **"Check the repository" reads published releases, not tags,** and returns
  every release newer than the running one, newest first, each with its
  notes: the release's CHANGELOG section where the release body leads with
  it, and an older release's body as it is. Drafts, prereleases and any tag
  that is not `vX.Y.Z` are never offered -- a tag can exist with no image
  behind it, as 0.3.1's did. Still one request, only when the button is
  pressed, saying nothing about the instance. (#165)

- **Every remaining screen's words are in the catalogs**, one screen per
  pull request: categories, payees, payee categorisation and the naming
  rules, the household page, Admin, reconciling and importing accounts,
  History and backups, application management, receipts, the reports and
  the one-time YNAB import. Each has a test that renders it in the `en-XA`
  pseudo-locale and finds no English left. The import guide is a document
  per language instead: until one is written for a language it shows the
  English one, marked as English, under a line saying so. `/snap` keeps
  its words in a small dictionary of its own, keyed by the language chosen
  on the device. Outside English the desktop menu grows to its widest item,
  up to 240px, and breaks a word too long for it rather than spilling past
  the edge. English is unchanged throughout. (#56)

- **The register, the transfer screens, Accounts and Import have their
  words in the catalogs**, each with a test that renders it in the `en-XA`
  pseudo-locale and finds no English left. English is unchanged. (#55)

- **Draft translations of every screen** in pt-BR, es-ES and sv-SE, kept as
  fuzzy drafts and never served until a native speaker has reviewed them
  (#58). Every catalog entry is valid ICU and keeps the English
  placeholders, and the drafts were re-checked against the translator
  notes. (#175, #176, #177)

- **The first screens' words are in the catalogs:** the shell and its menu,
  signing in, step-up, recovery codes, resetting a sign-in, the profile and
  passkeys, setting up the instance and accepting an invitation, plus the
  shared panel, hint and dialog furniture and the sign-in-changes notice.
  Sentences built from fragments are whole sentences now, one per case, so
  each can be translated as it is read. English is unchanged, and a test
  renders each of these screens in the `en-XA` pseudo-locale and finds no
  English left. (#54)

- **The client's words can come from translation catalogs** (Lingui 6,
  `client/src/locales/`). The menu, the sort headings' tooltip and the
  "try again in" wait are the first messages extracted; a refusal that
  carries a code shows the catalog's message in another language and the
  server's sentence in English, as before. English is the only language
  served and the language picker in Profile → Appearance stays hidden; the
  `en-XA` pseudo-locale is reachable for CI and development, and one
  Playwright pass runs in it at phone width. CI fails when the catalogs are
  behind the source. Nothing an English reader sees changes. (#53)

### Added

- **Spend Tracker on a computer of your own, without a terminal.** Every
  release now carries `spend-tracker-<version>-compose.zip`: install Docker
  Desktop or Podman Desktop, unzip, and double-click `Start Spend
  Tracker.command` (macOS), `start-spend-tracker.sh` (Linux) or `Start Spend
  Tracker.bat` (Windows -- shipped, not yet tested on a Windows machine). The
  zip's `compose.yaml` names the app and its updater by the digests the
  release pushed, with no `build:` and a 768m memory ceiling, and its `.env`
  sets `SPENDTRACKER_PUBLIC_URL=http://localhost:8848` so passkeys work at
  `localhost`. The launcher sets the container engine up -- the socket and
  its group, the updater's user under a rootless engine, `podman-restart`
  and lingering where Podman needs them -- starts both containers, waits for
  them to answer and opens the setup wizard. Run again, it is the restart
  and the repair: it keeps the release your ledger is at, and runs the
  newer of the installed updater and the zip's, never an older one. Built,
  checked, attested and attached by the release workflow before the release
  goes public. `deploy/DOCKER.md` has the first-open prompts of macOS and
  Windows. (#167)

- **Self-update: the maintenance page and browser recovery** (#163).
  While an update runs, whoever opens Spend Tracker sees only "Spend Tracker
  is being updated. It will be back in a few minutes." and `/api/health`
  answers 503: no version, no step, no log. If the update fails *and*
  putting the previous version back fails three times, the page switches to
  recovery mode and adds a small "Owner: open recovery" link. `/recovery`
  asks for the one-time recovery code shown when *Update* was pressed; the
  updater, not the page, checks it against the hash it holds, refuses for 15
  minutes after five wrong codes (doubling after each further five), and
  forgets the hash once the update settles. With the code the page shows the
  failed update's steps and logs and offers: retry the rollback, restore one
  of the newest five update backups with the version that took it, start the
  version that matches the ledger (never a migration), download a backup as
  a zip (`secret.key` only behind an unticked box with the Backups screen's
  warning), download the diagnostics (no ledger data, no key), or stop and
  leave it to a terminal, with the commands. Every action is recorded in the
  update's history. The same page, without a code, also covers an app that
  compose started on an image older than the pin: it says the ledger is
  ahead and to run the launcher again.

- **The Updates section on Admin → Application** (#166), where *Is there a
  newer version?* was. It says which case this instance is in: a checkout
  (update from the terminal), a container with no updater (how to start it,
  naming the container the heartbeat named), an updater the engine refuses
  (the updater's own sentence), one the engine has outgrown (*Update the
  updater*), or a working one. A check offers the newest release with every
  skipped release's notes as plain text, and any other newer release from a
  menu; *Update the updater only* when a newer updater exists. Preparing shows
  the updater's progress every two seconds. The confirmation lists the
  migrations with one tick-box per migration a downgrade cannot undo, shows a
  one-time recovery code with *Download as a file* and *I have saved it*, and
  asks for the password and a code; *Update* stays disabled until every box is
  ticked. While it updates a full-width panel watches `/api/health`, reloads
  when the app is back, and after 30 minutes points at the recovery page. The
  outcome stays at the top of the section until dismissed.
- **Update backups are listed under Database** with their version and
  migration, apart from the backups made by hand. Each downloads; only those
  older than the newest five can be deleted, and the server still refuses
  the five.

- **The app's side of self-update, API only** (#165). Owner-only endpoints
  under `/admin/application/update` -- a member gets 403 and nothing is
  written: the updater's heartbeat, status, current prepare report, newest
  outcome and update backups (`GET`, no outbound request); `prepare`; a
  one-time recovery code for the confirmation; `apply`, which spends a
  step-up grant first and must accept exactly the report's lossy migrations;
  `discard`; `updater`, to replace the updater only, with an optional newer
  release; and dismissing an outcome. Each writes one request into the
  shared `update` volume (`SPENDTRACKER_UPDATE_DIR`, default
  `/var/lib/spend-tracker-update` in the container), atomically, group-shared,
  never over a request not yet taken; the app checks what it can first, so a
  refusal is a sentence at once. The recovery code is 140 random bits shown
  once; only its scrypt hash travels, and the code is never written or
  logged. Prepared, confirmed (with the lossy migrations accepted),
  discarded and deleted-backup events are logged at WARNING with the owner's
  email. The backups listing includes update backups (folders) with their
  size, version and revision, and the newest five cannot be deleted (409).
  The Updates section of the screen follows in #166.

- **The self-updater's core, not yet wired to anything** (#158). A new
  top-level package, `updater/`, standard library only: the file contract
  between the app and the updater in the shared `update` volume (requests,
  heartbeat, status, prepare reports, history), strict request validation that
  refuses anything but a published release newer than the running one and
  makes no engine call when it refuses, a journal that records which step of
  an apply has started and which updater owns it, deadlines that do not count
  time the machine slept, and an engine client that can make only a listed set
  of calls, negotiates the engine's API version, and refuses privileged
  containers, host mounts and host networking whoever asks. Tested against a
  recording fake engine on a real unix socket and `/version` answers recorded
  from Docker Desktop and Podman. No image, compose service or screen uses it
  yet.
- **The self-updater knows which engine it is on** (#160). `updater/detect.py`
  tells Docker Engine, Docker Desktop, Podman and `podman machine` apart from
  the engine's `/version` and `/info` and the project's own directory, with
  rootless and SELinux, and refuses with one sentence each: permission denied
  on the socket, Enhanced Container Isolation, Windows containers, a TCP
  socket, Podman older than 4.4, an API older than the tested window, and an
  engine it does not know; an engine newer than that window is `outdated`. It
  also reads a local build from the app container's labels and digest, holds
  the not-root rule for each engine as data for the compose file and the
  launchers, and infers whether `podman-restart` is on. `updater/heartbeat.py`
  writes `updater.json` every 30 seconds with the negotiated API version, the
  engine's window and the updater's real container name, under Docker
  Compose's and podman-compose's naming alike. Nothing runs it yet.

- **The updater can prove where an image came from before pulling it**
  (#159). `updater/verify.py` reads the build attestation `release.yml` pushed
  beside the app or updater image -- anonymously, from the registry, every
  digest recomputed -- and checks with sigstore that this repository's release
  workflow built exactly that digest for tag `vX.Y.Z` on a GitHub-hosted
  runner, by repository and owner id rather than name, with no prerelease
  suffix. Signature, certificate chain and transparency-log proof are checked
  from the bundle alone; when Sigstore's trust repository cannot be reached it
  falls back to the trust root committed beside it and records which one
  verified. Any doubt is a refusal and nothing skips it. sigstore lives in a
  lock of its own, `requirements-updater.txt`, never in the app's runtime
  lock. Tested offline against the real 0.7.0, 0.7.1 and 0.8.0 bundles and
  tampered copies of them. Nothing calls it yet.

- **The self-updater can prepare, apply and roll back an update** (#161).
  *Prepare* resolves both images of the release to digests without pulling,
  checks free disk and memory, verifies both attestations, pulls them by
  digest, compares their labels with what was verified, and asks the new
  image's `scripts.upgrade --check --json` what it would do to this ledger,
  with the app serving throughout. *Apply* runs the steps of the design one
  journal entry at a time: it stops the app and parks it as
  `<name>-previous`, runs the drill from the new image (backup first, then
  the migration), starts the new version as a copy of the previous container
  that changes only the image and `SPENDTRACKER_AUTO_MIGRATE=0`, checks
  health from where requests arrive (the Tailscale sidecar, or the published
  port), writes the pin into the project's `.env` and `pin/release.env`, and
  prunes update backups beyond the newest five. A failed migration or health
  check **rolls back on its own**: the backup restored with the old image,
  the old version started again under its name; after three failed attempts
  the update needs recovery and nothing serves the ledger. After a crash, a
  laptop sleeping or the engine restarting, the updater resumes from its
  journal and never runs the drill twice. The Tailscale sidecar is never
  stopped or restarted, and an app in a Podman pod is refused with a
  sentence. The handover to a newer updater (#162) and the maintenance page
  (#163) are not built yet: the updater carries on without them. CI gains a
  `self-update` job, advisory for now, that updates release A to B through
  the updater against a real Docker Engine. No image or compose service runs
  the updater yet (#164).

- **The self-updater hands over to its successor** (#162). When an update
  brings a newer updater, the running one verifies it, starts it beside
  itself as a copy of its own container, and lets it prove it can work --
  the engine socket, the project's containers, a file written and read back
  in the `update` volume, and its own image digest -- before stepping aside.
  The newer updater **goes first**, before the app is stopped, and runs the
  rest of the update; if it cannot, nothing has been stopped, the old one
  runs the update and tries again afterwards. The old updater stays on
  standby for ten minutes and takes back over if the new one stops or falls
  silent -- rolling back, rather than finishing, an update the newer one had
  started -- then stops itself and stays as `<name>-previous`. Started by
  hand from Docker Desktop or Podman Desktop, a `-previous` updater takes over
  from a canonical one that has been silent for two minutes, and otherwise
  leaves it alone. After an engine restart, or either updater dying at any
  point, exactly one of them carries on. *Update the updater only* now works:
  it verifies and pulls the updater image of a newer release alone, refuses
  one that does not speak the app's protocol, changes only the updater's
  line in the pin, and still works when the engine has moved past the
  updater's tested API versions. The updater is never replaced by an older
  one. No image or compose service runs the updater yet (#164).

- **An optional pre-update hook for servers** (#168). An operator can have a
  command of their own run **on the host** before every update -- a Proxmox
  snapshot of the VM, say -- by installing the systemd path unit, service and
  runner in `deploy/updater/host-hook/` and mounting their directory into the
  updater from a server-only `compose.override.yaml` (the README has both,
  and the snapshot as an example). The updater writes a request naming only
  the two versions; the runner runs the one root-owned command configured on
  the host, never anything from the request, and never twice for one update.
  **A failing hook stops the update before anything changes**: a non-zero
  exit, a timeout, or no runner answering is *Not started: the pre-update
  hook failed.*, with the reason and the end of the command's output in the
  update's history. Without a `hook.json` in that directory the step is
  skipped and says so; nothing changes for an installation without a hook.


- **The self-updater has an image and runs beside the app** (#164).
  `docker build --target updater .` builds it from the same Dockerfile and
  the same Chainguard digests as the app: the updater's hashed lock in a
  venv, `updater/` and nothing else, no shell, no package manager (pip
  included) and no engine CLI, uid 65532, listening on nothing. Both compose
  files gain the `updater` service, which alone holds the engine socket,
  shares an `update` volume with the app and mounts the project directory to
  pin what it installs in `.env`; it is never in the Tailscale sidecar's
  network. `SPENDTRACKER_UPDATER_USER=0:0` is for rootless Docker and
  Podman on Linux, and rootful Docker Engine on Linux needs
  `SPENDTRACKER_SOCKET_GID` set to the socket's group. Both files carry
  `x-podman: { in_pod: false }` for podman-compose. **The sidecar's
  `deploy/tailnet/compose.yaml` now pulls the published images instead of
  building the checkout,** and has no `build:`: name a release that ships
  an updater in `.env` (`SPENDTRACKER_VERSION`), then `docker compose pull`.
  The root `compose.yaml` keeps its build fallback, for the updater too.
  Every release now builds, smoke-tests, attests and publishes
  `ghcr.io/mariolonghi-com/household-spend-tracker-updater` for linux/amd64
  and linux/arm64 beside the app, and the app image carries the
  `updater-protocol` label. `deploy/tailnet/check.sh` checks the updater:
  outside the sidecar's namespace, the only holder of the socket, able to
  reach it, and whether an update is in progress.

- **Self-update is tested end to end on every engine it supports** (#169).
  CI's `self-update` job is now a matrix: rootful Docker Engine in the
  loopback and the sidecar layouts, rootless Podman (podman-compose, the
  updater as `0:0`), and Docker on arm64 (rootless Docker stays in the
  manual matrix: it cannot make its bridge on a hosted runner). Each leg runs the
  updater in its own container -- the release's real updater image, with
  only CI's trust policy added on top -- through an update, a skipped
  release, a rollback on a failed migration and on failed health, the
  updater killed and the engine restarted mid-update, recovery through the
  maintenance page with the recovery code, stale and duplicate requests, the
  handover to a newer updater and one that fails to start, `compose up`
  again afterwards, refreshing the updater alone, and the release zip's
  launcher repairing an install whose updater is older than the zip's. A
  weekly canary runs an update and the handover on the newest Docker Engine
  (stable and test channel) and Podman, and opens an issue when one breaks.
  The bugs it found are under *Fixed*. The job is required by `ci-ok` for
  any change it covers.

## 0.8.0 — 2026-10-08

**Reversible: lossy** — one migration.

- `2de003489b79` — lossy: adds the `passkeys` and `webauthn_challenges` tables
  and `users.webauthn_user_handle` (#120). Rolling it back drops every
  registered passkey. Members then sign in with password + code, as before
  passkeys existed, and register their passkeys again after upgrading back.
  The sign-in challenges it drops expire within minutes anyway.

Passkeys: registering them, signing in with one, and one "Sign-in methods"
section in your account to manage them. Alongside them, security and
data-integrity fixes, a locked and hashed Python dependency set, and the
published image as what `compose.yaml` runs.

### Security

- **The `sql` logging style no longer prints the ledger to the console.**
  Turning it on set SQLAlchemy's `echo`, which attaches SQLAlchemy's own
  handler writing every statement and its values to standard output -- that
  is, to `docker logs` -- below the guard meant to keep them in `sql.log`
  alone. The style now works by log level, never `echo`, and takes off any
  such handler it finds. Found through a test that only failed when run on its
  own. (#108)

- **The container's Chainguard bases are pinned by digest.** The free tier
  has only a moving `:latest`, so the image named an input that changed under
  it. Both bases are now their own pinned stages, which Dependabot's weekly
  Docker check can move; `PY_BASE=`/`PY_RUN=` still build on any other base.
  The README says what the release attestation does and does not cover. (#95)

- **A new password is checked against the 100,000 most common.** Length was
  the only rule, so `qwertyuiopasdfgh` passed it. The setup wizard, changing
  your password and a reset link now refuse any of the top 100,000 passwords
  of a public-domain breach corpus, ignoring case, and say why. The list ships
  with the app -- it never calls out -- and is refreshed when a release is cut
  (`python -m scripts.common_passwords --refresh`). Existing passwords are not
  checked. (#97)

- **A YNAB key is gone from the browser's memory when the one-time import
  closes.** The wizard dropped it from its own state, but the query library
  kept each finished call -- key included -- for five minutes after the
  wizard closed. Those calls are now discarded as soon as it does. (#93)

- **The Content Security Policy no longer allows `data:` images.** Nothing
  in the client uses one (the QR code is SVG), so `img-src` is `'self' blob:`.
  (#94)

- **`/snap` paints the household's accent only when it is a `#rrggbb` colour.**
  The server already validates it before storing it; the capture page now
  checks it again before setting the header's background, as the app's own
  theme does. Defence in depth. (#92)

### Fixed

- **A currency code has to be a real one.** Only the shape was checked, so a
  typo like `GPB` opened an account in a currency that does not exist. A new
  account or a household's currency must now be an ISO 4217 code: a current
  one, or one withdrawn since 1999 such as `HRK` or `DEM`, for accounts with
  history. A code the household already holds from before this check is still
  accepted, so no existing ledger stops working. Nothing stored changes. (#110)

- **An agent's oversized receipt batch is answered `413`, not a dropped
  connection.** The app refused a body over its limit from the declared
  length and closed the socket at once. Most clients write the whole body
  before reading the answer, so they saw a broken pipe, which looks like a
  network fault and does not say whether anything was stored. A body up to
  five times over its limit is now read and discarded first, so the client
  reads the sentence. Nothing in it is kept. `agent/README.md` and the route's
  OpenAPI description give the batch's whole-request limit of 32 MB, and
  `deploy/DOCKER.md` says a reverse proxy needs a body limit at least as
  high. (#40)

- **A burst of requests can no longer use more memory than a small host
  has.** Each SQLite connection had a 32 MiB page cache whatever the machine,
  and the connection pool is unbounded on purpose. On a 95 MiB ledger, ten
  connections reading at once held 456 MiB. SQLite now has a process-wide soft
  heap limit of an eighth of the memory the process may use (the container's
  limit, or the machine's), and each connection's cache is a sixty-fourth of
  it, between 2 and 32 MiB. The same ten connections measured 178 MiB. (#102)

- **A Spanish statement whose date column is headed `F. Valor` imports.**
  Spanish banks abbreviate *fecha* to "F.". "F. Valor" matched no date name
  and did match the amount name "valor", so the file had no date column and
  its dates were taken as the amount. A header of "F." followed by a word is
  now a date. Three synthetic statements are kept as regression fixtures:
  this header; `1,234` beside `1,234.56`; and a blank debit cell next to a
  balance column. A new test checks that undoing an import gives a
  hand-entered row it absorbed back exactly as it was. (#90)

- **A register load is one request for its rows, not two.** The count beside
  "Needs a category" was a second `GET …/transactions` fired in the same tick
  as the register's own, and `access.log` drops the query string, so every
  load and every refresh showed up as two identical requests a few
  milliseconds apart -- each one running the filter, the count and the
  lookups again. The register's answer now carries the count
  (`needs_category`); the badge asks on its own only when nothing is ticked
  and the register is not asked at all. (#101)

- **The test that every household-scoped route checks membership was
  checking nine routes.** Its walk of the route table predated how this
  FastAPI version nests included routers, so it found only the routes declared
  on the app itself and passed by looking at almost nothing. It now walks all
  of them -- every non-agent route passed -- and holds agent routes to their
  own check (`current_agent`, then the key's household). The empty-household
  test walks the same table instead of a hand-kept list of eleven paths, so
  reports, receipts, transfers and categories are covered. (#106)

- **An agent's import row can say its currency, and one in another currency
  is refused.** Rows posted to `POST /imports` had no currency field, so the
  check a statement file's currency column gets (0.5.0) never ran for them:
  a row an agent pulled from a yen account and sent to a euro one was
  recorded as the same figure in euros. A row may now carry `currency`; one
  that is not the account's is rejected with the sentence a file's row gets,
  and an import whose every row names another currency is refused. Rows that
  leave it out are read in the account's currency, as before. (#86)

- **"Link all" links everything that is strong, not just what was strong
  before it started.** A link made because a row names the other account
  makes those two accounts' history, and that history makes their other
  pairs strong -- but "Link all", and the link on commit at import, asked
  once and stopped, so a second press of "Link all" found more. Both now link
  until nothing new is strong, still as one batch and one undo, and "Link
  all" says how many it linked in all. (#88)

- **"Make new codes" tells a member whose authenticator the server can no
  longer check what to do.** After `secret.key` was replaced, it answered with
  the generic "that password and authenticator code do not prove it is you".
  It now says what a step-up says: the key was replaced, a recovery code does
  not stand in here, and setting up a new authenticator is the way on. (#98)

- **An amount typed as "1,234" is a thousand again, not 1.23.** Amount fields
  read the last separator as the decimal mark, so a thousands comma with no
  decimals was taken as a decimal comma and the third digit rounded away -- a
  transaction, transfer or opening balance saved a thousand times too small,
  with no warning. A lone `,` or `.` before exactly three digits now means
  what it means in the browser's number format ("1,234" is a thousand in
  English, "1.234" is one in German); a mark that format does not use either
  way is refused rather than guessed. "1,234.56", "1.234,56" and "12,34" read
  as before. An amount put back into a box for editing uses the same decimal
  mark, so a three-decimal currency round-trips. (#45)

- **A statement amount written `12.50 DR` imports as money out.** The letters
  were dropped as decoration, so a debit came in as money in. `DR` after the
  figure is now a minus and `CR` a plus, in CSV, spreadsheet and PDF
  statements, with or without a space and in either case; one that also
  carries a minus sign or brackets is refused as signed twice. The import
  guide says so. (#84)

### Changed

- **An invariant suite over randomised ledgers.** Twelve seeds each build a
  ledger in two households: rows, transfers within and across currencies,
  edits, splits and deletes. The suite then holds four things true of any
  ledger: every balance is the sum of its rows, by every route that reports
  one; transfer pairs point at each other and net to zero within a currency;
  undoing a run of acts gives back every column of every row; and no total
  crosses currencies. A failing seed is reproduced by its number. (#107)

- **The database file is looked after, not only its rows.** Every
  housekeeping sweep now ends with a `wal_checkpoint(TRUNCATE)`, so the
  `-wal` file goes back to zero instead of staying at the size the biggest
  import ever left it, and it runs `VACUUM` when more than half the file is
  free pages, such as after a household is deleted or a large import is
  undone. Planner statistics are refreshed straight after any commit that
  writes 1,000 rows or more, and after `make restore`, rather than waiting up
  to six hours for the next sweep. (#103)

- **The container image is built for linux/amd64 and linux/arm64, and the
  release is published last.** The image was amd64 only, so Docker Desktop on
  an Apple-silicon Mac ran it emulated; each platform is now built and
  smoke-tested natively and the two are joined into one index, whose digest
  the provenance attestation names. The GitHub release is created as a draft,
  the image pushed, attested and pulled back with no credentials to prove the
  package is public, and only then does the release go public and `X.Y` and
  `latest` move -- a run that fails halfway leaves a draft, not a release
  with no image behind it. The `org.opencontainers.image.version` label is
  the bare `X.Y.Z`, the number `/api/health` reports, and the release body
  leads with the version's CHANGELOG section. (#181)

- **The register loads five hundred rows at a time.** It used to ask for
  everything the filter matched, up to 25,000 rows, and refetch all of it
  after every edit. It now asks for the first 500, says how many the filter
  matched and how many are loaded, and asks for the next 500 when you reach
  the end of what is there. Sorting at a column heading is still done by the
  server, from the first page. The heading's tick box selects the rows that
  are loaded. (#100)

- **The client asks one module which locale it is in** (`lib/locale.ts`):
  the words stay English, and numbers, money and dates follow the browser's
  own formatting locale as they always did. Money is formatted from its
  digits rather than a divided float, sorting by name goes through one
  collator, and the labels for account types, import outcomes, roles and the
  YNAB import's steps live in `lib/labels.ts`. Typed amounts now also read
  the minus sign, spaces and apostrophes other locales write. Nothing an
  English reader sees changes; tests compare the old and new output. (#52)

- **Small fixes left from reviews** (#110): History headlines a bulk delete
  of receipts as *Bulk delete*, not *Bulk edit*; an account update that sends
  a country or statement product together with its clear flag is refused, as
  the note and the bank already were, rather than the flag winning in silence;
  `make version` works in a worktree without a `.venv`; the accounts filter's
  grouping is one shared copy for the register and the income-and-expense
  report; opening a screen from `?open=` no longer depends on React running
  the reader once; and three deprecation warnings are gone from the test run.

- **A receipt photo over 4 MB from an agent is told how to shrink it.** The
  `413` from the agent receipt routes pointed at the multipart route, which no
  key can use. It now says to shrink the photo below 4 MB as JPEG or AVIF,
  keeping its EXIF `DateTimeOriginal` and GPS, and names the section of
  `agent/README.md` that says how. The 4 MB ceiling is unchanged. (#39)

- **Five statements in the docs and comments now match the code** (#109):
  CLAUDE.md names `ci-ok`, not a `tests` check, as what a ruleset requires;
  the setup router says it answers `409` once set up, not `404`; `/db`'s
  docstring says it shows an owner every household's ledger, which is more
  than the admin screen; `scripts/db_view.py` says receipts are carried whole,
  GPS and EXIF included, as are payee rule patterns; and old-tracker issue
  numbers in the `Makefile` and `tests.yml` are marked as such.

- **`agent/README.md` fills three gaps an agent found by trial:** the range
  and default of `window_days` on `/transactions/match` (0 to 14, default 4),
  that the register's `amount` filter matches the figure without its sign,
  and the `receipts/binary` door with its query parameters, its 4 MB ceiling
  and that it takes no `extracted`. Tests hold each to the code. (#41)

- **The README says CI tests Python 3.12**, and no longer claims 3.14 works:
  every CI job runs 3.12, and nothing tests 3.14. (#105)

- **The CHANGELOG says public releases start at 0.6.2**, and that the
  sections below it are history from the earlier private repository, with no
  tag or release here. (#117)

- **`compose.yaml` runs the published image.** It names
  `ghcr.io/mariolonghi-com/household-spend-tracker` at the release
  `SPENDTRACKER_VERSION` in `.env` says, and `docker compose pull` fetches it;
  `build:` stays as the fallback, and a local build is told to call itself
  `local`. The README and `deploy/DOCKER.md` start, upgrade and roll back that
  way. The Tailscale sidecar setup still builds from its checkout. `/llms.txt`
  names the source repository and its licence, and the pull request template
  asks for the design doc to be re-read against the code. (#111)

- **The import guide says what happens to a statement line whose row you
  deleted:** it is new again, so the next statement that carries it -- or the
  same file sent again with *Import it anyway* -- brings it back. Undo in
  History is the other way back. Nothing about importing changed; it is now
  written down and tested. (#91)

- **Why any member may import accounts from a file is written down**, beside
  the route, with a test: it only adds accounts, each in the audit log, and
  History undoes the whole file. Nothing about who may run it changed. (#115)

- **A release waits for one approval before anything is published.**
  `release.yml`'s `publish` job runs in a `release` environment, and the other
  two publishing jobs depend on it, so once the repository gives that
  environment a required reviewer, a pushed `v*` tag builds and smoke-tests as
  before and then waits for a single click before anything reaches Releases
  or ghcr.io. `tests/test_release_workflow.py` fails if a publishing job stops
  depending on the gated one. Until the reviewer is set, it behaves as it did.
  (#96)

- **OpenSSF Scorecard runs on pushes to `dev` and weekly, not on `main`.**
  The action only scores the default branch, which is `dev`, so on `main` it
  failed every release without measuring anything. (#36)

- **A receipt's free-text field is now headed "Receipt notes"**, on the
  Receipts screen and on `/snap`. It used to say "Note". A transaction's field
  is a *memo*, and the old heading read as if the two were the same thing.
  Only the wording changed: it is still the receipt's `note` field, and the API
  and the agent are unchanged. (#114)

- **The Python dependencies are locked, with hashes.** `requirements.in` and
  `requirements-dev.in` hold the floors you edit; `make lock` compiles them
  with `uv pip compile --universal --generate-hashes` into `requirements.txt`
  and `requirements-dev.txt`, every package pinned exactly, transitive ones
  included. `make install-py`, `make install-prod`, the container image and CI
  install them with `--require-hashes`, so two installs of one tag get the same
  set. CI fails a pull request whose locks do not match its `.in` files, and
  checks that the image holds exactly the runtime lock. `starlette` and
  `certifi`, which the app imports directly, are now declared. `make audit`
  audits the locks as written, a release carries a CycloneDX SBOM of the
  runtime set, and Dependabot reads the locks through its `uv` ecosystem. The
  client's `tsx`, which one test ran unpinned through `npx`, is a dev
  dependency. **For an operator:** nothing to do beyond the usual
  `make install-prod`. (#46)

- **One "Sign-in methods" section in your account.** Password,
  authenticator, passkeys and recovery codes are now rows of one section
  instead of four separate blocks. Each row says its state in words, such as
  "Set", "Needs setting up again" or "7 of 10 left", and offers its own
  action. A line at the top says what currently gets you in. Keys for
  programs stay a separate section.
  - **Your passkeys** are listed with their name, whether each is synced or on
    this device only, when it was added and last used, and "this device" on
    the one you signed in with. The list sorts at its headers.
  - **Renaming** is done in place, and **removing** asks once and says what
    you can still sign in with.
  - **A passkey made for another host name** is marked as such and can only
    be removed.
  - **Adding a passkey** asks for your password and code in the same panel,
    then hands over to the browser's prompt. The new passkey appears
    highlighted, with its name ready to edit.
  - **Where passkeys cannot work** there is no Add button, only one line
    saying why.
  (#122)

### Added

- **An agent key can read a stored receipt back.** Receipts in the agent API
  now carry their `note`, and there are new read-scope routes for one
  receipt, its stored file and its thumbnail:
  `GET /api/agent/v1/receipts/{id}`, `…/file` and `…/thumbnail`. The listing
  also takes `transaction_id=` to go from a row to its receipts. A note sent
  at upload used to be write-only, and an agent summarising receipts filed
  the day before had nothing to read but its own claim. Another household's
  receipt is a `404`, and every read is in the request log. (#44)

- **A weekly upgrade rehearsal on a bench-sized ledger** (`bench.yml`,
  Mondays and by hand). It is not a pull-request check. It builds the demo
  seed with the last release's code, grows it to about 100 MiB with
  `scripts/bench_ledger.py`, and times `alembic upgrade head`, a backup and
  the `/db` snapshot. It still fails if a row is lost. On a 93 MiB,
  129,024-row ledger, the slowest migration in the project's history (one
  that rebuilds `transactions`) took 5.8 s, and the whole chain about 25 s.
  The upgrade from 0.7.1 took under 2 s. (#104)

- **The upgrade drill can be driven by a program.** `python -m scripts.upgrade
  --check --json` prints what an upgrade would do as one JSON document: the
  deployed version and commit, the database's stamp, the code's head, and each
  pending migration with its `Reversible:` verdict. `--yes --report PATH`
  writes the outcome of a real run -- the backup folder and whether it
  verified, the stamp and every counted table before and after, the
  `secret.key` check, the exit status and the log -- whatever the exit. And
  the exit status now says what happened: a `secret.key` that does not open
  the migrated ledger exits 5 and a table with fewer rows than the backup
  counted exits 6, where both used to print a warning and exit 0, which a
  person reading the output catches and an updater would not. The codes are
  listed in the script's docstring. A test proves `--check` against a live WAL
  ledger leaves the database and its `-wal` byte for byte as they were. (#155)

- **The groundwork for passkeys: `SPENDTRACKER_RP_ID`, and whether an instance
  can offer them.** Nothing on the sign-in screen changes yet. The new
  setting is the host name passkeys will be bound to. It defaults to the host
  of `SPENDTRACKER_PUBLIC_URL`, and it is never taken from the request. Boot
  refuses any other value, because a passkey only ever works for the name it
  was made under: a wider name such as the whole tailnet's is refused, and
  `localhost` is accepted in development only. `GET
  /api/session/passkey/state` says whether this request may be offered
  passkeys, or why not: no public URL set, an IP address, the app opened at
  another address, or plain HTTP. The `Permissions-Policy` now names the two
  passkey features, allowed on this origin and refused on `/snap`. The
  `webauthn` library is added, locked. **For an operator:** nothing to do. If
  `SPENDTRACKER_PUBLIC_URL` is set, leave `SPENDTRACKER_RP_ID` unset. (#119)

- **A member can register passkeys, and list, rename and remove them**,
  through the API so far. The screens come with #122. Adding a passkey costs
  a fresh password and authenticator code, the same step-up that issuing an
  agent key costs. The passkey has to be discoverable and must verify the
  user. Each one records the host name it was made for. `make doctor`,
  `make upgrade-check` and `make restore` now name any passkeys made for
  another host name than this instance's, which is what a renamed machine or
  a restore onto another host leaves behind. Adding, renaming and removing a
  passkey are in History. Undo never brings one back. **Migration
  `2de003489b79`** adds the `passkeys` and `webauthn_challenges` tables and
  `users.webauthn_user_handle`. **Reversible: lossy**: rolling it back drops
  every registered passkey, and members then sign in with password + code as
  before. (#120)

- **Signing in with a passkey.** Where passkeys can work, the sign-in screen
  offers "Sign in with a passkey", and the email field suggests your passkeys
  itself in browsers that support that. Both the server and the browser
  must agree that passkeys can work here; anywhere else the screen is as it
  was. A passkey is both factors at once, so it signs you in with no code
  step and does not mark the browser as trusted. Every refusal says the same
  thing: an unknown passkey, a disabled member, a passkey made for another
  host name, a replayed challenge and a bad signature all read alike.
  Failed passkey sign-ins have their own rate limit. **What else changes:**
  - **Account resets remove the account's passkeys.** That covers an owner's
    reset link, `scripts.reset_account` and `scripts.reset_authenticator`.
  - **A recovery code leaves passkeys in place**, and the screen now says how
    many still work, so you can remove one that was on a lost phone.
  - **A password change leaves passkeys in place**, as it leaves agent keys.
  (#121)

- **Refusals can carry a stable code and raw values beside the sentence.**
  A converted refusal answers `{"detail", "code", "params"}`: `detail` is the
  same English sentence as before, `code` a name from `app/error_codes.py`,
  and `params` the raw values -- money as minor units with its currency, dates
  as ISO -- so a translated screen can say it in its own words and format.
  Ten refusals are converted (the exact money parser, transfers to the same
  account or across currencies, a reconciliation that does not balance or
  holds a later row, a split that does not add up); the rest follow with the
  translations. Agent answers are unchanged: they carry no code yet. A test
  stops new refusals arriving without one. (#65)

### Documentation

- **Self-update, for operators and owners.** `deploy/UPGRADING.md` makes the
  browser the default way to update a container install -- prepare,
  confirm with the recovery code, what happens, the automatic rollback, the
  pin in `.env`, update backups, going back by hand -- and keeps the
  terminal drill for checkouts and as the fallback, with screenshots of the
  Updates section. `deploy/DOCKER.md` covers the updater on a server
  (`SPENDTRACKER_SOCKET_GID`, the project directory and `.env` writable by
  the socket's group, the pre-update hook), Docker Desktop and Podman Desktop,
  Podman (`x-podman: { in_pod: false }`, `label=disable`, `podman-restart`
  and lingering, the updater's user on each engine), Enhanced Container
  Isolation's allowlist, and where the setup token is without a terminal.
  `deploy/TROUBLESHOOTING.md` has the recovery page, the updater that is
  not running, an updater the engine has outgrown, and every failure by what
  the owner sees. `SECURITY.md` says what the updater may and may not do,
  how images are verified, and suggests an egress firewall. The README says
  what to do when the first release with the updater finds its package
  private. Placeholders mark where the macOS and Windows first-open
  screenshots go. (#171)

- **`deploy/tailnet/check.sh` accepts a `.env` of mode 660** shared with the
  socket's group, which the updater needs to pin a release; 600 still
  passes. (#171)

- **A rootful Podman machine, Podman Desktop's default, is a confirmed
  engine** in the updater's per-engine rules: the system `podman-restart`
  unit and the default socket, as the engine spike observed. (#171)

- **The README shows the register**, from the demo household `make seed`
  creates, so every name and figure in it is invented. There is also a
  `CITATION.cff`. The data-hygiene test now lets screenshots live under
  `docs/screenshots/` if they are PNGs with no metadata chunks. It skips
  `CITATION.cff`'s two author lines, as it already skipped the copyright
  line. (#111)

- **Passkeys for operators:** the README section *Passkeys, and choosing the
  host name first* says how an instance can be reached for passkeys to work,
  and what `SPENDTRACKER_RP_ID` defaults to and refuses. It also says why the
  host name has to be chosen before anyone registers a passkey, and what
  household devices need, including that signing in on a laptop with a phone
  needs Bluetooth and internet on both. `deploy/DOCKER.md` and
  `deploy/UPGRADING.md` each add a paragraph on what changes the name and
  what to do afterwards. (#123)

- **A glossary for the first translations:** `client/src/locales/GLOSSARY.md`
  holds one draft rendering per term in pt-BR, es-ES and sv-SE, the register
  each language uses, and how each writes money and dates. Nothing in the app
  changes. (#174)
## 0.7.1 — 2026-10-05

**Reversible: none** — no migration in this release. To go back, check out
`v0.7.0` and restart.

One fix, for the Tailscale sidecar deployment only. The app is unchanged.

### Fixed

- **A 502 that never ends after the Tailscale sidecar restarts is now
  visible.** The app joins the sidecar's network namespace as it was at
  start-up. A sidecar that restarts, for example while the internet is down
  at boot, gets a new namespace and leaves the app behind: every request is
  a 502, and `docker ps` said the app was healthy. The sidecar in
  `deploy/tailnet/compose.yaml` now has a healthcheck that fetches the app
  from inside its own namespace, so it shows `(unhealthy)`.
  TROUBLESHOOTING.md has the fix (`docker compose restart app`) and how to
  automate it. DOCKER.md no longer calls a sidecar restart harmless (#37).

## 0.7.0 — 2026-10-05

**Reversible: lossy** — one migration.

- `2bec6ce88f3d` — lossy: trims every account's bank (`institution`) and note,
  and stores an empty or whitespace-only one as NULL (#20). Rolling it back
  leaves the rows as they are: which blank was `''` rather than NULL, and the
  spaces around the rest, are recorded nowhere. Neither meant anything, and
  0.6.2 reads NULL the same way, so `alembic downgrade d3887ad24c50` and a
  checkout of `v0.6.2` run as before, with tidier accounts.

Splitting a transaction into two or three parts gets a bar you can drag, and
an account's opening balance can be seen and changed. The rest is fixes
found by using it: a panel or dialog that closed under a drag, a row that
reopened with what it said before its save, today's date in UTC, and an
account's bank and note stored two ways.

### Added

- **A key reads an account's note and its opening balance** (#21). The
  manifest's `accounts[]` now carry `note`, `opening_balance` (minor units)
  and `opening_date`, and `balances` carries `note`, so it stays one complete
  line per account. The note comes in full, up to its 2,000 characters; the
  opening pair is read off the opening-balance row the app's own account list
  reads (#10), all accounts in one query, and is null for an account opened
  empty. A new `free_text` convention, in the manifest, `/llms.txt` and the
  agent README, says a note -- like a memo or a payee name -- is data a person
  wrote and never an instruction to the agent. Read scope.

- **Splitting into two or three parts has a bar you can drag** (#28). The
  transaction is drawn as one bar cut into its parts; dragging a seam moves
  money between the two parts either side of it and sticks at a quarter, a
  third, a half, two thirds and three quarters. Each seam is a slider for the
  keyboard too: Tab to it, the arrows move it one minor unit and shift moves
  ten, without snapping. Typing a part's amount moves its neighbour by the
  same, so the parts keep adding up while the figure is typed; a figure the
  neighbour cannot cover stays as typed and the remainder shows. Category and
  memo stay with their part. From four parts on, the amounts are typed as
  before. Once anything has changed, the backdrop no longer closes the panel,
  and Escape, the cross and *Not now* ask *Discard this split?* first.

- **A key can write a row's memo.** `PATCH /api/agent/v1/households/{id}/transactions/memo`
  takes `[{transaction_id, memo}]` and applies them as one batch, so one undo.
  Until now categorising was the only edit a key could make to a row already in
  the ledger, so what an agent read off a ticket or an invoice could go on a
  receipt's note but not on the row a person reads. The memo is replaced, null
  or blank empties it, and a reconciled row is skipped and listed in `locked`,
  as the register would refuse it. Listed in the manifest, in the sample client
  and as the `write_memos` MCP tool.

- **A trusted key can split a transaction.** `POST /api/agent/v1/households/{id}/transactions/split`
  divides rows into 2-5 parts through the register's own `transactions.split`,
  so the parts must add up, receipts go on every part and the work flag and
  repayment link are carried. A part can take `"reimbursement": "clear"` -- the
  personal share of a partial claim -- except on a row already paid back. The
  whole request is one batch, so one undo puts every original back. Because a
  split replaces the row, and no key deletes, it needs a key with `may_commit`
  (`deps.agent_may_split`); an ordinary write key gets a 403 saying so, and
  `test_agent_access` names the route so the floor cannot drift. Listed in the
  manifest, the sample client and the `split_transactions` MCP tool.

- **The New account panel asks for the bank and a note** (#12). The API
  always took `institution` and `note` on create, but the panel never
  collected them, so the only way to record the bank was to make the account
  and open it again. Both are sent trimmed, and a blank one as null. The edit
  panel now asks in the same order -- country, then bank, then note -- and
  both hold the bank to 120 characters and the note to 2,000, the API's own
  limits.

- **A staged line can be marked uncategorised on purpose** (#9). The import
  preview's category cell offers *Uncategorised* beside the categories, as a
  third answer next to a category and an empty box. The empty box still hands
  the line back to the suggestion; *Uncategorised* commits the row with no
  category, and neither the payee's usual category nor the bank's wording for
  interest, investments and fees is consulted for it -- nor is a category made
  for that wording. The cell tells the four states apart: a chosen category, a
  muted suggestion, *uncategorised (chosen)* and plain *uncategorised*. Kept on
  the staged line, so it survives a reload and a preview reopened from the
  queue, and the "rest of this payee" offer spreads it within the file (without
  a rule to set). The agent import route takes the same thing as
  `uncategorised: true` on a row, never together with `category_id`. No
  migration: the choice lives in the line's `parsed`, as the typed memo does.

- **The account panel shows and edits the opening balance and its date**
  (#10). Neither is a column, so no migration: both are read off the
  account's opening-balance row, found by its payee's `system` mark, for
  every account in one query, with a link that opens that row in the
  register. A change is made to that row in the same batch as the rest of
  the save, so one undo puts it all back, and the row stays reconciled with
  its system payee -- no unlocking it by hand. No date in the future, as on
  creation. A figure on an account opened empty writes the row, dated as
  given or at the account's oldest transaction; zero deletes it, and undo
  restores it; a date alone on an account with no row is refused, since
  there is nowhere to keep it. An opening date after the account's oldest
  other transaction is saved with a warning rather than refused, because the
  balance before that date then leaves the opening figure out -- `warnings`
  on the account, said wherever the account is read. A change that moves
  the figure or the date is refused while a recorded reconciliation is
  dated on or after the earlier of the old and new opening dates, since the
  opening row is part of the floor that statement balanced on; undo the
  reconciliation first. And the panel edits past the lock only on the row
  the app wrote as the opening balance -- born reconciled, by its first entry
  in the audit log, never since ticked by a reconciliation, and not a
  transfer leg. With two opening-balance rows on one account the earliest is
  the one shown, and if a person gave that payee to an ordinary row, the
  panel refuses and points at the register.

### Changed

- **A self-built image can say which commit it runs.** The Application screen
  and `/api/health` read the commit from `app/build.json`, which
  `scripts.build_stamp` writes from git. CI and the release workflow ran it;
  `deploy/DOCKER.md` never told anyone else to, so every image built by
  following it said *unknown*. Every build command there, in `UPGRADING.md`
  and at the top of the sidecar compose file is now preceded by the stamp, and
  a new section, *Naming what runs*, explains it alongside `SPENDTRACKER_ENV`,
  which was not documented in DOCKER.md at all.
- **The memory the app needs is written down, and it is more than the docs
  said.** `deploy/DOCKER.md` said "about 1 GB of RAM". The app container needs
  `mem_limit: 768m` as a floor (it peaks near 500 MiB and keeps its high-water
  mark), and a machine that runs only this needs 1.5 GB. Below that the kernel
  kills the app mid-request and the browser shows a 502 for a second.
  `deploy/TROUBLESHOOTING.md` has a new section saying how to recognise it and
  what to change. Measurements in #14.

### Fixed

- **A drag that ends outside a confirmation dialog leaves it open too.** #27
  fixed this for the side panels; the confirmation box (*Reset sign-in?*,
  *Discard this split?* and the rest) still closed on a click its backdrop
  received from a press that began inside it. It now follows the same rule:
  only a press that began on the backdrop closes it.

- **A drag that ends outside a panel no longer closes it** (#27). A click
  goes to the nearest element holding both the press and the release, so
  selecting text in a panel's field and letting go past its edge was a click
  on the backdrop, and the panel closed with what had been typed in it. The
  backdrop now closes a panel only when the press began on the backdrop too.
  Every side panel had it.

- **A row reopened straight after a save shows what was saved** (#29). The
  transaction panel saves on the way out of a field and only asked the
  register behind it to refetch; until that answer came back, closing the
  panel and reopening the row opened it on the values from before the save.
  The panel writes every field on its next save, so one more edit there put
  the old memo back over the new one. The server's answer to the save now goes
  into the register's cached rows at once, and the refetch still follows. The
  browser test that caught it on the phone run waits for the save's response
  before closing the panel.

- **Picking *Uncategorised* on a staged line means uncategorised** (#19). In a
  household with a category of its own called, say, *Other: Uncategorised*,
  the import preview's category cell read the words in the box and matched
  that category first: choosing *Uncategorised* sent the category instead, and
  merely opening a line already marked uncategorised and leaving it replaced
  the decision with that category. The cell now commits the option picked from
  the list rather than its label, sends nothing when the box is left as it
  opened, and reads the words *Uncategorised* typed in full as the
  no-category answer. The household's own category is still a pick from the
  list away, or typed by its full name.

- **"Today" is the local date on every screen** (#23). The transfer,
  reconcile and quick-entry panels, a duplicated row's date, and how long a
  work expense has waited all took today from `toISOString()`, which is UTC:
  between midnight and 02:00 in Madrid (01:00 in winter) that is still
  yesterday, so a new transfer or entry was pre-filled with yesterday and a
  duplicate was dated yesterday, while the server's `date.today()` is local.
  They now share the account panel's `localToday()`, moved to
  `client/src/lib/time.ts`.

- **An account's bank and note are stored trimmed, and an empty one as
  nothing** (#20). The edit panel sent both as typed, so `"  Bank "` kept its
  spaces and an emptied field was stored as `""` -- "no bank" had two
  spellings, and a filter or an export asking for null missed one. The
  server now trims both on create and on edit and stores a blank one as
  null, whatever a client sends. On `PATCH /api/accounts/{id}` null still
  means "leave it alone", so emptying one has its own word,
  `clear_institution` / `clear_note`, as `clear_country` does; a value sent
  with its clear flag is a 422. The 120- and 2,000-character limits count the
  value as sent, as the panel's own limit does. The panel sends both trimmed
  and the clear flag when a field that had a value is emptied, and a panel
  kept open after a save now shows what was stored rather than what was
  typed. Migration `2bec6ce88f3d` folds the rows already written: every bank
  and note trimmed, and an empty or whitespace-only one set to NULL. It is
  **lossy** in name only -- which blank was `''` rather than NULL, and the
  spaces around the rest -- and its downgrade leaves the rows as they are.
  Like every migration it is not in the audit log.

## 0.6.2 — 2026-10-04

**Reversible: none** — no migration in this release. To go back, check out
this repository's first commit, which is 0.6.1, and restart.

The first release published from this repository; 0.6.1 was its starting
point and was not tagged here.

### Fixed

- **The upgrade rehearsal runs on a repository's first commit.** On a push it
  rehearsed from `HEAD^`, falling back to `HEAD` when there is no parent -- but
  on a root commit `git rev-parse HEAD^` fails *and* prints `HEAD^`, so the step
  wrote two lines where GitHub expects one value and `rehearsal` failed with
  "Invalid format". This repository starts from one commit, so `main` could not
  go green and `release.yml` had no tree it would publish. A root commit now
  rehearses from itself. No application code changed.

## 0.6.1 — 2026-10-02

**Reversible: none** — no migration in this release. Check out `v0.6.0` and
restart to go back.

### Fixed

- **CI's runners pass the junk-statement timing tests.** The two tests from
  `#222` asserted under 2 s. A shared runner, under xdist and coverage, took
  2.6–5.3 s for what a laptop does in half a second, so `tests` failed on
  every run and 0.6.0's tag could not be published. The limit is now 10 s,
  still a fraction of the 43 s the defect took. No application code changed.

## 0.6.0 — 2026-10-02

**Reversible: lossy** — four migrations, applied in this order.

- `25e73951a565` — clean: recomputes `payees.name_folded` from the unchanged
  name, and the downgrade recomputes the old key the same way, giving the
  payee that took a shared key its own old one back (`#268`).
- `ef3af4e09c4a` — lossy: adds the nullable `transactions.import_alt_ids`.
  Rolling it back drops the keys kept there, so a repeat One-time Import
  offers a row a statement absorbed as a possible duplicate again, and exact
  matches fall back to the four-day rule (`#264`).
- `541128a33fd4` — lossy: adds `account_resets` and makes `users.password_hash`
  and `users.totp_secret` nullable. Rolling it back drops every pending reset
  link, which is the only way back into its account. **An account whose
  password a reset had cleared cannot be signed into on the older version at
  all** -- nothing there sets a password for somebody who cannot sign in --
  until the backup is restored, or this version is back and a new link is
  followed; that includes an only owner. An account whose authenticator was
  cleared gets an empty secret no key opens and needs
  `scripts.reset_authenticator`, which is enough only if its password was not
  reset too. Have every pending link followed before rolling back (#284).
- `d3887ad24c50` — clean: adds the index `ix_batches_started_at`, so the
  owners' notice of recent sign-in changes reads the last fourteen days of
  the audit log rather than all of it. Rolling it back drops the index and
  loses nothing (#286).

### Added

- **Account reset links** (#284). A one-time link for one account, with two
  switches, password and authenticator; issuing it ends the account's
  sessions, trusted browsers and agent keys and resets what was chosen, and
  `/reset/<token>` names who reset it, sets a new password and/or enrols a new
  authenticator, and shows ten new recovery codes once. An account whose
  authenticator was cleared is refused at the code step. Issuing comes with
  the owner screen and the server command.
- **`scripts.reset_account`, the server command** (#285): a reset link for any
  account, `--make-owner` to promote one or, with `--name`, create one,
  `--enable` to enable a disabled one, and `--household` to add it to a
  household; one audited batch, the link printed once.
- **Owners reset sign-in from Admin → People** (#286): *Reset sign-in…* on
  any account but your own, another owner's included and with no extra check,
  shows the link once to hand over; *Pending reset links* (lapsed ones marked,
  Withdraw) and *Recent sign-in changes* -- every reset, replaced
  authenticator and new owner of the last 14 days, read from the audit log --
  with a notice in the app for what somebody else did.

- **Recovery mode** when `secret.key` does not open a member's authenticator
  (#287): computed, never stored. Sign-in says the key was replaced as soon as
  the password is right and asks for a recovery code, at a trusted browser
  too, which goes straight on to a new authenticator without a second one --
  or, put off, from the profile later, in the same tab within a day; until
  then every screen tells that member so, a reload of the sign-in screen
  included, with a button to the profile. That
  recovery code revokes the member's sessions, trusted browsers and agent keys
  as one always has, and the original key put back returns none of them:
  SECURITY.md and the README no longer say a lost key costs nothing else, and
  the boot log says to look for the key first. A step-up says the key was
  replaced instead of failing on it, and that a new authenticator, not a
  recovery code, is the way on there. Owners see a banner counting those
  members, leaving out disabled ones, who cannot sign in to be asked, as the
  boot log and `make doctor` do, and asking again every minute, so it goes
  without a reload once nobody is locked out. The banner and the boot log name
  `SPENDTRACKER_SECRET_KEY` rather than `secret.key` when the key came from
  that variable, since the file is then never read. The old sealed secrets
  are kept until each member re-enrols, so putting the original key back
  ends it for everybody who has not re-enrolled -- one who has holds a secret
  only the replacement opens, and is asked for a recovery code once more.

- **Operator tools for the ledger.** `make doctor` (`scripts.doctor`): which
  ledger is open, schema, integrity, whether `secret.key` opens every
  authenticator, recovery codes left, newest backup; read-only, exits 1 on a
  failure. `make reset` (`scripts.reset`): a verified backup, then the ledger
  and key moved aside for an empty start. `scripts.reset_authenticator`: a new
  authenticator and ten new recovery codes for a member, from the server, in
  one audited batch, stored only after a working code. `deploy/tailnet/check.sh`:
  the sidecar's containers, tailnet name, version and volume, then the doctor.
- **The log says which ledger it opened**, and warns when `secret.key` does not
  open its authenticators.
- **A member can make new recovery codes from the profile screen** (#289), with
  their password and a code from their current authenticator (not a recovery
  code); every old code goes, ten new ones are shown once, nobody is signed out.

- **A One-time Import through YNAB's API checks each account against YNAB's
  balance** (`#266`). What the import wrote, plus what it left out on purpose
  (starting balances skipped, rows outside the date range, duplicates
  skipped), is compared with the account's `balance` from YNAB, converted
  exactly from thousandths into the currency's own minor units -- so yen are
  whole yen. When they differ, the preview and the report name the account
  with both figures and the difference; when they agree, nothing is said. A
  balance the currency cannot hold exactly is named as unchecked, with why.
  Every account the import writes into is checked, created or existing: the
  figure adds up YNAB's rows, not the ledger's, so an account's own history
  does not move it. An import from the `Register.csv`, which has no
  balances, says nothing.

### Changed

- **A One-time Import through YNAB's API keeps the bank's own text** (`#265`).
  YNAB's `import_payee_name_original` -- what the bank wrote, before YNAB's
  rename rules -- is stored as the row's bank text, so Payee Naming Rules can
  suggest rules from years of YNAB history before the first statement import.
  The payee is still the name kept in YNAB. A row with no bank text (typed into
  YNAB by hand, or any row from the `Register.csv`, which has only clean names)
  stores none, where before it stored YNAB's clean name as if a bank had sent
  it. A part of a split takes its parent's bank text only when it kept the
  parent's payee, so one bank line is never spread across two payees for the
  suggestions to fold together. The report says how many bank lines brought
  their text (a split counts once) and links to the rules. YNAB's own
  `import_id` is read and carried with each row, and statements now match on
  it (`#264`, under Fixed). **A One-time
  Import made before this change still holds YNAB's clean names as bank text**,
  and the suggestions read them as such: undo that import in History and run it
  again from the API to store the bank's text instead.
- **Payee names and rules ignore accents, dash style and invisible spaces**
  (`#268`). `payees.fold` now applies NFKD and drops the combining marks, reads
  every Unicode dash (U+2010–U+2015, U+2212, U+FE63, U+FF0D) as `-` and
  no-break, narrow no-break and zero-width spaces, joiners and the BOM as a
  space, before the whitespace collapse and casefold it always had. So
  `Café Sol` and `CAFE SOL`, or a sort code written with hyphens and with en
  dashes, are one payee, in statement imports and the One-time Import alike.
  `contains`, `equals` and `prefix` rules compare both sides folded, and a
  literal rewrite cuts the accented spelling it matched, on whole characters
  only (`STRAS` does not cut half of `Straße`). A `regex` rule's
  pattern is never folded -- casefolding `\D` gives `\d` -- but it is now
  tried against the folded text as well as the bank's own words, raw first.
- **Payees that are now one name are listed, not merged.** The migration
  updates each payee's stored key; where two payees of one household now
  share one, it goes to the one with the most transactions (then the lowest
  id) and the others keep their old key. Payee lookups resolve through the
  same fold as the rules, so a third spelling finds that payee rather than
  becoming a third one. The groups appear on the Payees screen under
  *Spellings of one name* (`GET /households/{id}/payee-collisions`), sortable
  at their headings, and are merged only when somebody chooses the spelling to
  keep, through the existing payee merge, which brings the survivor's key up
  to date. A merge that fails part-way shows the error and offers only the
  spellings still there.
- **A committed One-time Import says how many rule suggestions are waiting**
  (`#269`). Once it commits, the report counts the household's groups of bank
  strings that look like one payee each -- the suggestions on Payee Naming
  Rules, all of them rather than the twenty the screen lists -- and says so in
  the same note, behind the same link: "12 groups of bank strings look like
  one payee each; make rules?". An import that brought no bank text, such as
  the `Register.csv`, says instead that rules can be suggested after the first
  statement import, unless earlier statements already left some. Over twenty,
  it adds "(the 20 largest are listed)", since the screen lists only those.
  The count is the Rules screen's own grouped query, run once per commit and
  never on a preview, and it is `rule_suggestions` in the report; if counting
  fails, the import stays saved and the report leaves the count out.

- **The sidecar deployment guide explains each step, and a troubleshooting
  page covers the ledger.** `deploy/DOCKER.md` section 3 now states the goal
  of the Tailscale access rule before its syntax and links Tailscale's own
  pages, says how to find the tailnet name and the version, explains what each
  command on the server does (with `nano` for `.env`), adds a check after each
  step and ends with a status report. New `deploy/TROUBLESHOOTING.md`: where
  the ledger is for each route, which ledger is open, why a fresh clone opens
  the old one, a deliberate reset, `secret.key`, getting back into an account,
  and two apps on one volume. Documentation only.

### Fixed

- **Income vs Expense opens in a tenth of a second, not half a minute** (#297).
  The check for "is this row a work expense's repayment?" ran once per row and,
  depending on the database's statistics, searched the household's whole
  ledger each time, so a 10,000-row ledger took 14 s per query and three
  queries per report. It now reads the repayments once, which stays fast
  whatever statistics the database holds. Its drill-through paid the same. No
  figure changes.
- **`make upgrade-check` prints the data directory**, as README.md and
  UPGRADING.md always said it did. It printed it only during a real upgrade.
- **The docs no longer say `secret.key` encrypts the recovery codes** (`#283`).
  They are hashes: a lost key leaves them working, and a test now signs a
  member in with one under a replaced key and re-enrols them.

- **A Windows-1252 statement keeps its `€` and curly quotes** (`#258`). ISO-8859-1
  decodes every byte, and it was tried before cp1252, so cp1252 was never
  reached and the bytes it uses for `€`, `“ ”`, `‘ ’`, `–` and `…` arrived in
  payee names as control characters, with no warning. cp1252 is now the
  reader of last resort, and the five bytes it leaves undefined are read as
  Latin-1 reads them one at a time, so a stray one no longer sends the whole
  file back to Latin-1; the preview warns when any such control character is
  in the text.
- **A UTF-16 statement can be imported** (`#263`). A file with a UTF-16 (or
  UTF-32) byte-order mark is read in that encoding instead of as Latin-1 with
  a NUL between every character, which found no columns and blamed the header
  row. An OFX file in UTF-16 is recognised as OFX. UTF-16 or UTF-32
  *without* a byte-order mark is refused with a sentence asking for the file
  saved again as UTF-8, rather than guessed at.
- **A debit written `12.50-` is read as a debit, not skipped** (`#261`). A
  trailing minus made the amount unreadable, it was read as zero, and the row
  was skipped as "this line moves no money". A sign at either end is now read,
  in both decimal conventions (`12.50-`, `1.234,56-`). A value signed at both
  ends (`-12.50-`, `(-12.50)`), and any money cell that holds something other
  than a number, is now a rejected line naming the cell and the column rather
  than a silent zero -- including the fee column. A running balance moves no
  money, so an unreadable one leaves that row without a balance and the
  preview warns about the column instead.
- **A minus sign that is not ASCII no longer turns a debit into money in**
  (`#262`). U+2212 MINUS SIGN, the figure, en and em dashes, and the small and
  fullwidth hyphen-minus were dropped as decoration. They are read as `-` in
  CSV, spreadsheet and PDF amounts, the PDF reader places such a number in its
  column as it does an ASCII-signed one, and a file signed only that way is no
  longer warned about as "every amount is positive".
- **A fresh YNAB Register.csv no longer asks about every row it already
  imported** (`#267`). A row's id was its line number and its text, so one
  transaction added above shifted every later id, and a repeat One-time Import
  offered each earlier row as a possible duplicate. The id is now the row's
  account, date, outflow, inflow, payee, category and memo, plus which of its
  identical twins in the file it is, so two identical rows stay two. Amounts
  count by their figure, not their text, so a plan re-exported with another
  currency format (`£2.50` or `2.50 £`, `€1.00` or `€1,00`) keeps its ids.
  The old line-number id is still recognised, so a ledger imported before this
  change is skipped as already imported on a repeat run of the same file. Two
  gaps remain. A row whose date was edited in YNAB gets a new id, so it is
  offered as a duplicate when within 3 days of the old date and imported a
  second time when further away. And a ledger imported before this change,
  re-exported with a row added above, still asks about each earlier row once.
- **A statement row in another currency is no longer imported as the
  account's** (`#260`). A `Currency` column (also `Moneda`, `Divisa`, `CCY`)
  and an OFX file's `CURDEF` -- or a transaction's own `<CURRENCY>` -- are now
  read and compared with the account's currency. A USD row staged into a EUR
  account used to become the same figure in euros. Now it is not imported: it
  is *skipped* when the file also holds rows in the account's currency (a
  multi-currency export, whose other rows belong to another account), and
  *rejected* otherwise -- and always rejected in an OFX file, which is one
  account, with the bank's `CURRATE` named but not used -- with a reason naming
  both currencies. A file whose every row is in another currency is refused
  with a sentence. A column naming what a purchase cost before conversion
  ("Original Currency", "Moneda origen", "Local Currency", "Transaction
  Currency") is not taken as the row's currency; among several candidates the
  one named for the account, bill or settlement wins, and if none does, no
  column is used and the preview says so. A cell that is not a three-letter
  code states nothing.
- **A statement of whole thousands no longer imports a thousand times too
  small** (`#259`). When every amount reads either way (`1.500`, `-2.000`),
  the decimal separator fell back to `.` without a word, so a Spanish rent
  account read EUR 1,500 as EUR 1.50. The account's country now breaks the tie
  (a comma for Spain, a point for the United Kingdom, from a short table in
  `app/countries.py`; a point when the account has no country or one not in
  it), and the preview says the separator was assumed, which one and why. A
  file that settles it itself is unaffected: an amount with cents, a balance
  column with cents, or a separator written twice (`1.500.000`), which is now
  read as the thousands one. When only the fee or balance column settles it
  and that disagrees with the account's country, the column is followed and
  the preview says so.
- **A reopened import still shows what reading the file could not settle.**
  The "the decimal separator was assumed" sentence and the older date-format
  warnings reached only the upload response; they were never kept on the
  batch, so reopening a staged import from the queue dropped them. They are
  now stored with the import and shown every time its preview is opened.
- **A statement imported after a One-time Import no longer adds every line
  again** (`#264`). Statement matching only looked at rows typed in by hand --
  no `import_id` -- and every One-time Import row carries `ynab:<ref>`, so each
  overlapping line was `created` and the account held the money twice. A row a
  One-time Import brought in is now offered as a twin like a typed one (same
  amount, up to four days apart), unless it is reconciled or a statement has
  already absorbed it. Matched that way -- by amount and date, not by the
  bank's key -- the preview says the row is from the YNAB history and asks for
  a check, because a new purchase of the same amount the day after the history
  ends looks just like its last row. Absorbing it gives the row the statement's key and keeps
  the `ynab:` key beside it, so running the One-time Import again still skips
  the row as its own instead of offering it as a possible duplicate. For a row
  YNAB had itself imported from the bank, YNAB's key
  (`YNAB:<milliunits>:<date>:<n>`) is stored in our statement key's shape
  (`ST:<minor>:<date>:<n-1>`), and the statement line with that key matches the
  row **exactly** -- even when its date was moved in YNAB beyond the four days.
  Exact keys are settled for the whole file before any line is matched by
  date, so an earlier line of the same amount cannot take that row first.
  A split's parts carry their parent's key but are not the bank's line, so they
  never take it. Undoing the statement import puts the `ynab:` key back.
  **One migration, `ef3af4e09c4a` -- lossy**: it adds the nullable
  `transactions.import_alt_ids`, and rolling it back drops the keys kept there.
  After a downgrade, a repeat One-time Import offers a row a statement absorbed
  as a possible duplicate again, and exact matches fall back to the four-day
  rule. A One-time Import made before this change has no YNAB keys stored, so
  its rows match by the four-day rule only; undo it and run it again from the
  API to store them.

## 0.5.1 — 2026-10-01

**Reversible: none** — no migration in this release. Check out `v0.5.0` and
restart to go back.

### Added

- **The container can run behind its own Tailscale node.** `deploy/tailnet/`
  holds a two-container compose file (the Tailscale image pinned, the app in
  its network namespace, no published port), the `serve.json` that proxies 443
  to loopback, and an `.env.example` for the auth key; the real `.env` is
  git-ignored. `deploy/DOCKER.md` is rewritten around the three ways to run
  it, chosen once at the top: on your own computer, on a server with Tailscale
  on the host, and on a server with Tailscale as a sidecar.

### Changed

- **`deploy/entrypoint.py` reads `SPENDTRACKER_HOST`** (default `0.0.0.0`, as
  before). In a shared network namespace that namespace is the tailnet node,
  so the hard-coded `0.0.0.0` would have put plain HTTP on `<node>.ts.net:8848`
  beside the HTTPS on 443. The sidecar compose file sets it to `127.0.0.1`.
- **Dependency floors raised** to what Dependabot proposed: alembic 1.20.0,
  uvicorn 0.54.0, regex 2026.9.10, xlrd 2.0.2, pdfplumber 0.11.10, Pillow
  12.3.0, pypdfium2 5.13.0 and pillow-heif 1.8.0; for development, pytest
  9.1.1, httpx 0.28.1, ruff 0.16.9, pip-audit 2.10.1 and datasette 0.65.5. CI's
  `actions/upload-artifact` moves from v5.0.0 to v7.0.1, the version the
  release workflow already used.

### Fixed

- **`deploy/DOCKER.md` passes the tree's own checks again.** It cloned the old
  repository's address, named a home directory in the restore example, and
  put `# comments` after commands in three shell blocks, which zsh reads as
  arguments when the block is pasted.

## 0.5.0 — 2026-10-01

**Reversible: clean** — one migration.
- `89c099d8239c` — clean: drops a column nothing reads and two indexes, and
  loses nothing (`#229`, `#238`).

### Security

- A mistyped password or code in a step-up form no longer signs you out. Those 401s now carry `X-Refused: proof`, and the client ends the session only on a 401 without it. Found while combining the review fixes, where step-up forms appear on three screens.
- **A sign-in's email and password are bounded** (`#202`): the address at 254
  characters and the password at 1,024, answered 422 before anything is
  recorded. A refused sign-in is written to `login_attempts` before the
  password is judged, and an unbounded address let a stranger park about a
  megabyte there per request. An address that will not fold is still counted,
  cut to the column's length.
- **A trusted browser signs in through a stranger's lockout** (`#203`). Five
  wrong passwords against a named account, or fifty across invented addresses
  from one place, used to lock the owner's own trusted laptop out too. A
  browser holding a live trusted-device record for the account it names has
  already proved the second factor, so it is now judged only against a
  ceiling of its own (twenty failures in the window) rather than the three
  ordinary arms; its failures are still recorded, and a stolen device cookie
  still cannot guess without limit. `compose.yaml` sets `FORWARDED_ALLOW_IPS`
  to the Docker bridge range, so behind `tailscale serve` the per-address arms
  are per tailnet peer again rather than one address for everyone.
- **A backup with `secret.key` in it asks for your password and a code**
  (`#204`). The zip then holds every password hash and the key that opens every
  member's authenticator, which is more than an agent key buys, and it was
  guarded one step lower: an owner's session cookie was enough. The keyed
  download is now `POST /api/admin/application/backups/{name}/download` with
  `include_key` and a step-up grant, spent before the file is located; the
  plain `GET` link serves the zip without the key only, and refuses
  `?include_key=true` in words. With the box ticked, the Backups list's
  Download opens the save panel, which asks for both factors and fetches the
  zip itself.
- **Making an owner asks for your password and a code** (`#205`). Inviting
  somebody as an owner, or promoting a member to owner, needed only an owner's
  session cookie, so a lifted cookie could mint a second owner account that
  survives every reset the real owner can make to their own credentials. Both
  now spend a step-up grant (`step_up_token` on `POST /api/admin/invitations`
  with `role: owner`, and on `POST /api/admin/users/{id}/role` to owner). A
  member-role invitation and a demotion do not. On the Admin screen, choosing
  Owner in a person's role opens a dialog asking for both, and the invitation
  panel asks for them when the role is Owner.
- **A pending sign-in and a step-up grant are spent once even by two requests
  at once** (`#206`). Both were read and then deleted, and two concurrent
  requests could both read the row before either deleted it: one stolen
  pending sign-in bought two code guesses, one grant two keys. Each is now a
  single `DELETE ... RETURNING` whose row count is the verdict, the
  compare-and-set the authenticator code already used.
- **`SPENDTRACKER_PUBLIC_URL` says where the instance lives** (`#207`).
  Invitation links, `/llms.txt` and the agent descriptor are built from it
  when it is set, instead of from the request -- which behind an untrusted
  proxy came out as `http://` and the proxy's address, a link `tailscale
  serve` does not answer. A value that is not an origin stops the boot. The
  README's new *Behind a proxy* section says what `FORWARDED_ALLOW_IPS` should
  be for the container, for `make serve` behind `tailscale serve`, and for
  `make serve` with nothing in front, where any local user could otherwise
  name their own address to the rate limiter.
- **A code or setup token with a non-ASCII character is refused, not a 500**
  (`#208`). `12345é` at any code prompt, or `é` as the setup token on a fresh
  instance, raised inside the constant-time comparison and left a traceback
  in the log. Both are now compared as bytes.
- **The cookies are named `__Host-st_session`, `__Host-st_device` and
  `__Host-st_pending`** whenever they are `Secure` (`#209`), and keep their bare
  names on an instance that has turned `Secure` off. Cookies are not isolated
  by port, so another service on the same host could plant its own session
  cookie and land the victim in its account; the prefix makes the browser
  refuse one that was not set securely, at `/`, with no domain. The name and
  the flag are one decision in `app/auth/cookies.py`, and every reader asks it.
  **After upgrading, everyone signs in once more**, and a trusted browser asks
  for a code once: the old cookies are no longer read.
- **Redeeming a recovery code revokes your live agent keys** (`#210`), as well
  as every session and trusted browser. A key minted from one of those
  browsers is in the same doubt when the phone is gone, and it is the quiet
  credential: it goes on working from wherever it was pasted. The sign-in says
  how many it revoked (`keys_revoked` on the answer) before going on, and the
  keys screen shows them revoked. Changing a password still leaves keys alone,
  by decision, and still says how many are live.
- **Auth housekeeping** (`#211`). An invitation link whose last step is refused
  because the address already has an account is now spent, so a link can
  test one address rather than as many as its holder likes; the owner sees it
  leave the list of outstanding invitations, and the log says why. Accepted,
  withdrawn and expired invitations are deleted thirty days after they ended,
  and their address is no longer copied into the audit log. Finishing setup or
  an invitation without ticking "I have stored my recovery codes" is refused
  by the server too, not only by the page. `config.py` no longer claims that
  losing `secret.key` ends every session; `deploy/DOCKER.md` says the
  container log holds the setup token until setup is done.
---

### Changed

- **No real statement excerpts or private references are left in the tree**
  (`#200`). The two-column PDF fixture is regenerated with an invented pension
  fund, amount and balances; the parser's docstrings and tests use an invented
  payee and document number; the receipt-corpus narration, first names, links
  into private notes and one machine's directory layout are reworded.
- **The project moves to `MarioLonghi-com/household-spend-tracker`** (`#227`).
  The repository address, the version check, the backup zip's instructions and
  the one-time import's issue link point there. Package names become
  `household-spend-tracker`; the display name stays "Spend Tracker", and every
  runtime identifier (data directory, database file, `SPENDTRACKER_*`, `stk_`,
  cookie names, sealed-secret derivation) is unchanged, so an existing install
  upgrades in place. `compose.yaml` pins `name: spend-tracker` so the ledger
  volume keeps its name whatever the checkout's directory is called
  (`deploy/UPGRADING.md`), and the image carries OCI labels. Issue numbers in
  this file are wrapped in backticks, and `SECURITY.md` states the supported
  versions and data paths as they are today.
- **The data-hygiene test guards more than names and IBANs** (`#201`). It
  accepts the new repository address and fails on the old one, and it now
  also catches first names and personal email addresses (as salted digests),
  pointers into private notes, the shapes of real secrets, binaries outside the
  fixtures and icons, PDF and XLS metadata, and unlisted account numbers beside
  an account word. Each detector is shown firing in its mutation test.

### Added

- **Community files for the public repository** (`#228`): a code of conduct,
  issue forms (bug, feature, agent feedback) that ask for no real data, a
  pull-request checklist, `CODEOWNERS`, release-note categories,
  `.editorconfig` and `.gitattributes`. `CONTRIBUTING.md` says how to run the
  suite away from a real ledger, where to file what, and that contributions
  are accepted under AGPL-3.0-or-later. The README gains badges and one
  "what it is, and what it is not" section; `make image` and `make compose`,
  which never had rules, leave `.PHONY`.
- **The test suite runs in parallel, and hashes passwords at test cost**
  (`#241`). `tests/conftest.py` swaps in a low-work-factor argon2id hasher
  (and re-makes the dummy hash with it, so "no such user" still costs what a
  wrong password does), gives each pytest-xdist worker its own data
  directory, and turns off fsync on the throwaway databases; the `client`
  fixture disposes of its engine. `pytest-xdist` is in `requirements-dev.txt`.
  No change to `app/`.
- **CI reshaped for the public repository** (`#242`). `tests.yml` runs in tiers
  behind a path gate, runs the suite under xdist, runs a tree in full once
  (`green-<tree>` records) and reports one required check, `ci-ok`.
  `release.yml` refuses a tag whose tree has not passed, names the tarball
  `household-spend-tracker-<version>.tar.gz` with an unversioned
  `household-spend-tracker.tar.gz` beside it, publishes the image to
  `ghcr.io/mariolonghi-com/household-spend-tracker`, and attests both. New:
  CodeQL, OpenSSF Scorecard, dependency review. Dependabot opens one grouped
  pull request per ecosystem a week, after a seven-day cooldown.

### Fixed

- **Running the migrations in-process no longer silences the app's logging.** `migrations/env.py` called `fileConfig` with its default, which disables every logger that already exists. Found while cutting this release: the log tests failed whenever xdist put a migration test before them on the same worker.
- **Committing an import a second time marked it failed** (`#212`). A
  double-click, a retried request or an agent key committing an applied import
  was refused, but the refusal left the batch `failed`, which History cannot
  undo while its rows stay in the register. Opening an applied import rewrote
  every line as a duplicate of itself and cut its rows off from *Where did this
  come from?*. The import routes now refuse anything but a staged import before
  touching it, and the batch keeps its status.
- **History credited an import to whoever staged it, not whoever applied
  it** (`#213`). When a key, or another member, commits a staged import, the
  batch now records who applied it: History names the key beside the person
  ("via Ledger Bot (bookkeeper), which applied it"), the sentence ends
  "Applied by Bob.", and the agent filter and the per-key filter find it.
- **An agent key could attach a statement to any batch in its household**
  (`#214`), a typed edit, a key issuance or somebody else's import included.
  `POST /api/agent/v1/imports/{id}/document` now takes only an import that key
  or its person staged, staged or applied, and only once.
- **The agent's categorise route changed reconciled rows** (`#215`) that the
  register refuses to edit. A reconciled row is now left alone and listed in
  the answer's new `locked`, the way a transfer leg already is.
- **The test guarding what an agent key may never reach missed some routes**
  (`#217`): membership, keys, `/admin`, the one-time import and creating a
  household are now named in it, and it fails if a name stops matching a real
  route. No agent route crossed the line. The reconciliation notes no longer
  claim a row can only be locked by a reconciliation: the register's panel
  can lock one by hand, and they now say so.
- **An OFX amount of `NaN` turned a statement upload into a server error**
  (`#218`). `NaN`, `sNaN` and `Infinity` in `<TRNAMT>` are now one rejected
  line, "no usable amount", and the rest of the file stages.
- **Searching for `%` or `_` matched every row** (`#239`), in the register's
  search and the agent's id-prefix lookup. Both now treat what was typed as
  text, so "100%" finds "100% cotton" and "ord_" finds only ids starting with
  it.
- A currency code that is three characters but not three letters (`€€€`,
  `12A`) is refused with a 422 on households and accounts; money already
  stored with such a code renders as plain text, and a screen that fails to
  render shows the error under a working menu instead of blanking the page (`#193`).
- API responses that set no caching of their own now send `Cache-Control:
  no-store`, so the ledger is not left in a shared browser's disk cache after
  sign-out. Receipt images keep their long cache (`#194`).
- Receipt previews dropped or pasted into a transaction or the Receipts screen
  are released when the upload finishes or the panel closes, instead of staying
  in memory until the tab is closed (`#195`).
- A refusal that is not JSON -- an HTML 502 from the proxy while the server
  restarts, or an HTML 401 -- still signs the browser out on a 401 and shows
  the status instead of `Unexpected token '<'`; uploads the same (`#196`).
- The household named in an `?open=…&household=…` link is accepted only as an
  id, and the receipts badge asks about the household actually on screen,
  encoded, rather than whatever the link carried (`#197`).
- A shared browser forgets more at sign-out (`#198`): `/snap`'s queue of
  photos waiting to upload and the household it last used are cleared, and a
  parked photo is sent only by the person who took it; the register's and the
  reimbursements report's remembered filters, search included, are forgotten
  at sign-out and when somebody else signs in (appearance, menu and column
  widths stay); the authenticator secret leaves the enrolment screens once the
  code verifies; and the sign-in, setup and invitation fields carry
  `autocomplete` hints (`username`, `new-password`, `one-time-code`).
- Deleting a transaction, a category or a category group, detaching a
  receipt from a transaction, and disabling a person, changing their role or
  revoking an invitation on the Admin screen now ask first, naming what they
  act on (`#199`).
- The YNAB client and the upstream version check follow no redirect, so the
  YNAB token can no longer be forwarded to another host, and the YNAB answer
  is read against a two-minute deadline rather than only a per-read timeout
  (`#219`).
- A crafted amount cell in a YNAB `Register.csv` no longer ties up a CPU
  worker: the trailing-symbol strip is a loop rather than a quadratic regex,
  and an amount longer than 64 characters is refused (`#220`).
- A statement file of junk rows is refused in a moment instead of holding a
  CPU worker for minutes: dates try the sniffed format and ISO before the long
  list, more than 1,000 rows with no readable date refuse the file, and so do
  more than 200,000 rows (`#222`).
- A malformed answer from YNAB's API -- a string or a boolean where an amount
  belongs, a record with no id, JSON nested too deep to parse -- is refused
  with "YNAB's answer could not be read" instead of a server error; the shapes
  are checked once, where the answer comes in (`#223`).
- A request that fails validation no longer has each failing value echoed
  back in the 422 (the YNAB token among them), and a statement, register or
  accounts file that cannot be read is refused with a fixed sentence rather
  than the reader library's own message, which is logged at DEBUG instead
  (`#224`).
- "Check upstream" reads at most 1 MiB of GitHub's answer, and `make restore`
  refuses a backup zip whose members inflate past a ceiling (16 GiB for the
  database, 64 KiB for the others), removing what it had written (`#225`).
- `make seed` (`seed_demo --reset`) refuses a database that holds anyone but
  the demo owner, printing the path it resolved; `--force` goes ahead only
  after that path is typed back (`#226`).
- **Only the owner can undo a one-time import** (`#216`), as only the owner can
  run one; a member asking is refused with a 403 that says so. Undoing that
  undo -- which is the import again -- is the owner's too. Every other batch,
  ordinary statement imports included, stays undoable by any member.
- **A second commit of the same one-time import is a 409, not a 500** (`#235`).
  Two commits of one plan at once -- a double click, a retry after a proxy
  timeout -- used to end in an unexplained server error for the second. It is
  now told the rows were imported by another request a moment ago. Rows are
  written 500 to a savepoint, so a refusal the database makes at write time
  fails that row alone, as a service refusal already did, rather than the
  whole import.

### Performance

- **Statement text is cut to its column on import, and two regexes read long
  runs in linear time** (`#221`). A payee is kept to 300 characters and a memo
  to 500; one planted 128 KiB cell used to make every open of the Identifiers
  and Payee-suggestions screens take minutes.
- **Re-applying payee rules runs the rules once per bank string, and Apply
  no longer works the plan out a second time** (`#231`). At 40,400 rows a plan
  took 4.7–6.6 s and 122 MiB, twice per click; it is now 0.2–0.6 s and
  18 MiB, and the Apply after a preview reuses it while nothing has been
  written. A plan moving more than 32,766 rows no longer fails with "too many
  SQL variables"; the same limit is lifted from the reimbursement claims
  report and the reimbursement check in transfer matching.
- **Suggested identifiers read each merchant once and the newest 5,000
  texts, and count pairs only when asked** (`#232`). A per-row reference is
  folded off before a text is read (never a run of four digits, so account
  and card numbers survive), and the list is served without running the
  transfer matcher; the Accounts screen shows it at once and fills in *Would
  link* from a second request, which the Transfers screen's line uses too. At
  40,000 rows the Accounts screen's request went from ~1.4 s of CPU to ~0.15
  s. *Mentions* now counts rows among the newest 5,000 distinct texts.
- **The audit log is written in batches** (`#229`). Every change row was its
  own `INSERT … RETURNING` round trip, because `changes.seq` is made by the
  database; a flush that logs 500 transactions now sends one INSERT for the
  log instead of 500. The order undo replays in is unchanged.
- **Undoing an import that created its account no longer reads the log once
  per row** (`#230`). The check for rows a later batch added asked which batch
  made each transaction separately -- 208 reads of the log to undo a 200-row
  one-time import, 2,008 for 2,000. It is now one grouped read per table and
  per 500 rows: 9 reads for either.
- **An undo is replayed a chunk at a time, and the undo confirmation shows a
  page of rows** (`#234`). Undo read every change row of the batch, with both
  row images, before replaying any; it now reads and flushes 2,000 at a time
  inside the same transaction. The confirmation's *Every row it changed* lists
  the first 200 and says how many there are in all; the count it asks you to
  confirm is still the whole batch. `GET …/batches/{id}` takes `limit`
  (default 200, at most 1,000) and `offset`, and describes a large batch from
  a count per table rather than from every row.
- **Six reads stop walking more than they need** (`#238`). The members list's
  count of transactions each person entered reads the household's own log
  through a new `ix_changes_household_table_row`, not every household's. The
  History list decides which single edits to hide one batch at a time instead
  of counting every change on the instance per page, and says a bulk edit from
  a count rather than from its rows' images. The transaction panel's *Where
  did this come from?* finds its import line through a new
  `ix_import_lines_transaction_id`. The flow reports (Income vs Expense and
  what builds on them) start from the household rather than from the
  transfer-id index, which the planner had preferred once statistics existed.
  The agent's insights totals filter the rows they add up directly rather than
  through a list of ids. The database runs with `synchronous=NORMAL`, SQLite's
  setting for WAL -- a commit no longer waits for the disk, a crash of the
  app loses nothing, and a power cut can lose the last moments but not the
  file -- a 32 MiB page cache per connection and temporary tables in memory.
  The three single-column `transactions` indexes the review suggested dropping
  stay: nothing showed them unused.
- **A statement upload no longer freezes the server while it stages** (`#233`).
  The database half of four `async` routes -- statement staging, the accounts
  CSV import, the receipt store and the recogniser's account match -- now runs
  on a threadpool worker, so `/api/health`, the register and sign-in answer
  while a 3,000-line statement is being staged.
- **Imports, bulk edits and reimbursement links hold the write lock for far
  less** (`#236`). The one-time import reads the payees it needs once and makes
  the new ones without a flush each, and links transfers with one read of
  payments and rejections for all pairs; a statement of distinct descriptors
  no longer looks up, flushes and asks the history of each new payee; a bulk
  edit, the agent's reimbursement PATCH and linking many expenses to one
  payment flush once instead of per row. Measured: a 500-row one-time import
  2,472 -> 1,032 statements, a 290-row bulk edit 1,750 -> 302, linking 200
  expenses 802 -> 204; what remains per row is the audit log's change insert.
- **The reconcile worksheet, the categorisation review and the register
  build far less to answer** (`#237`). The worksheet reads its five columns
  instead of a `Transaction` per row, and asked without a date it now stops 45
  days after the last statement (the screen always sends one). The agent's
  categorisation review groups by payee and category in SQL and fetches at
  most `limit` rows of each list, with its totals, from one windowed read
  (3.3 MiB -> 0.2 MiB at 5,000 rows). The register reads its page once,
  running balance included, and writes the JSON straight from the columns
  rather than validating every row into a model and serialising it again
  (17.2 -> 7.1 MiB at 5,000 rows; byte-identical output). It still returns
  every matching row by default: the screen does not page.
- **Six smaller efficiency fixes** (`#240`). A payee merge rewrites its rows 500
  at a time (25 -> under 20 MiB for 2,000 rows, every move still logged); the
  setup gate asks the database once after setup instead of on every `/api`
  request, and off the event loop; transfer pairing compares a row only with
  the same-amount rows inside the five-day window, and reads what each row's
  text names once; the YNAB wizard's category suggestion skips categories that
  cannot score high enough before scoring them in full; a repeat one-time
  import reads the ledger's rows as columns; and a write refused because the
  database is locked by another one is a 409 "try again", app-wide, not a 500.

## 0.4.0 — 2026-09-30

**Reversible: none** — no migration in this release. Check out `v0.3.1` and
restart to go back.

### Added

- **One-time Import from YNAB** (`#183`). A household owner brings a YNAB
  plan's history in once, from the export (the zip or its `Register.csv`; a
  `Plan.csv` on its own is refused) or from YNAB's API with a personal access
  token that is used for that request and never stored, logged or put in the
  audit log. YNAB accounts map one to one onto existing accounts in the plan's
  currency, new ones or nothing; categories map many to one, with *Ready to
  Assign* and *Uncategorized* fixed to no category. Transfers with both sides
  imported arrive linked; splits arrive as separate rows; flags can go into
  the memo; everything arrives uncleared. A dry run lists the rows that look
  like ones already in the ledger, to skip or import each. The import is
  partial -- a bad row is reported, not fatal -- and is one batch, so one undo
  in History takes it all back out, the accounts, categories and payees it
  made included. History reads "One-time Import · YNAB (CSV)" or "(API)".
  A row it brought in says so in the register's *Where did this come from?*
  (the workflow, the file or plan, the date) instead of "entered by hand".
  The Import screen points at the One-time Import until one has been done in
  the household (an undone one does not count), through a new read-only
  `GET /api/households/{id}/one-time-import/history`, and links to *How
  import works*, which has a section on it.
- **A category group can be renamed or deleted from its heading** (`#184`). On
  the Categories screen, pressing a group's name opens it: change the label, or
  delete the group. Only an empty group can be deleted — archived categories
  count, though the screen hides them — and a refusal says so in the alert at
  the top of the panel. The delete is an entry in History, and Undo there puts
  the group back as it was.

### Changed

- **Tab titles name the page and the household** (`#189`): "Spend Tracker -
  Accounts - Casa Doe", the page as the menu names it. The household's own page
  says its name once; Sign in, Set up, Invitation and New household name
  themselves; `/snap` adds the household once it knows it.
- **Transactions: a Categories filter replaces the "Needs a category" checkbox**
  (`#188`). It is a grouped multi-select like Accounts: tick categories one by one
  or a whole group from its heading. Its first tick, **Needs a category**, is
  the old backlog: rows with no category, transfers excluded, with a count
  beside it. Ticks add up, so Needs a category plus Groceries shows both. To
  get the backlog alone, press Select none; it still sorts oldest first. The
  register API takes a repeated `category_id` and a `categorised` flag, which
  combine with `uncategorised` as alternatives. A filter popover near the right
  edge of the screen now opens leftwards, unless that would put it under the
  sidebar (`#160`).

- **The household's part of the menu is reordered** (`#185`): Accounts,
  Transfers, Categories, then a *Payee* heading -- words, not a link -- over
  Payee Merge (the payee list, formerly "Payee"), Payee Categorisation and
  Payee Naming Rules. At both widths; nothing was added or removed.

### Fixed

- **Undo could fail with "FOREIGN KEY constraint failed"** when a batch had
  created both an account and its "Transfer : …" payee (found on `#183`). Nothing
  told the database session that the payee must be deleted before the account,
  so the order was left to chance. Both are now related in the model, and a test
  checks that every restricting key on an audited table is known.

---

## 0.3.1 — 2026-09-30

**Reversible: none** — no migration in this release. Check out `v0.3.0` and
restart to go back.

### Changed

- **CI runs each job on a pull request only when the change touches what it
  checks** (`#147`, `#159`, `#174`). The tests marked `repo_wide`, the browser tests
  and `release-ready` still run on every pull request; a push to `main`, the
  Monday schedule and any change to the workflow itself run everything.
  Dependabot no longer rebases its pull requests until asked with
  `@dependabot rebase`.

- **Example data no longer comes from a real ledger.** Merchant names, order
  and booking references and a card's issuer prefix in tests, docstrings, the
  demo seed and two UI hints were copied from real statements; they are now
  made up with the same shape, so every parser and matcher sees what it saw
  before. `test_data_hygiene` keeps its name denylist as salted digests rather
  than the names themselves. Nothing the app runs changed.

---

## 0.3.0 — 2026-09-30

**Reversible: none** — no migration in this release. Check out `v0.2.1` and
restart to go back.

### Added

- **The desktop menu folds away** (`#161`). A narrow rail between the menu and
  the page hides the menu and gives the page the full width; pressing it again
  brings the menu back. The choice is remembered per browser and holds while
  moving between screens. On a phone nothing changes: the menu is still the
  drawer.

- **Accounts can be imported from a CSV file, and the template downloaded**
  (`#146`). The template is the header row and nothing else: `name` and `type`
  are required; `currency` (blank means the household's), `institution`,
  `country`, `opening_balance`, `opening_date` (YYYY-MM-DD), `iban` and `note`
  are not. Comma, semicolon or tab, in UTF-8 or Windows-1252. Every row goes
  through the same checks as the form, and a preview says what is wrong with
  each line by its line number before anything is written. **All or none**: one
  row that cannot be imported refuses the file, because a half-imported list is
  one whose corrected second attempt duplicates the first. Amounts are read
  exactly — `12.345` in euros and `1,234.56` are refused rather than rounded or
  guessed. The import is one entry in History, *Account import*, and one undo
  takes back the accounts, their opening balances and their IBANs. It starts
  from **Import from a file**, beside *Add an account* on the Accounts screen.

### Changed

- **The menu is tighter and only its pages scroll.** Rows are a little closer
  together, headers and pages are both 14px, and the menu has no border of its
  own beside the fold rail. When it does have to scroll, the
  scrollbar is thin and only shows while the pointer is over it, and who is
  here and Sign out stay pinned at the bottom.

- **How receipts are stored is two choices now, each with its size** (`#162`).
  The Household page's checkbox sat under its label rather than beside it, and
  it only said what keeping originals costs once it was ticked. It is now two
  cards -- *Readable copies only* (about 33 KB a receipt, recommended) and
  *Also keep the original file* (about 2 MB, roughly 70x the space) -- with one
  short warning when the heavy one is chosen. What is saved is unchanged.

- **Snap a Receipt opens in a new tab** (`#168`). The menu link used to take the
  ledger's own tab away to `/snap`; the app now stays where it was.

### Fixed

- **The Transactions accounts filter opens over the register** (`#160`). It
  hung off the right edge of its button, so from the left of the filter line
  it opened leftwards under the menu on a desktop and off the screen on a
  phone. It now opens rightwards, the way the income-and-expense report's
  pickers already did.

---

## 0.2.1 — 2026-09-29

**Reversible: none** — no migration in this release. Check out `v0.2.0` and
restart to go back.

### Fixed

- **The release check's own test failed in CI's checkout.** It walked this
  repository back to its first commit, and CI clones one commit deep, so there
  HEAD *is* the root and no migration looked added. It passed on every full
  clone and failed on the 0.2.0 release PR. It now builds a two-commit history
  of its own. Nothing the app runs changed.

---

## 0.2.0 — 2026-09-29

The first tagged release. Everything since `0.1.0`, which `main` carried but
was never released.

**Reversible: lossy** — eight migrations, in the order they run. Five of them
lose something if rolled back; restoring the backup is the only faithful way
back past any of those.

- `b4c9e1d70a25` — **lossy**: every rewrite rule a household has written. No
  transaction and no payee is touched: a rule is a recipe, never a row of
  money (`#58`).
- `c8a1f6b30d47` — clean: only which households had turned keep-original on.
  No receipt is touched, and the environment variable goes back to being the
  only answer (`#62`).
- `a3f1c9d27e40` — **lossy**: drops every account identifier typed in since
  (`#66`).
- `b7d2e5a91c63` — **lossy**: drops each account's chosen statement product
  (`#68`).
- `c3e8a1f05d72` — clean: drops two indexes and loses nothing (`#100`).
- `db3cf4a5f9d3` — **lossy**: drops how each transfer was linked and every
  pair marked *not a transfer*; the links themselves stay (`#131`).
- `ecc9b154764f` — **lossy**: forgets every ignored identifier suggestion, so
  they are offered again; nothing in the ledger changes (`#130`).
- `a4c7e19d2b86` — **lossy**: drops every work-expense flag and every link to
  the payment that repaid it; the transactions themselves stay.

### Added

- **Work expenses, the payment that repaid them, and a Reimbursements
  report** (`#142`). A row of money out can be flagged as something work
  should pay back, linked to the payment that did, or written off — from the
  transaction panel, or for a whole selection from the bulk banner, where
  *Link as reimbursement* ties many expenses to one payment in one undoable
  act. Flagging works on a reconciled row, because whether work pays is
  decided long after the statement is ticked off. The register filters by it
  and marks a flagged row with a W. The report, under Reports, says what work
  owes, what came back, what was written off and what arrived unmatched,
  with the outstanding rows, each payment with what it repaid, and a
  by-month table; several currencies at once, each on its own line and never
  added together, since the ledger stores no rates. A row opens its details,
  and the screen remembers its currencies, dates and sorts. Income v Expense
  now leaves work expenses and their repayments out, and says how many: money
  that comes back is not spending. The transfer matcher leaves them alone
  too, because an employer repaying a card purchase looks exactly like a
  transfer on amount and date.
- **An agent has five jobs it can do here** (`#134`): file receipts against
  rows, review categorisation, flag work expenses read off a corporate
  portal, report across countries and currencies, and link the transfers the
  matcher missed. New routes match evidence to rows without storing
  anything (amounts compared exactly and only in their own currency), read
  the register, review categorisation per payee, run the reports, list the
  rates the household actually got, flag work expenses and link or rule out
  transfer pairs. A pair an agent links is recorded as the agent's, never
  counts as history, and is listed for a person to keep or unlink. An agent
  still cannot unlink or delete anything. `agent/README.md` and `/llms.txt`
  are organised around the five jobs, and the sample client and MCP server
  offer a tool per job.
- **The agent API explains itself** (`#36`–`#50`, `#57`). An unknown `/api/` path
  is a JSON 404 rather than the web app; the manifest says how to
  authenticate and what every route returns; a key sent in the wrong header
  is told so; `/.well-known/spend-tracker-agent.json` describes the software.
  A staged import says what it noticed — rows it skipped as duplicates, card
  repayments landing as income, a declared row count or total that does not
  match — in a few hundred bytes instead of the request handed back. Rows can
  be found by external id, an import row can carry its category, rows
  already in the ledger can be recategorised in one batch, receipts can go
  up as a binary body or a batch, and an import can keep the document its
  rows were read from. An import an agent staged and nobody committed expires
  after seven days. History and the transaction panel say which key a person
  acted through.
- **Account identifiers, and statements that find their own account** (`#66`,
  `#67`). An account can hold its IBAN, account and card numbers, the names a
  bank uses for it and the tag its bank puts in a download's name; a
  household can say how banks spell each holder. The Import screen picks the
  account a file names, or says when the chosen one is not it.
- **Transfers are found, linked and kept out of the report** (`#70`, `#71`). Two
  rows from two statements become the legs of one transfer, each keeping its
  own date and bank words, with the rate stored across currencies. Pairs a
  descriptor or past links vouch for link at import; the rest wait on a
  Transfers screen, where several can now be ticked and linked in one go
  (`#126`).
- **Statements that hold several accounts, charge fees and overlap** (`#68`,
  `#69`). An account takes one product of a mixed file (Revolut's checking and
  savings pockets), so the other rows are skipped rather than landing in the
  wrong account. A fee becomes its own row under *Bank fees*, pending rows
  wait until they settle, and the running balance is checked, both within
  the file and against where the ledger left off.
- **How import works** (`#73`), under Admin: every path a statement can take,
  in the preview's own words. A test fails when the importer grows an outcome
  the page does not explain.
- **Suggested identifiers** (`#130`). The Accounts screen lists identifiers the
  register already uses and nobody has added — words on the far side of
  transfers a name or a person linked, IBANs and card numbers that pass their
  check digits, masked card numbers, UK `A/C` and sort-code numbers, Spanish
  CCC and contract numbers, quoted pocket names, an account's own name
  without its bank, and the tag every statement file of an account carries —
  each with how many rows mention it and how many transfer pairs adding it
  would link, counted by the matcher with nothing written. Add or Ignore; an
  ignored one is not offered again. The Transfers screen says how many pairs
  they would link between them, and the Import screen offers an unrecognised
  file's tag for the account a person picks. Never added by itself.
- **Payee rules you can check before trusting** (`#59`, `#60`, `#61`). The rule
  panel says what a pattern is matched against and shows what it would
  match on this ledger; payees that differ only by a reference number are
  grouped and offered as rules, largest first; and a new rule can be
  re-applied to rows already in the ledger, previewed first, one undo for
  all of it, leaving rows somebody corrected by hand alone.
- **A payee rule can rewrite instead of naming a payee** (`#58`). `SQ *`,
  `PAGO MOVIL` and `COMPRA INTERNET` are payment rails, not shops, so there is
  no one payee to map them to. A rewrite rule takes the rail off and the
  mapping rules run against what is left, which composes: one `COMPRA INTERNET`
  strip rule plus an existing `AMAZON` rule covers the whole family.
- **Whether receipts keep the original upload is a household setting** (`#62`),
  defaulted off — which is what every install already did.
  `SPENDTRACKER_RECEIPTS_KEEP_ORIGINAL` still works and is now a floor.
  Greyscale and 1-bit conversion were measured and **not** built: greyscale
  saves 2.3%, and the thresholding that would save more either destroys the
  photograph or comes out larger than colour.
- **The register filters by amount, Cleared, Source and *Needs a category***
  (`#54`, `#123`). One amount box matches every money column in every currency;
  *Needs a category* sorts oldest first, because a backlog is worked forward.
  The date range steps back and forward by its own length, and a skip link
  jumps the filters to the rows (`#53`).
- **The register remembers its filters and sort** per browser and household,
  and gains a select-all box, a text-size step, a column showing either leg
  of a transfer, and columns that widen when their heading is dragged (`#74`,
  `#143`). A filter a report sends you to is shown over the remembered ones
  and never written into them.
- **The import preview numbers the file the way its Line column does** (`#128`).
- **A backup can be downloaded, saved to Drive or Dropbox, and deleted** (`#133`).
  Each backup on the Application screen downloads as a zip laid out like a
  `make backup` folder, with a manifest and a README telling whoever opens it
  next what it is, how to read it and how to restore it. `secret.key` goes in
  only when the box is ticked. *Save to Drive/Dropbox* uses no keys: the share
  sheet, saving straight into a synced folder, or download-then-upload,
  whichever the browser has. Delete asks first, and says so when it is the
  newest or the only backup.
- **`make restore` takes what the screen makes** (`#133`): a folder, a zip or a
  bare `.sqlite3`, with `KEY=` for one that carries no key. It now opens a real
  authenticator secret with the key before moving anything, and refuses the
  wrong key unless told `--without-key`.
- **The Application screen and `/api/health` say which commit is running.**
  The version cannot tell two builds of 0.2.0 apart. The screen shows the
  short SHA, branch, commit time and whether tracked files had changed at
  start; `/api/health`, which answers without a session, gives the short SHA
  only. A release tarball or image without `.git` carries it in
  `app/build.json`.
- **The Application screen answers "which process, which database"** (`#51`,
  `#52`): process id, SQLite version and journal mode, the database path, each
  with its own actions beside it. The log view opens at its newest line.
- **Three log files** — `app.log`, `access.log` and `sql.log` — so the one
  that can hold the ledger in plain text is never the one somebody is asked
  to send. Rotated files are named for when they were closed, lines carry
  milliseconds and a UTC offset, and turning logging down is recorded in
  every file before it goes quiet.
- **The upgrade drill** (`#63`): `make upgrade-check`, `make backup`,
  `make restore`, `make upgrade`, and `deploy/UPGRADING.md`. The backup runs
  `PRAGMA integrity_check`, reopens the copy and counts its rows; the upgrade
  opens a real sealed TOTP secret with `secret.key` afterwards, because the
  wrong key leaves every row readable and every authenticator refused.
  `--keep N` prunes after verifying, and `--method backup` preserves page
  numbering for an off-site copy that deduplicates.
- **A container** (`#63`): `Dockerfile`, `compose.yaml` and
  `deploy/DOCKER.md`, Chainguard base by default with a `PY_BASE=` /
  `PY_RUN=` bypass. It runs as non-root on a read-only root, and the
  entrypoint says when a volume is owned by the wrong user and repairs it
  with `--fix-ownership`. CI starts the image against a fresh volume on both
  bases, not just builds it.
- **`make serve`** (`#63`) — uvicorn without `--reload`, keeping the loopback
  bind that makes `tailscale serve` the only way in. **`make install-prod`**
  installs the runtime dependencies alone (a first step toward #46).
- **`make version`** (`#63`), moving every copy of the version together — the
  three files and, since 0.2.0, the two in `client/package-lock.json` — with
  `tests/test_version.py` failing when they drift.
- **A pull request into `main` has to be a release.** CI's `release-ready`
  job refuses one until the version is past the newest tag, the CHANGELOG
  has a dated section for it with nothing left under Unreleased, and every
  migration added since `main` is named in it; the release job checks the
  tag against the CHANGELOG too. README → *Cutting a release*.
- **`make audit`** (`#63`) and a CI job for it, on every change and weekly.

### Changed

- **Transfer matching weighs its evidence** (`#125`, `#127`, `#131`). A row with a
  category is not a transfer: never paired, never waiting, never linked on
  import, and the Waiting list can categorise rows one at a time or ticked
  together. Among same-day rivals, the pair whose two descriptions share the
  most words wins; joining words and the Spanish transfer words do not
  count. Each link records how it was made, and only a link a name or a
  person vouched for counts as history for the next; money out of a card,
  and a row naming someone who has paid the household, are never linked
  without asking. An unlinked pair, or one marked *Not a transfer*, is not
  offered again, and *Linked by history only* lists the links nothing
  vouches for, with Unlink and Keep.
- **A holder's name matches however the bank writes it** (`#132`): reordered,
  with middle names dropped, as initials, or cut off at the bank's field
  width — including when a memo follows the cut. The Accounts screen shows
  what each name catches. A holder only ever makes a pair *suggested*.
- **A transfer leg has no category** (`#124`). The server refuses one, and a
  bulk *Set the category* skips legs and says how many.
- **The register is called Transactions**, as the menu always said (`#143`).
  *Add transaction* opens a menu holding the transfer form, the currency
  toggle sits by the heading, the accounts picker is labelled, and while
  rows are selected their sums and bulk acts are pinned to the bottom of the
  screen (`#144`). Every filter is one height and one type size, 16px on a
  phone so iOS does not zoom on focus (`#145`).
- **Payee Naming Rules and Payee Categorisation are two screens** (`#65`), so
  the rules are no longer under hundreds of payees.
- **The agent's receipt link refuses to move a receipt** already on another
  row unless asked with `move: true` (`#134`), and the agent's receipt batch
  has a 32 MB whole-body ceiling (`#83`). Both are contract changes for agents.
- **Large ledgers are faster** (`#100`–`#105`). The ledger is indexed by payee
  and by transfer account, and housekeeping runs `ANALYZE`; committing,
  staging and undoing an import, the History list and the transfer sweep
  each read what they need once rather than per row.
- **The default data directory is outside the checkout** (`#63`):
  `~/.local/share/spend-tracker`. An existing `./data` still works and is not
  moved. `git clean -xdf` deletes ignored files, `data/` is ignored, and that
  command used to take the ledger and `secret.key` with it.
- **`make lan` keeps the API docs off** (`#95`). It serves as production; `make
  lan DOCS=1` opens `/api/docs` to the network and says so.
- CI now checks pull requests into `dev` as well as `main`, and no longer
  leaves a usable token in `.git/config` for every step after checkout. The
  release job that holds a write token installs and runs nothing, and the
  Node build stage is pinned by digest (a first step toward #46).
- **Dependencies** (`#135`–`#141`, applied on `dev` rather than the `main`
  branches Dependabot opened them against): uvicorn >=0.53.0, SQLAlchemy
  >=2.0.54 (resolves to 2.1), python-multipart >=0.0.32, argon2-cffi >=25.1.0,
  pytest-cov >=7.1.0; client @tanstack/react-query 5.104, jsdom 30.
  Dependabot now targets `dev`.
- **Node must be ^22.22.2, ^24.15 or >= 26**, not ^20.19: jsdom 30 refuses
  older versions and the client tests then fail. `make preflight` checks it.

### Fixed

- **Re-proving it is you** (`#78`–`#82`, `#116`). Replacing the authenticator needs
  a code from the current one (or a recovery code), not just the password.
  Changing the password also forgets trusted browsers, pending sign-ins and
  step-up grants, and says how many agent keys are still live. Password
  re-checks on the Profile screen are rate limited. One authenticator code is
  spent once even when two requests race for it, a burst of wrong passwords
  gets no more than the budget, and a burst of failed sign-ins no longer
  runs the connection pool dry and stalls every request.
- **Household scope and undo** (`#76`, `#77`, `#97`–`#99`). An import or receipt
  replacement can only touch the household in the URL, and the audit hook
  refuses a change stamped with another. Undo refuses to bring back a revoked
  agent key or invitation, or a receipt whose bytes have been swept.
  Deleting a category clears payee defaults as logged changes, so undo
  restores them. Account names differing only by case are a conflict, not a
  500 on the next transfer.
- **Hostile or oversized files** (`#83`–`#90`, `#119`). A request body over its
  route's ceiling is refused before anything reads it. Parsing and image
  work run on a two-wide pool off the event loop, so one slow file no longer
  stalls every request. Receipts are decoded once at display size and PDFs
  sized before they render; PDF statements have page and work limits, a
  sparse `.xls` is read by its cells, unclosed OFX tags read in linear time,
  and an oversized cell or figure is a sentence, not a 500.
- **What leaves the box** (`#91`–`#94`). The `/db` snapshot no longer carries full
  account numbers in the audit log or import lines. The ledger, backups,
  snapshot and logs are created readable by their owner alone, with a
  startup warning for anything that is not. `access.log` no longer records
  invitation tokens or query strings, and uvicorn's console still prints the
  cleaned line. Requests naming a host not in `SPENDTRACKER_ALLOWED_HOSTS`
  are refused (the default admits localhost, `*.ts.net` and any IP literal),
  discovery documents are no longer cached, and the upgrade placard escapes
  its log.
- **The browser** (`#106`–`#108`). A session that ends takes its cached data
  with it, so the next person at the tab never sees the last one's ledger.
  Search waits for a pause in typing and cancels what it overtakes; the
  import preview renders a window of a long file; theme colours are checked
  again before they reach the stylesheet; `/snap` frees its photos.
- **The setup token reaches the console.** The app's own log never did, so
  `docker compose logs` could not show the token a first run prints; the
  setup screen now names the real token path and the command that reads it.
- **The running balance is withheld under the Cleared filter** (`#54`), rather
  than summing a subset and calling it the account's balance.
- **A money column keeps its currency groups still when it turns round**
  (`#129`): base currency first, then the others A to Z, then the figure.
- **Opening a category field lists every category** (`#143`), not the first
  eight.

### Known gaps

- Branch protection, CodeQL, Scorecard and artifact provenance all need the
  repository to be public or on a paid plan. Dependabot alerts need switching
  on in the repository settings. None of these is a commit.
- The Chainguard base is not pinned by digest. The free tier is `:latest` only,
  so the tag moves; pinning wants a digest Dependabot then maintains.
- Python dependencies have no lockfile with hashes yet (done since in #46).

---

## 0.1.0 — never tagged

The number `main` carried until 0.2.0. No release was cut under it, so there
is nothing to download; everything built since is in 0.2.0.
