# Library web app (requirements B1, B2-B4, B5, B6)

React (Vite) client + Node/Express API + MySQL. Two roles: **patron** and **staff**.

## What B1 covers
| Requirement | Where |
|---|---|
| Patron registration: name, e-mail, phone number(s), address, membership type | `client/src/pages/Register.jsx`, `POST /api/auth/register` |
| Duplicate e-mails rejected by the **database** | `UNIQUE uq_patron_email` in `schema.sql`. The API does no "does it exist?" pre-check; it inserts and turns MySQL error 1062 into a 409 (`server/src/routes/auth.js`). The collation is case-insensitive, so `A@x.com` = `a@x.com`. |
| Passwords stored only as salted hashes | bcrypt (`bcryptjs`, random salt per password, cost 10) in `PATRON.Password_hash` / `STAFF.Password_hash` |
| Staff accounts created by the load step | `server/scripts/seed-accounts.js` (`npm run seed`) |
| Two roles | login role selector; a session check at the top of `routes/staff.js` and `routes/patron.js` returns 403 when a patron calls a staff endpoint or vice versa |

Other details: a registration is one transaction (ZIP_CODE row, PATRON row, PATRON_PHONE rows); a bad membership type is caught by the foreign key; the session is a signed `cookie-session` cookie (HttpOnly, SameSite=Lax, secret from `SESSION_SECRET`); every login failure returns the same message; all SQL is parameterized.

## B5: reservations and digital access
| Requirement | How it works |
|---|---|
| Patrons place and cancel holds | `POST /api/patron/holds`, `DELETE /api/patron/holds/:catalogId/:datePlaced` (table `RESERVATION`). One active (Pending/Ready) hold per patron per title. A cancelled hold stays as history with status `Cancelled`. Buttons are on each title's page and on the patron dashboard (with queue position). |
| Borrow an e-book / start a stream only if active accesses < the title's limit | `POST /api/patron/digital/borrow`. Limit = `EBOOK.Num_licenses` or `STREAMING_TITLE.Max_streams`. The check and the insert run in one transaction that first locks the title's `MATERIAL` row (READ COMMITTED), so simultaneous borrowers cannot exceed the limit. Tested with 20 patrons racing for titles with 1, 2, 3, 5 and 10 licenses: exactly that many succeeded each time. |
| Returning early | `POST /api/patron/digital/end` ends the access today and frees the license / stream slot immediately. |

Definition of *active access* (one place only, `server/src/sql.js`, used by both the catalog and the borrow check):
`Start_date <= today AND (End_date IS NULL OR End_date > today)`. `End_date` is the day access expires.
An e-book is borrowed for the patron's membership loan period; a stream lasts 3 days (`STREAM_ACCESS_DAYS` in `patron.js`).
A streaming title whose `License_expiry` has passed cannot be started.

## B6: dashboards and reports
**Patron dashboard** (`/patron`): current loans with due dates and "overdue N days", fines owed, holds, e-books/streams, and paginated loan history.
Fines owed = live fine on loans past due now (days late x the membership's daily rate) + the stored `Fine_amount` of returned loans.
The schema has no payments table, so every assessed fine counts as owed.

**Staff reports** (`/staff/reports`, staff only):
1. Overdue loans (returned = none, due date passed), most overdue first, paginated, with the patron's name, e-mail, phone numbers and address.
2. The 10 most-borrowed titles in a chosen month (by loans checked out in that month; digital borrows are not counted). Ties are broken by title.
3. For a chosen genre, the number of loans per membership type (types with no loans show 0).

## Changes made to the files you already had
- `public.js` had lost `/membership-types` and `/zip/:zip` (the registration page needs them): restored.
- `staff.js` had no role check, so anyone could call check-out and return: added `requireRole('staff')`. Also restored `/summary`.
- Staff check-out now marks the patron's open hold on that title as `Fulfilled`.
- Catalog: an e-book / stream now shows "Available" only while licenses or stream slots are free (it was always available).
- `PatronHome.jsx` used `<Link>` without importing it (the page would crash): rewritten as the dashboard.
- No new database changes beyond the `Password_hash` columns from B1.

## Setup (Windows PowerShell / VS Code terminal)
Needs Node 18+ and MySQL 8 with the schema and data already loaded.

1. **Database.**
   - Fresh start: run the updated `schema.sql`, then `data.sql`.
   - Already loaded the old schema? Don't reload. Run once: `server/sql/001_add_password_hash.sql` (adds the two `Password_hash` columns).
2. **API.**
   ```
   cd server
   copy .env.example .env      # then edit .env: DB_USER, DB_PASSWORD, SESSION_SECRET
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
   Or run `npm run build` in `client/` and open http://localhost:4000, where the API serves the built app.

## Demo logins (after `npm run seed`)
- Staff: `admin@library.example.org` / `staffpass1` (every generated STAFF e-mail also works with `staffpass1`)
- Patron: printed by the seed script (patrons 1-20, password `patronpass1`), or register a new one.
- The other 19,980 bulk-loaded patrons have `Password_hash = NULL` and cannot log in until given a password.

## Not included yet
Automatic "hold is ready" notification when a copy is returned, payments for fines, login rate limiting, password reset.