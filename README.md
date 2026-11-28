# Library web app: registration and login (requirement B1)

React (Vite) client, Node/Express API, MySQL 8 (InnoDB). Two roles: **patron** and **staff**.
All SQL is in **one file: `server/src/queries.js`** (raw parameterized SQL through `mysql2`, no ORM).
`npm run check:sql` (in `server/`) fails if SQL appears anywhere else in the application.

## Running on MySQL 8: Steps
Needs MySQL 8.0.18+, Node 18+, Python 3. Run these from the project folder.

1. **Schema:** `mysql -u root -p < db/schema.sql`
   This drops and recreates the `librarydb` database, so it is also how you start over.
2. **Data Generation:**
   ```
   python db/generate_data.py db/data.sql librarydb
   mysql -u root -p --max_allowed_packet=256M librarydb < db/data.sql
   ```

   **Windows:** the `<` redirection works in `cmd.exe` but not in PowerShell. In PowerShell (or MySQL Workbench's start `mysql -u root -p --max_allowed_packet=256M` (if 'mysql' isn't recognized, type the full path, i.e. & "C:\Program Files\MySQL\MySQL Server 26.7\bin\mysql.exe"), then type
   `source db/schema.sql` and `source db/data.sql` (use forward slashes in full paths).
3. **Indexes:** `mysql -u root -p librarydb < db/indexes.sql` (or `source db/indexes.sql`).
   **This step is required to run the app:** catalog title search uses a FULLTEXT index (`MATCH ... AGAINST`) and
   fails without it.
   For Part C, take the baseline measurements (EXPLAIN / EXPLAIN ANALYZE with only the PK, UNIQUE and FK
   indexes) *before* this step, and the "after" measurements once it has run. `SHOW INDEX FROM LOAN;` lists what
   exists at any time.
4. **API:**
   ```
   cd server
   copy env.example .env         (macOS/Linux: cp)
   ```
   Edit `.env`: set `DB_USER`, `DB_PASSWORD`, and `SESSION_SECRET` (any long random string, for example the output
   of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). If `SESSION_SECRET` is left
   empty, a random one is generated at startup and everyone is logged out whenever the server restarts.
   ```
   npm install
   npm run seed                # creates staff logins (+ patrons 1-20), prints credentials
   npm start                   # http://localhost:4000
   ```
3. **Client** (second terminal).
   ```
   cd client
   npm install
   npm run dev                 # http://localhost:5173  (proxies /api to :4000)
   ```
5. **Client** (second terminal): `cd client`, `npm install`, `npm run dev`
   Or run `npm run build` in `client/`

**Demo logins** (after `npm run seed`)
- Staff: `admin@library.example.org` / `staffpass1` (every generated STAFF e-mail also accepts `staffpass1`).
- Patron: `patricia.rodriguez1@example.com` / `patronpass1`. Patrons 1-20 have this password, or register a new one.

## Reproducing the Part D results
Run these from `server/` with MySQL running and `.env` filled in. The web server does **not** need to be running,
and nothing else should be using the database while a test runs.

- **D3 (database rejects a second open loan):**
  `mysql -u root -p --force librarydb < ../db/d3_demo.sql`
  The script starts a transaction, runs the statements, and rolls everything back. The first `INSERT` is
  *supposed* to fail with error 1062 on `uq_one_open_loan`; `--force` keeps the client running past that error so
  the final `ROLLBACK` executes. (In Workbench, run it one statement at a time and run `ROLLBACK;` yourself
  afterwards, or the open transaction will block later work.)
  A database created before the D3 change needs the `ALTER TABLE` in the comment at the top of `d3_demo.sql`,
  or simply redo steps 1-3.
- **D4 (concurrency test):** `npm run test:concurrency`
  Fires 20 simultaneous checkout requests for one copy and 20 simultaneous borrows of an e-book with one license,
  first against a deliberately broken version (read, then write, no transaction or lock, no D3 constraint) and
  then 10 times against the real `processCheckout` / `startDigitalAccess`. Options: `--runs 10`,
  `--broken-runs 3`, `--requests 20`, `--timeout 60` (seconds before a stuck run is reported).
  It creates its own `D4 TEST ...` titles and a scratch table, and removes them at the end. It needs 20 patrons with
  no open loans (the generated data has plenty).
- **D5(a) (locks vs. index):** `npm run test:locks` (add `--skip-full` to skip the full-table-scan variant)
  Counts the row locks held by the return transaction's loan lookup in `performance_schema.data_locks`, with its
  index and with every secondary index ignored. The full-scan variant locks every loan row for a few seconds, so
  do not run it while the app or another test is running.
