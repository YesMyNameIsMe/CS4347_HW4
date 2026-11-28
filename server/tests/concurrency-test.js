// D4 - concurrency test.  Run:  npm run test:concurrency   (options: --runs 10 --broken-runs 3 --requests 20)
//
// Two scenarios, each fired with N simultaneous requests (default 20):
//   (a) N staff desks check out the SAME last available copy, each for a different patron.
//   (b) N patrons borrow an e-book that has exactly ONE license.
// Each scenario is run against
//   - a deliberately BROKEN version: read, then write; no transaction, no locks, no D3 constraint; and
//   - the FINAL version: the real processCheckout() / startDigitalAccess() from src/queries.js.
//
// The test creates its own titles ("D4 TEST ...") and removes them at the end; the rest of the data is untouched.
// The broken checkout writes to a scratch copy of LOAN (LOAN_D4_BROKEN) that has neither uq_one_open_loan (D3) nor
// uq_loan_event, so the real LOAN table is never altered. This file lives in tests/, outside the
// "all SQL in src/queries.js" rule: it is test tooling, not part of the application.

process.env.DB_POOL_SIZE ||= '30';                         // must be set BEFORE the pool is created
const { pool } = await import('../src/db.js');
const { processCheckout, startDigitalAccess, closePool } = await import('../src/queries.js');
const { DomainError } = await import('../src/errors.js');

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : dflt;
};
const N = arg('requests', 20);
const FINAL_RUNS = arg('runs', 10);
const BROKEN_RUNS = arg('broken-runs', 3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ACTIVE = `Start_date <= CURDATE() AND (End_date IS NULL OR End_date > CURDATE())`;   // same rule as ACTIVE_ACCESS
const TIMEOUT_MS = arg('timeout', 60) * 1000;

// A run that takes longer than --timeout seconds is stuck on a lock. Say who blocks whom, then stop (exiting closes
// our connections, which rolls back whatever is still open; the next run's setup() removes the leftovers).
async function guarded(label, promise) {
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('TIMEOUT')), TIMEOUT_MS); });
  try { return await Promise.race([promise, timeout]); }
  catch (e) {
    if (e.message !== 'TIMEOUT') throw e;
    console.error(`\nSTUCK: "${label}" did not finish within ${TIMEOUT_MS / 1000}s. Lock waits right now:`);
    try {
      const [w] = await pool.query(`SELECT waiting_pid, blocking_pid, wait_age_secs, waiting_query, blocking_query
                                    FROM sys.innodb_lock_waits LIMIT 5`);
      console.error(w.length ? w : '(no InnoDB lock waits: the requests are not waiting on locks)');
      const [p] = await pool.query(`SELECT ID, STATE, TIME, LEFT(INFO, 100) AS INFO FROM information_schema.PROCESSLIST
                                    WHERE DB = DATABASE() AND COMMAND <> 'Sleep' ORDER BY TIME DESC LIMIT 10`);
      console.error(p);
    } catch (d) { console.error('could not read lock diagnostics:', d.message); }
    process.exit(2);
  } finally { clearTimeout(timer); }
}

// ------------------------------------------------------------------------------------ broken versions
// "Think time" between the check and the write stands for application logic / network latency in a real request.
async function brokenCheckout(catalogId, copyNo, cardNo, employeeId) {
  const [[copy]] = await pool.query(`SELECT Status FROM COPY WHERE Catalog_id = ? AND Copy_no = ?`, [catalogId, copyNo]);
  if (!copy || copy.Status !== 'Available') throw new Error('not available');
  await sleep(Math.random() * 5);
  await pool.query(
    `INSERT INTO LOAN_D4_BROKEN (Checkout_date, Due_date, Catalog_id, Copy_no, Card_no, Employee_id)
     VALUES (CURDATE(), DATE_ADD(CURDATE(), INTERVAL 14 DAY), ?, ?, ?, ?)`, [catalogId, copyNo, cardNo, employeeId]);
  await pool.query(`UPDATE COPY SET Status = 'Checked Out' WHERE Catalog_id = ? AND Copy_no = ?`, [catalogId, copyNo]);
}

