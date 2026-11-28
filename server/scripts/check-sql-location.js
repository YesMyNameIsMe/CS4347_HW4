// Guard for the "one data-access module" rule: fails if SQL appears anywhere except src/queries.js.
// Run with: npm run check:sql
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED = [path.join('src', 'queries.js'), path.join('scripts', 'check-sql-location.js')];
// a driver call, or a SQL statement
const patterns = [/\.(query|execute)\s*\(/, /(^|[`'"]\s*)(SELECT\s.+\sFROM\s|INSERT\s+INTO\s|UPDATE\s+\w+\s+SET\s|DELETE\s+FROM\s)/im];

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p); else if (p.endsWith('.js')) yield p;
  }
}

let bad = 0;
for (const dir of ['src', 'scripts']) {
  for (const f of files(path.join(root, dir))) {
    const rel = path.relative(root, f);
    if (ALLOWED.includes(rel)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const re of patterns) {
      const m = re.exec(text);
      if (m) { bad++; console.error(`SQL found outside queries.js: ${rel}  (${m[0].trim().slice(0, 50)})`); break; }
    }
  }
}
if (bad) { console.error(`\n${bad} file(s) contain SQL. Move it into src/queries.js.`); process.exit(1); }
console.log('OK: all SQL is in src/queries.js');
