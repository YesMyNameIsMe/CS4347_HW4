// D5(a)
// Run:  npm run test:locks 

const { pool } = await import('../src/db.js');
const { closePool } = await import('../src/queries.js');
const skipFull = process.argv.includes('--skip-full');

const [[target]] = await pool.query(`SELECT Catalog_id, Copy_no FROM LOAN WHERE Return_date IS NULL LIMIT 1`);
const [idx] = await pool.query(
  `SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'LOAN' AND INDEX_NAME <> 'PRIMARY'`);
const secondary = idx.map((r) => r.INDEX_NAME);
console.log(`Copy under test: Catalog_id=${target.Catalog_id}, Copy_no=${target.Copy_no}`);
console.log(`Secondary indexes on LOAN: ${secondary.join(', ')}\n`);

const variants = [{ name: 'A. with the index (optimizer free to choose)', hint: '' }];
if (!skipFull) {
  variants.push({ name: 'B. IGNORE INDEX (every secondary index) = full scan', hint: `IGNORE INDEX (${secondary.join(', ')})` });
}

for (const v of variants) {
  const sql = `SELECT Loan_id FROM LOAN ${v.hint} WHERE Catalog_id = ? AND Copy_no = ? AND Return_date IS NULL FOR UPDATE`;
  const params = [target.Catalog_id, target.Copy_no];
  const conn = await pool.getConnection();
  try {
    const [plan] = await conn.query(`EXPLAIN FORMAT=TRADITIONAL ${sql}`, params);
    await conn.query('START TRANSACTION');
    const t0 = Date.now();
    const [rows] = await conn.query(sql, params);
    const ms = Date.now() - t0;
    // LOWER(OBJECT_NAME): on Windows MySQL stores the table name as 'loan', and this column compares case-sensitively.
    const lockSql = (where) => `SELECT INDEX_NAME, LOCK_TYPE, LOCK_MODE, COUNT(*) AS n
       FROM performance_schema.data_locks
       WHERE LOWER(OBJECT_NAME) = 'loan' AND ${where}
       GROUP BY INDEX_NAME, LOCK_TYPE, LOCK_MODE ORDER BY n DESC`;
    let [locks] = await conn.query(lockSql(`ENGINE_TRANSACTION_ID = (SELECT trx_id FROM information_schema.INNODB_TRX
                                      WHERE trx_mysql_thread_id = CONNECTION_ID())`));

    const recordLocks = locks.filter((l) => l.LOCK_TYPE === 'RECORD').reduce((s, l) => s + Number(l.n), 0);
    console.log(`${v.name}`);
    const p = plan[0] || {};
    console.log(p.type === undefined ? `  plan (raw): ${JSON.stringify(plan[0])}`
                                     : `  plan: type=${p.type} key=${p.key} estimated rows=${p.rows}`);
    console.log(`  rows returned: ${rows.length}   statement time: ${ms} ms`);
    console.table(locks.map((l) => ({ index: l.INDEX_NAME, type: l.LOCK_TYPE, mode: l.LOCK_MODE, locks: Number(l.n) })));
    console.log(`  ==> RECORD locks held: ${recordLocks}\n`);
    await conn.query('ROLLBACK');
  } catch (e) {
    await conn.query('ROLLBACK').catch(() => {});
    console.error(`${v.name}: failed -> ${e.message}\n`);
  } finally {
    conn.release();
  }
}
await closePool();