# Library web app: registration and login (requirement B1)

React (Vite) client + Node/Express API + MySQL. Two roles: **patron** and **staff**.

## What B1 covers
| Requirement | Where |
|---|---|
| Patron registration: name, e-mail, phone number(s), address, membership type | `client/src/pages/Register.jsx`, `POST /api/auth/register` |
| Duplicate e-mails rejected by the **database** | `UNIQUE uq_patron_email` in `schema.sql`. The API does no "does it exist?" pre-check; it inserts and turns MySQL error 1062 into a 409 (`server/src/routes/auth.js`). The collation is case-insensitive, so `A@x.com` = `a@x.com`. |
| Passwords stored only as salted hashes | bcrypt (`bcryptjs`, random salt per password, cost 10) in `PATRON.Password_hash` / `STAFF.Password_hash` |
| Staff accounts created by the load step | `server/scripts/seed-accounts.js` (`npm run seed`) |
| Two roles | login role selector; `requireRole()` middleware returns 403 when a patron calls a staff endpoint or vice versa |

Other details: a registration is one transaction (ZIP_CODE row, PATRON row, PATRON_PHONE rows); a bad membership type is caught by the foreign key; the session is a signed JWT in an HttpOnly cookie; every login failure returns the same message; all SQL is parameterized.

## Setup (Windows PowerShell / VS Code terminal)
Needs Node 18+ and MySQL 8 with the schema and data already loaded.

1. **Database.**
   - Fresh start: run the updated `schema.sql`, then `data.sql`.
   - Already loaded the old schema? Don't reload. Run once: `server/sql/001_add_password_hash.sql` (adds the two `Password_hash` columns).
2. **API.**
   ```
   cd server
   copy .env.example .env      # then edit .env: DB_USER, DB_PASSWORD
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
Catalog search, loans, reservations, staff tools, login rate limiting, password reset.