async function brokenBorrow(catalogId, cardNo) {
  const [[lic]] = await pool.query(`SELECT Num_licenses FROM EBOOK WHERE Catalog_id = ?`, [catalogId]);
  const [[used]] = await pool.query(`SELECT COUNT(*) AS n FROM DIGITAL_ACCESS WHERE Catalog_id = ? AND ${ACTIVE}`, [catalogId]);
  if (used.n >= lic.Num_licenses) throw new Error('no free license');
  await sleep(Math.random() * 5);
  await pool.query(
    `INSERT INTO DIGITAL_ACCESS (Card_no, Catalog_id, Start_date, End_date, Access_type)
     VALUES (?, ?, CURDATE(), DATE_ADD(CURDATE(), INTERVAL 14 DAY), 'Borrow')`, [cardNo, catalogId]);
}

// ------------------------------------------------------------------------------------ fixtures
async function cleanup() {
  await pool.query(`DELETE FROM LOAN WHERE Catalog_id IN (SELECT Catalog_id FROM MATERIAL WHERE Title LIKE 'D4 TEST%')`);
  await pool.query(`DELETE FROM MATERIAL WHERE Title LIKE 'D4 TEST%'`);      // cascades to BOOK, COPY, EBOOK, DIGITAL_ACCESS
  await pool.query(`DROP TABLE IF EXISTS LOAN_D4_BROKEN`);
}

async function setup() {
  await cleanup();                                                           // also repairs a crashed earlier run
  await pool.query(`CREATE TABLE LOAN_D4_BROKEN LIKE LOAN`);                 // copies columns/indexes, NOT foreign keys
  await pool.query(`ALTER TABLE LOAN_D4_BROKEN DROP INDEX uq_one_open_loan, DROP INDEX uq_loan_event`);

  const [[staff]] = await pool.query(`SELECT MIN(Employee_id) AS id FROM STAFF`);
  const [patrons] = await pool.query(
    `SELECT p.Card_no FROM PATRON p
     WHERE NOT EXISTS (SELECT 1 FROM LOAN l WHERE l.Card_no = p.Card_no AND l.Return_date IS NULL)
     ORDER BY p.Card_no LIMIT ?`, [N]);
  if (patrons.length < N) throw new Error(`Need ${N} patrons without open loans, found ${patrons.length}`);

  const [b] = await pool.query(
    `INSERT INTO MATERIAL (Title, Pub_year, Genre, Language, Material_type) VALUES ('D4 TEST Book', 2026, 'Test', 'English', 'Book')`);
  await pool.query(`INSERT INTO BOOK (Catalog_id, ISBN) VALUES (?, 'D4-TEST-0001')`, [b.insertId]);
  await pool.query(`INSERT INTO COPY (Catalog_id, Copy_no, Status) VALUES (?, 1, 'Available')`, [b.insertId]);

  const [e] = await pool.query(
    `INSERT INTO MATERIAL (Title, Pub_year, Genre, Language, Material_type) VALUES ('D4 TEST EBook', 2026, 'Test', 'English', 'EBook')`);
  await pool.query(`INSERT INTO EBOOK (Catalog_id, Num_licenses) VALUES (?, 1)`, [e.insertId]);

  return { staffId: staff.id, cards: patrons.map((p) => p.Card_no), bookId: b.insertId, ebookId: e.insertId };
}

async function warmPool() {            // open N connections first, so all N requests really start at the same moment
  const conns = await Promise.all(Array.from({ length: N }, () => pool.getConnection()));
  conns.forEach((c) => c.release());
}

const resetCopy = async (fx) => {
  await pool.query(`DELETE FROM LOAN WHERE Catalog_id = ?`, [fx.bookId]);
  await pool.query(`DELETE FROM LOAN_D4_BROKEN WHERE Catalog_id = ?`, [fx.bookId]);
  await pool.query(`UPDATE COPY SET Status = 'Available' WHERE Catalog_id = ? AND Copy_no = 1`, [fx.bookId]);
};
const resetEbook = (fx) => pool.query(`DELETE FROM DIGITAL_ACCESS WHERE Catalog_id = ?`, [fx.ebookId]);

// ------------------------------------------------------------------------------------ one run of one scenario
function tally(results) {
  let ok = 0, refused = 0; const unexpected = [];
  for (const r of results) {
    if (r.status === 'fulfilled') ok++;
    else if ((r.reason instanceof DomainError && r.reason.status !== 503) || r.reason?.message === 'not available' || r.reason?.message === 'no free license') refused++;
    else unexpected.push(r.reason?.status === 503 ? '503 busy (deadlock/lock timeout)' : (r.reason?.code || r.reason?.message));
  }
  return { ok, refused, unexpected };
}

