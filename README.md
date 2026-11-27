# Pinecrest Public Library web app (CS 4347 project)

React (Vite) client, Node/Express API, MySQL 8 (InnoDB). Two roles: **patron** and **staff**.
All SQL is in **one file: `server/src/queries.js`** (raw parameterized SQL through `mysql2`, no ORM).
`npm run check:sql` (in `server/`) fails if SQL appears anywhere else.

```
db/schema.sql           tables, keys, CHECKs, triggers
db/generate_data.py     seeded data generator (writes db/data.sql, which is not submitted)
server/src/queries.js   the data-access module (one function per operation)
server/src/routes/      thin HTTP routes: validate input, call queries.js, send JSON
server/src/errors.js    DomainError + sendError (expected errors become clean JSON, SQL text never reaches the browser)
server/scripts/         seed-accounts.js (logins), check-sql-location.js
server/sql/             001_add_password_hash.sql (only for a database created from an older schema.sql)
client/                 React pages
```

## Run it on a fresh MySQL 8 install
Needs MySQL 8.0.18+, Node 18+, Python 3. Run these from the project folder.

1. **Schema:** `mysql -u root -p < db/schema.sql` (creates the `librarydb` database).
2. **Data (about 1.5 million rows):**
   ```
   python db/generate_data.py db/data.sql librarydb
   mysql -u root -p --max_allowed_packet=256M librarydb < db/data.sql
   ```
   The generator uses a fixed seed and a fixed "today" (2026-11-24), so the data are identical on every run.
   `data.sql` truncates every table first, so it can be reloaded. In Windows PowerShell the `<` redirect does not work:
   start `mysql -u root -p --max_allowed_packet=256M`, then type `source db/schema.sql` and `source db/data.sql`.
3. **API:**
   ```
   cd server
   copy .env.example .env        (macOS/Linux: cp)   then edit DB_USER and DB_PASSWORD
   npm install
   npm run seed                  creates the logins below (about 20 seconds)
   npm start                     http://localhost:4000
   ```
4. **Client** (second terminal): `cd client`, `npm install`, `npm run dev`, open http://localhost:5173.
   Or run `npm run build` in `client/` and open http://localhost:4000, where the API serves the built app.

**Demo logins** (after `npm run seed`)
- Staff: `admin@library.example.org` / `staffpass1` (every generated STAFF e-mail also accepts `staffpass1`).
- Patron: `patricia.rodriguez1@example.com` / `patronpass1`. Patrons 1-20 have this password, or register a new one.
- The other ~20,000 generated patrons have no password and cannot log in; they exist as data for the queries.

## What each requirement does
**B1 Registration and login.** Name, e-mail, 1-5 phone numbers, address, membership type. Duplicate e-mails are rejected by
the database (`UNIQUE uq_patron_email` -> error 1062 -> HTTP 409); there is no "does it exist" pre-check. Passwords are stored as
bcrypt hashes (`bcryptjs`, random salt per password). The session is a signed HttpOnly cookie (`cookie-session`); every patron
and staff route checks the role on the server. Wrong e-mail and wrong password give the same 401.

**B2/B3 Catalog.** Any combination of title, creator, genre, language, year range, type, ISBN and "available now", sorted by
title or year, 20 per page. *Available now* means: a physical item has a copy with status Available; an e-book has more licenses
than active accesses; a stream has an unexpired license and more concurrent streams than active accesses. The title page shows
creators with roles, copies with status and shelf, or the number of licenses/streams currently free.

**B4 Checkout and return (staff).** Refused if the copy is missing or not Available, the patron does not exist, or the patron
already has the maximum loans for their membership type. Due date = today + the membership's loan period. The loan records the
logged-in staff member, and the patron's open hold on that title becomes Fulfilled. Return computes the fine as days late x the
membership's daily rate. `uq_loan_event (Catalog_id, Copy_no, Checkout_date)` means a copy can be lent once per calendar day;
a second checkout the same day is refused with a clear message.

**B5 Holds and digital access.**
- *Holds:* one active (Pending/Ready) hold per patron per title. Cancelling keeps the row with status Cancelled; placing the hold
  again the same day reuses that row. The dashboard shows each hold's position in the queue.
- *Digital access:* an e-book is borrowed for 14 days and a stream lasts 3 days (constants at the top of `queries.js`); a stream with an
  expired `License_expiry` cannot be started. Access is allowed only while the number of *active* accesses is below
  `EBOOK.Num_licenses` / `STREAMING_TITLE.Max_streams`. "Active" is defined once (`ACTIVE_ACCESS` in `queries.js`):
  `Start_date <= today AND (End_date IS NULL OR End_date > today)`, so End_date is the day access expires. Returning early sets
  End_date to today, which frees the license at once and keeps the original Start_date.
- *Concurrency:* the borrow transaction locks the title's `MATERIAL` row first (`SELECT ... FOR UPDATE`) before any plain read, so
  borrowers of the same title queue up and each one counts the previous one's committed access. Tested with 20 simultaneous
  patrons on titles with 1, 2 and 5 licenses: exactly that many succeed. Hold placement locks the patron's row for the same reason.

**B6 Dashboard and reports.** Patrons see current loans with due dates and days overdue, fines owed, holds, e-books/streams and
paginated loan history. *Fines owed* = the live fine on loans past due now + the stored `Fine_amount` of returned loans; the schema
has no payments table, so every assessed fine counts as owed. Staff reports: (i) overdue loans with patron name, e-mail, phones and
address, most overdue first, paginated with a unique tie-breaker so no row repeats; (ii) the 10 most-borrowed titles in a chosen
month; (iii) loans per membership type for a chosen genre, with zero-loan types listed as 0.

## Schema changes compared with the Part B schema (list these in the report)
- `Password_hash` added to PATRON and STAFF (bcrypt hash; NULL means the record has no login).
- Each subtype table (BOOK, CD, DVD, EBOOK, STREAMING_TITLE) has a generated constant `Material_type` column and a composite FK to
  `MATERIAL(Catalog_id, Material_type)`, backed by `UNIQUE uq_material_id_type`, so an item cannot be in the wrong or in two subtype tables.
- Triggers on COPY and DIGITAL_ACCESS enforce physical vs. digital eligibility (cross-table, so a CHECK cannot do it).
- Extra CHECKs: RESERVATION.Status values, MATERIAL.Pub_year range, positive counts, MPAA rating values.

## Still to do (later parts of the project)
- `indexes.sql` and the EXPLAIN ANALYZE tables (Part C). `getTopTitles` deliberately keeps `DATE_FORMAT(Checkout_date, '%Y-%m') = ?`
  as the baseline for the C5 rewrite (it cannot use an index on `Checkout_date`).
- Checkout does not lock the patron row, so two desks can still push a patron past the loan limit. That is the D1(b) race; the fix
  and the D4 concurrency test script come with Part D.
- Not implemented: payments for fines, "hold is ready" notifications, password reset, login rate limiting.