async function checkoutRun(fx, broken) {
  await resetCopy(fx);
  const table = broken ? 'LOAN_D4_BROKEN' : 'LOAN';
  const call = (card) => broken ? brokenCheckout(fx.bookId, 1, card, fx.staffId) : processCheckout(fx.bookId, 1, card, fx.staffId);
  const results = await Promise.allSettled(fx.cards.map(call));
  const t = tally(results);
  const [[row]] = await pool.query(`SELECT COUNT(*) AS n FROM ${table} WHERE Catalog_id = ? AND Copy_no = 1 AND Return_date IS NULL`, [fx.bookId]);
  return { ...t, inDb: row.n };
}

async function borrowRun(fx, broken) {
  await resetEbook(fx);
  const call = (card) => broken ? brokenBorrow(fx.ebookId, card) : startDigitalAccess(card, fx.ebookId);
  const results = await Promise.allSettled(fx.cards.map(call));
  const t = tally(results);
  const [[row]] = await pool.query(`SELECT COUNT(*) AS n FROM DIGITAL_ACCESS WHERE Catalog_id = ? AND ${ACTIVE}`, [fx.ebookId]);
  return { ...t, inDb: row.n };
}

// ------------------------------------------------------------------------------------ main
function show(title, rows, label) {
  console.log(`\n${title}`);
  console.log(`run | requests succeeded | refused | unexpected errors | ${label}`);
  rows.forEach((r, i) => console.log(`${String(i + 1).padStart(3)} | ${String(r.ok).padStart(18)} | ${String(r.refused).padStart(7)} | ${String(r.unexpected.length).padStart(17)} | ${r.inDb}${r.unexpected.length ? '   <- ' + [...new Set(r.unexpected)].join(',') : ''}`));
}

let exitCode = 0;
try {
  const fx = await setup();
  await warmPool();
  console.log(`D4 concurrency test: ${N} simultaneous requests per run, pool size ${process.env.DB_POOL_SIZE}`);

  const brokenCheckouts = [], brokenBorrows = [];
  console.log('\nRunning the BROKEN versions...');
  for (let i = 0; i < BROKEN_RUNS; i++) {
    brokenCheckouts.push(await guarded(`broken checkout run ${i + 1}`, checkoutRun(fx, true)));
    brokenBorrows.push(await guarded(`broken borrow run ${i + 1}`, borrowRun(fx, true)));
  }
  show(`Scenario 1 (D1a), BROKEN checkout: ${N} requests for one available copy (no transaction, no lock, no D3 constraint)`, brokenCheckouts, 'open loans for the copy (must be 1)');
  show(`Scenario 2 (D1c), BROKEN e-book borrow: ${N} requests for one license (no transaction, no lock)`, brokenBorrows, 'active accesses (license count is 1)');

  console.log('\nRunning the FINAL versions...');
  const finalCheckouts = [], finalBorrows = [];
  for (let i = 0; i < FINAL_RUNS; i++) {
    finalCheckouts.push(await guarded(`final checkout run ${i + 1}`, checkoutRun(fx, false)));
    finalBorrows.push(await guarded(`final borrow run ${i + 1}`, borrowRun(fx, false)));
    console.log(`  final run ${i + 1}/${FINAL_RUNS} done`);
  }
  show(`Scenario 1 (D1a), FINAL checkout: ${N} requests for one available copy`, finalCheckouts, 'open loans for the copy');
  show(`Scenario 2 (D1c), FINAL e-book borrow: ${N} requests for one license`, finalBorrows, 'active accesses');

  const good = (r) => r.ok === 1 && r.inDb === 1 && r.unexpected.length === 0;
  const finalPass = finalCheckouts.every(good) && finalBorrows.every(good);
  const brokenShowsBug = brokenCheckouts.some((r) => r.inDb > 1) && brokenBorrows.some((r) => r.inDb > 1);
  console.log(`\nBroken versions produced a double checkout: ${brokenCheckouts.some((r) => r.inDb > 1)}; too many licenses: ${brokenBorrows.some((r) => r.inDb > 1)}`);
  console.log(`Final version: exactly one success in all ${FINAL_RUNS} runs of both scenarios: ${finalPass ? 'PASS' : 'FAIL'}`);
  if (!brokenShowsBug) console.log('Note: a broken run did not show the bug this time; re-run (the race is timing-dependent) or raise --broken-runs.');
  if (!finalPass) exitCode = 1;
} catch (e) {
  console.error(e);
  exitCode = 1;
} finally {
  await cleanup().catch((e) => console.error('cleanup failed:', e.message));
  await closePool();
  process.exit(exitCode);
}