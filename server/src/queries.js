// =====================================================================================
// queries.js -- the single data-access module: every SQL statement the application runs is in this file.
// `npm run check:sql` fails if SQL appears anywhere else in server/src or server/scripts.
// Every user-supplied value is a ? placeholder; only constant fragments written here are concatenated.
// =====================================================================================
import { pool } from './db.js';
import { DomainError } from './errors.js';

// ---- Transactions, deadlocks and lock timeouts (D5b) ---------------------------------------------------------
// Every checkout / return / borrow runs through tx(): its own pooled connection, START TRANSACTION, COMMIT, and
// ROLLBACK on any error.
//  * Deadlock (error 1213): InnoDB picks a victim and rolls its whole transaction back. The work has not been
//    committed and has no side effects outside MySQL, so tx() simply runs it again from the first statement (up to
//    MAX_TX_ATTEMPTS, with a short random pause so the competing transactions do not collide again).
//  * Lock-wait timeout (error 1205): the transaction waited LOCK_WAIT_SECONDS for a row lock. Waiting longer would
//    only freeze the page, so it is NOT retried: the user gets a clear "busy, try again" message (HTTP 503).
// Business refusals (DomainError, e.g. "copy not available") are never retried.
const MAX_TX_ATTEMPTS = 3;
const LOCK_WAIT_SECONDS = 10;   // MySQL's default is 50 s, far too long for someone watching a spinner
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function tx(fn) {
  for (let attempt = 1; ; attempt++) {
    const conn = await pool.getConnection();
    try {
      await conn.query(`SET SESSION innodb_lock_wait_timeout = ${LOCK_WAIT_SECONDS}`);
      await conn.beginTransaction();
      const out = await fn(conn);
      await conn.commit();
      return out;
    } catch (e) {
      await conn.rollback().catch(() => {});
      if (e.errno === 1213 && attempt < MAX_TX_ATTEMPTS) {          // deadlock victim: try the whole transaction again
        await pause(20 * attempt + Math.random() * 60);
        continue;                                                   // `finally` still releases this connection
      }
      if (e.errno === 1213 || e.errno === 1205) {                   // out of retries, or waited too long for a lock
        throw new DomainError(503, 'The library system is busy right now. Please try again in a moment.');
      }
      throw e;
    } finally {
      conn.release();
    }
  }
}

// "Active digital access". End_date is the day access EXPIRES: usable on days before End_date, NULL = no
// expiry. Ending early sets End_date = today, which frees the license immediately and never violates
// CHECK (End_date >= Start_date). The alias `da` must be DIGITAL_ACCESS in the statement using this.
const ACTIVE_ACCESS =
  "(da.Start_date <= CURDATE() AND (da.End_date IS NULL OR da.End_date > CURDATE()))";

const EBOOK_ACCESS_DAYS = 14;   // an e-book is borrowed for this many days
const STREAM_ACCESS_DAYS = 3;   // a stream occupies one concurrent-stream slot for this many days

// ---- Catalog title search (Part C3) -------------------------------------------------------------
// `title LIKE '%word%'` cannot use a B+-tree (the leading wildcard gives no key prefix to descend by), so title
// keywords go through the FULLTEXT index idx_material_title (db/indexes.sql) with MATCH ... AGAINST.
// InnoDB FULLTEXT ignores words shorter than innodb_ft_min_token_size (3) and its built-in stop words, so those
// words are kept as ordinary LIKE filters (cheap: FULLTEXT has already narrowed the rows).
const FT_STOPWORDS = new Set(['a', 'about', 'an', 'are', 'as', 'at', 'be', 'by', 'com', 'de', 'en', 'for', 'from',
  'how', 'i', 'in', 'is', 'it', 'la', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'what', 'when', 'where',
  'who', 'will', 'with', 'und', 'www']);

function splitTitleTerms(text) {
  const words = String(text).match(/[\p{L}\p{N}]+/gu) || [];   // letters/digits only: no boolean operators can get in
  const ft = [], like = [];
  for (const w of words) (w.length >= 3 && !FT_STOPWORDS.has(w.toLowerCase()) ? ft : like).push(w);
  return { ft, like };
}

// Escape LIKE wildcards in user text so "100%" is searched literally.
const escapeLike = (s) => String(s).replace(/[\\%_]/g, '\\$&');

// ==========================================
// PUBLIC CATALOG QUERIES
// ==========================================

export async function searchCatalog(filters, limit, offset) {
  const params = [];
  let query = `
    SELECT m.Catalog_id, m.Title, m.Pub_year, m.Genre, m.Language, m.Material_type,
           GROUP_CONCAT(DISTINCT cr.Name SEPARATOR ', ') AS Creators,
           b.ISBN,
           (
             EXISTS (
               SELECT 1 FROM COPY c 
               WHERE c.Catalog_id = m.Catalog_id AND c.Status = 'Available'
             ) 
             OR EXISTS (
               SELECT 1 FROM EBOOK e 
               WHERE e.Catalog_id = m.Catalog_id AND e.Num_licenses > (
                 SELECT COUNT(*) FROM DIGITAL_ACCESS da 
                 WHERE da.Catalog_id = m.Catalog_id AND ${ACTIVE_ACCESS}
               )
             )
             OR EXISTS (
               SELECT 1 FROM STREAMING_TITLE st 
               WHERE st.Catalog_id = m.Catalog_id
                 AND (st.License_expiry IS NULL OR st.License_expiry >= CURDATE())
                 AND st.Max_streams > (
                 SELECT COUNT(*) FROM DIGITAL_ACCESS da 
                 WHERE da.Catalog_id = m.Catalog_id AND ${ACTIVE_ACCESS}
               )
             )
           ) AS Available_Now
    FROM MATERIAL m
    LEFT JOIN MATERIAL_CREATOR mc ON m.Catalog_id = mc.Catalog_id
    LEFT JOIN CREATOR cr ON mc.Creator_id = cr.Creator_id
    LEFT JOIN BOOK b ON m.Catalog_id = b.Catalog_id
    WHERE 1=1
  `;

  if (filters.title) {
    const { ft, like } = splitTitleTerms(filters.title);
    if (ft.length) {   // every long word must start a title word: "+silent* +riv*"
      query += ` AND MATCH(m.Title) AGAINST (? IN BOOLEAN MODE)`;
      params.push(ft.map((w) => `+${w}*`).join(' '));
    }
    for (const w of like) { query += ` AND m.Title LIKE ?`; params.push(`%${w}%`); }
    if (!ft.length && !like.length) { query += ` AND m.Title LIKE ?`; params.push(`%${escapeLike(filters.title)}%`); }
  }
  if (filters.creator) {
    query += ` AND EXISTS (
      SELECT 1 FROM MATERIAL_CREATOR mc2
      JOIN CREATOR cr2 ON mc2.Creator_id = cr2.Creator_id
      WHERE mc2.Catalog_id = m.Catalog_id AND cr2.Name LIKE ?
    )`;
    params.push(`%${filters.creator}%`);
  }
  // Prefix match ("Sci" finds "Science Fiction"): sargable, so idx_material_genre_year can be used. '%x%' could not.
  if (filters.genre) { query += ` AND m.Genre LIKE ?`; params.push(`${escapeLike(filters.genre)}%`); }
  if (filters.language) { query += ` AND m.Language LIKE ?`; params.push(`${escapeLike(filters.language)}%`); }
  if (filters.yearStart) { query += ` AND m.Pub_year >= ?`; params.push(Number(filters.yearStart)); }
  if (filters.yearEnd) { query += ` AND m.Pub_year <= ?`; params.push(Number(filters.yearEnd)); }
  if (filters.type) { query += ` AND m.Material_type = ?`; params.push(filters.type); }
  if (filters.isbn) { query += ` AND b.ISBN = ?`; params.push(filters.isbn); }

  query += ` GROUP BY m.Catalog_id, b.ISBN`;

  if (filters.available === 'true') {
    query += ` HAVING Available_Now = 1`;
  }

  const countQuery = `SELECT COUNT(*) AS total FROM (${query}) AS sub`;
  const [countResult] = await pool.query(countQuery, params);
  const total = countResult[0].total;

  const sortOptions = {
    'title_asc': 'm.Title ASC', 'title_desc': 'm.Title DESC',
    'year_asc': 'm.Pub_year ASC', 'year_desc': 'm.Pub_year DESC'
  };
  const orderBy = sortOptions[filters.sort] || sortOptions['title_asc'];
  query += ` ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
  
  const [rows] = await pool.query(query, [...params, limit, offset]);
  return { data: rows, total };
}

export async function getMaterialDetails(catalogId) {
  const [matRows] = await pool.query(`
    SELECT m.Catalog_id, m.Title, m.Pub_year, m.Genre, m.Language, m.Material_type, p.Name as Publisher_Name
    FROM MATERIAL m
    LEFT JOIN PUBLISHER p ON m.Publisher_id = p.Publisher_id
    WHERE m.Catalog_id = ?
  `, [catalogId]);

  if (matRows.length === 0) return null;
  const material = matRows[0];

  const [creatorRows] = await pool.query(`
    SELECT c.Name, mc.Role
    FROM MATERIAL_CREATOR mc
    JOIN CREATOR c ON mc.Creator_id = c.Creator_id
    WHERE mc.Catalog_id = ?
  `, [catalogId]);
  material.Creators = creatorRows;

  if (['Book', 'CD', 'DVD'].includes(material.Material_type)) {
    const [copyRows] = await pool.query(`
      SELECT c.Copy_no, c.Status, c.Phys_condition, s.Location_desc
      FROM COPY c
      LEFT JOIN SHELF s ON c.Shelf_id = s.Shelf_id
      WHERE c.Catalog_id = ?
    `, [catalogId]);
    material.Copies = copyRows;
  } else if (material.Material_type === 'EBook') {
    const [rows] = await pool.query(`
      SELECT e.Num_licenses AS Capacity,
             (SELECT COUNT(*) FROM DIGITAL_ACCESS da
               WHERE da.Catalog_id = e.Catalog_id AND ${ACTIVE_ACCESS}) AS Active_uses
      FROM EBOOK e WHERE e.Catalog_id = ?
    `, [catalogId]);
    if (rows.length > 0) {
      material.DigitalStats = { Total: rows[0].Capacity, Available: Math.max(0, rows[0].Capacity - rows[0].Active_uses) };
    }
  } else if (material.Material_type === 'Streaming') {
    const [rows] = await pool.query(`
      SELECT st.Max_streams AS Capacity,
             (st.License_expiry IS NOT NULL AND st.License_expiry < CURDATE()) AS Expired,
             (SELECT COUNT(*) FROM DIGITAL_ACCESS da
               WHERE da.Catalog_id = st.Catalog_id AND ${ACTIVE_ACCESS}) AS Active_uses
      FROM STREAMING_TITLE st WHERE st.Catalog_id = ?
    `, [catalogId]);
    if (rows.length > 0) {
      material.DigitalStats = {
        Total: rows[0].Capacity,
        Available: rows[0].Expired ? 0 : Math.max(0, rows[0].Capacity - rows[0].Active_uses)
      };
    }
  }
  return material;
}

// ==========================================
// STAFF TRANSACTIONS (CHECKOUT/RETURN)
// ==========================================

export async function processCheckout(catalogId, copyNo, cardNo, employeeId) {
  await tx(async (conn) => {
    // Lock order is always PATRON -> COPY. `FOR UPDATE OF p` locks only the patron row: a plain
    // `... JOIN MEMBERSHIP_TYPE ... FOR UPDATE` would also X-lock the (5) MEMBERSHIP_TYPE rows and make
    // every checkout by every patron of the same type wait for each other.
    const [patronRows] = await conn.query(`
      SELECT p.Membership_type, m.Max_loans, m.Loan_period_days
      FROM PATRON p JOIN MEMBERSHIP_TYPE m ON p.Membership_type = m.Membership_type
      WHERE p.Card_no = ?
      FOR UPDATE OF p
    `, [cardNo]);
    if (patronRows.length === 0) throw new DomainError(400, 'Patron not found.');

    const [loanCount] = await conn.query(`SELECT COUNT(*) as active_loans FROM LOAN WHERE Card_no = ? AND Return_date IS NULL`, [cardNo]);
    if (loanCount[0].active_loans >= patronRows[0].Max_loans) {
      throw new DomainError(400, `Patron has reached the maximum of ${patronRows[0].Max_loans} active loans.`);
    }

    const [copyRows] = await conn.query(`SELECT Status FROM COPY WHERE Catalog_id = ? AND Copy_no = ? FOR UPDATE`, [catalogId, copyNo]);
    if (copyRows.length === 0) throw new DomainError(400, 'Copy not found.');
    if (copyRows[0].Status !== 'Available') throw new DomainError(400, `Copy is currently '${copyRows[0].Status}'.`);

    try {
      await conn.query(`
        INSERT INTO LOAN (Checkout_date, Due_date, Catalog_id, Copy_no, Card_no, Employee_id)
        VALUES (CURDATE(), DATE_ADD(CURDATE(), INTERVAL ? DAY), ?, ?, ?, ?)
      `, [patronRows[0].Loan_period_days, catalogId, copyNo, cardNo, employeeId]);
    } catch (e) {
      // UNIQUE uq_loan_event (Catalog_id, Copy_no, Checkout_date): one loan per copy per calendar day
      if (e.code === 'ER_DUP_ENTRY' && /uq_loan_event/.test(e.sqlMessage)) {
        throw new DomainError(409, 'This copy was already lent out (and returned) today. A copy can be checked out once per day.');
      }
      // UNIQUE uq_one_open_loan (generated Open_copy): the schema's safety net. With the D2 locks this should be
      // unreachable; if a bug or a direct SQL session ever got here, the database still refuses the 2nd open loan.
      if (e.code === 'ER_DUP_ENTRY' && /uq_one_open_loan/.test(e.sqlMessage)) {
        throw new DomainError(409, 'This copy already has an open loan.');
      }
      throw e;
    }

    // The patron's hold on this title, if any, is now fulfilled
    await conn.query(`
      UPDATE RESERVATION SET Status = 'Fulfilled'
      WHERE Card_no = ? AND Catalog_id = ? AND Status IN ('Pending', 'Ready')
    `, [cardNo, catalogId]);

    await conn.query(`UPDATE COPY SET Status = 'Checked Out' WHERE Catalog_id = ? AND Copy_no = ?`, [catalogId, copyNo]);
  });
}

export async function processReturn(catalogId, copyNo) {
  return tx(async (conn) => {
    // Same lock order as checkout (COPY before LOAN), so a return and a checkout of one copy queue up
    // on the COPY row instead of deadlocking; two simultaneous returns of one copy are serialized here too.
    const [copyRows] = await conn.query(`SELECT Status FROM COPY WHERE Catalog_id = ? AND Copy_no = ? FOR UPDATE`, [catalogId, copyNo]);
    if (copyRows.length === 0) throw new DomainError(400, 'Copy not found.');

    const [activeLoans] = await conn.query(`
      SELECT l.Loan_id, l.Due_date, m.Daily_fine_rate
      FROM LOAN l JOIN PATRON p ON l.Card_no = p.Card_no JOIN MEMBERSHIP_TYPE m ON p.Membership_type = m.Membership_type
      WHERE l.Catalog_id = ? AND l.Copy_no = ? AND l.Return_date IS NULL
      FOR UPDATE OF l
    `, [catalogId, copyNo]);
    if (activeLoans.length === 0) throw new DomainError(400, 'No active loan found.');
    const loan = activeLoans[0];

    await conn.query(`
      UPDATE LOAN SET Return_date = CURDATE(), Fine_amount = GREATEST(0, DATEDIFF(CURDATE(), Due_date)) * ? WHERE Loan_id = ?
    `, [loan.Daily_fine_rate, loan.Loan_id]);

    await conn.query(`UPDATE COPY SET Status = 'Available' WHERE Catalog_id = ? AND Copy_no = ?`, [catalogId, copyNo]);

    const [updated] = await conn.query(`SELECT Fine_amount FROM LOAN WHERE Loan_id = ?`, [loan.Loan_id]);
    return updated[0].Fine_amount;
  });
}

// ==========================================
// AUTHENTICATION & REGISTRATION
// ==========================================

export async function getPatronByEmail(email) {
  const [rows] = await pool.query(`
    SELECT Card_no as id, Fname as name, Email, Password_hash, 'patron' AS role 
    FROM PATRON WHERE Email = ?
  `, [email]);
  return rows[0];
}

export async function getStaffByEmail(email) {
  const [rows] = await pool.query(`
    SELECT Employee_id as id, Fname as name, Email, Password_hash, 'staff' AS role 
    FROM STAFF WHERE Email = ?
  `, [email]);
  return rows[0];
}

// B1: one transaction = ZIP_CODE row (if new), PATRON row, PATRON_PHONE rows.
// Duplicate e-mail is rejected by the UNIQUE constraint (error 1062), not by a pre-check.
export async function createPatron({ fname, lname, email, passwordHash, street, city, zip, state, membershipType, phones }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Keep an existing ZIP's city/state; only add the row when the ZIP is new.
    await conn.query(
      `INSERT INTO ZIP_CODE (Zip, City, State) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE Zip = Zip`,
      [zip, city, state]);

    const [result] = await conn.query(`
      INSERT INTO PATRON (Fname, Lname, Email, Password_hash, Street, Zip, Membership_type, Join_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, CURDATE())
    `, [fname, lname, email, passwordHash, street, zip, membershipType]);
    const cardNo = result.insertId;

    await conn.query(
      `INSERT INTO PATRON_PHONE (Card_no, Phone) VALUES ?`,
      [phones.map((p) => [cardNo, p])]);

    await conn.commit();
    return cardNo;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function getMembershipTypes() {
  const [rows] = await pool.query(`
    SELECT Membership_type AS name, Max_loans AS maxLoans,
           Loan_period_days AS loanPeriodDays, Daily_fine_rate AS dailyFineRate
    FROM MEMBERSHIP_TYPE
    ORDER BY Membership_type
  `);
  return rows;
}

export async function getZip(zip) {
  const [rows] = await pool.query(
    `SELECT City AS city, State AS state FROM ZIP_CODE WHERE Zip = ?`, [zip]);
  return rows[0];
}

// ==========================================
// PATRON DASHBOARD
// ==========================================

export async function getPatronProfile(cardNo) {
  const [rows] = await pool.query(`
    SELECT 
      p.Fname AS fname, 
      p.Lname AS lname, 
      p.Email AS email, 
      p.Card_no AS cardNo,
      DATE_FORMAT(p.Join_date, '%Y-%m-%d') AS joinDate,
      p.Membership_type AS membershipType,
      mt.Max_loans AS maxLoans,
      mt.Loan_period_days AS loanPeriodDays,
      mt.Daily_fine_rate AS dailyFineRate
    FROM PATRON p
    JOIN MEMBERSHIP_TYPE mt ON p.Membership_type = mt.Membership_type
    WHERE p.Card_no = ?
  `, [cardNo]);
  
  return rows[0];
}

export async function getPatronActiveLoans(cardNo) {
  // 1. Get active loans and their live accruing fines
  const [currentRows] = await pool.query(`
    SELECT l.Loan_id AS loanId, m.Catalog_id AS catalogId, m.Title AS title, m.Material_type AS type, l.Copy_no AS copyNo,
           DATE_FORMAT(l.Checkout_date, '%Y-%m-%d') AS checkoutDate,
           DATE_FORMAT(l.Due_date, '%Y-%m-%d') AS dueDate,
           GREATEST(0, DATEDIFF(CURDATE(), l.Due_date)) AS daysOverdue,
           (GREATEST(0, DATEDIFF(CURDATE(), l.Due_date)) * mt.Daily_fine_rate) AS fine
    FROM LOAN l
    JOIN MATERIAL m ON l.Catalog_id = m.Catalog_id
    JOIN PATRON p ON l.Card_no = p.Card_no
    JOIN MEMBERSHIP_TYPE mt ON p.Membership_type = mt.Membership_type
    WHERE l.Card_no = ? AND l.Return_date IS NULL
    ORDER BY l.Due_date ASC, l.Loan_id ASC
  `, [cardNo]);

  // 2. Get the sum of fines from ALREADY returned loans
  const [returnedRows] = await pool.query(`
    SELECT SUM(Fine_amount) AS returnedFines
    FROM LOAN 
    WHERE Card_no = ? AND Return_date IS NOT NULL
  `, [cardNo]);
  
  const returnedLoans = Number(returnedRows[0].returnedFines) || 0;
  
  const currentLoans = currentRows.reduce((sum, loan) => sum + Number(loan.fine || 0), 0);

  return {
    current: currentRows,
    fines: {
      total: Math.round((currentLoans + returnedLoans) * 100) / 100,
      currentLoans: currentLoans,
      returnedLoans: returnedLoans
    }
  };
}

// All of a patron's holds, active ones first. queuePosition counts the active holds ahead on the same title
// (earlier date, or the same date and a smaller card number), so two holds never share a position.
export async function getPatronHolds(cardNo) {
  const [rows] = await pool.query(`
    SELECT m.Catalog_id AS catalogId, m.Title AS title, m.Material_type AS type,
           DATE_FORMAT(r.Date_placed, '%Y-%m-%d') AS datePlaced,
           r.Status AS status,
           CASE WHEN r.Status IN ('Pending', 'Ready') THEN
             (SELECT COUNT(*) + 1
                FROM RESERVATION r2
               WHERE r2.Catalog_id = r.Catalog_id
                 AND r2.Status IN ('Pending', 'Ready')
                 AND (r2.Date_placed < r.Date_placed
                      OR (r2.Date_placed = r.Date_placed AND r2.Card_no < r.Card_no)))
           END AS queuePosition
    FROM RESERVATION r
    JOIN MATERIAL m ON r.Catalog_id = m.Catalog_id
    WHERE r.Card_no = ?
    ORDER BY (r.Status IN ('Pending', 'Ready')) DESC, r.Date_placed DESC, r.Catalog_id ASC
    LIMIT 100
  `, [cardNo]);
  return rows;
}

// Active and past e-book / stream access; `active` tells the dashboard which list each row belongs to.
export async function getPatronDigitalAccess(cardNo) {
  const [rows] = await pool.query(`
    SELECT m.Catalog_id AS catalogId, m.Title AS title, m.Material_type AS type,
           DATE_FORMAT(da.Start_date, '%Y-%m-%d') AS startDate,
           DATE_FORMAT(da.End_date, '%Y-%m-%d') AS endDate,
           da.Access_type AS accessType,
           ${ACTIVE_ACCESS} AS active
    FROM DIGITAL_ACCESS da
    JOIN MATERIAL m ON da.Catalog_id = m.Catalog_id
    WHERE da.Card_no = ?
    ORDER BY active DESC, da.Start_date DESC, da.Catalog_id ASC
    LIMIT 100
  `, [cardNo]);
  return rows.map(r => ({ ...r, active: !!r.active }));
}

export async function getPatronLoanHistory(cardNo, pageArg = 1) {
  const page = Math.max(1, parseInt(pageArg, 10) || 1);
  const limit = 10;
  const offset = (page - 1) * limit;

  const [countRows] = await pool.query(`
    SELECT COUNT(*) as total FROM LOAN WHERE Card_no = ? AND Return_date IS NOT NULL
  `, [cardNo]);
  const total = countRows[0].total || 0;

  const [rows] = await pool.query(`
    SELECT l.Loan_id AS loanId, m.Catalog_id AS catalogId, m.Title AS title, l.Copy_no AS copyNo,
           DATE_FORMAT(l.Checkout_date, '%Y-%m-%d') AS checkoutDate,
           DATE_FORMAT(l.Due_date, '%Y-%m-%d') AS dueDate,
           DATE_FORMAT(l.Return_date, '%Y-%m-%d') AS returnDate,
           (l.Return_date > l.Due_date) AS late,
           l.Fine_amount AS fine
    FROM LOAN l
    JOIN MATERIAL m ON l.Catalog_id = m.Catalog_id
    WHERE l.Card_no = ? AND l.Return_date IS NOT NULL
    ORDER BY l.Return_date DESC, l.Loan_id DESC
    LIMIT ? OFFSET ?
  `, [cardNo, limit, offset]);

  // Convert the MySQL 1/0 tinyint to a strict boolean for React
  const data = rows.map(r => ({ ...r, late: !!r.late }));

  return { total, data, page: Number(page), totalPages: Math.ceil(total / limit) || 1 };
}

// ==========================================
// PATRON ACTIONS (HOLDS & DIGITAL)
// ==========================================

export async function getTitleStatus(cardNo, catalogId) {
  // Get active hold details
  const [holds] = await pool.query(`
    SELECT Status AS status, 
           DATE_FORMAT(Date_placed, '%Y-%m-%d') AS datePlaced 
    FROM RESERVATION 
    WHERE Card_no = ? AND Catalog_id = ? AND Status IN ('Pending', 'Ready')
  `, [cardNo, catalogId]);

  // Get active digital access details
  const [digital] = await pool.query(`
    SELECT DATE_FORMAT(da.Start_date, '%Y-%m-%d') AS startDate, 
           DATE_FORMAT(da.End_date, '%Y-%m-%d') AS endDate 
    FROM DIGITAL_ACCESS da
    WHERE da.Card_no = ? AND da.Catalog_id = ? AND ${ACTIVE_ACCESS}
  `, [cardNo, catalogId]);

  // Return the exact structure expected by MaterialDetail.jsx
  return {
    hold: holds.length > 0 ? holds[0] : null,
    access: digital.length > 0 ? digital[0] : null
  };
}

// One active (Pending/Ready) hold per patron per title.
export async function placeHold(cardNo, catalogId) {
  await tx(async (conn) => {
    // 0. Lock this patron's row first: a double-click / second tab waits here, then sees the first hold.
    await conn.query(`SELECT Card_no FROM PATRON WHERE Card_no = ? FOR UPDATE`, [cardNo]);

    // 1. Validate the material exists cleanly to prevent raw Foreign Key database errors
    const [matRows] = await conn.query(`SELECT 1 FROM MATERIAL WHERE Catalog_id = ?`, [catalogId]);
    if (matRows.length === 0) throw new DomainError(404, 'Material not found.');

    // 2. Enforce the one-active-hold rule
    const [existingHolds] = await conn.query(`
      SELECT 1 FROM RESERVATION
      WHERE Card_no = ? AND Catalog_id = ? AND Status IN ('Pending', 'Ready')
    `, [cardNo, catalogId]);
    if (existingHolds.length > 0) throw new DomainError(409, 'You already have an active hold on this title.');

    // 3. Place the hold. The key is (patron, title, date): if the patron cancelled this title earlier
    //    today, that row is reused instead of failing on the primary key.
    const [r] = await conn.query(`
      INSERT INTO RESERVATION (Card_no, Catalog_id, Date_placed, Status)
      VALUES (?, ?, CURDATE(), 'Pending')
      ON DUPLICATE KEY UPDATE Status = IF(Status IN ('Cancelled', 'Expired'), 'Pending', Status)
    `, [cardNo, catalogId]);
    if (r.affectedRows === 0) throw new DomainError(409, 'A hold on this title was already fulfilled today.');
  });
}

export async function cancelHold(cardNo, catalogId, datePlaced) {
  // Update status to 'Cancelled' instead of deleting to preserve hold history
  const [res] = await pool.query(`
    UPDATE RESERVATION
    SET Status = 'Cancelled'
    WHERE Card_no = ? AND Catalog_id = ? AND Date_placed = ? AND Status IN ('Pending', 'Ready')
  `, [cardNo, catalogId, datePlaced]);

  if (res.affectedRows === 0) throw new DomainError(404, 'Active hold not found or already processed.');
}

// Borrow an e-book / start a stream, only while active accesses < the title's limit
// (EBOOK.Num_licenses or STREAMING_TITLE.Max_streams). Returns { accessType, endDate }.
export async function startDigitalAccess(cardNo, catalogId) {
  return tx(async (conn) => {
    // 1. Lock the parent MATERIAL row FIRST to serialize all borrowers of this title. This happens before
    //    any plain SELECT, so the snapshot read below is taken after the previous borrower has committed.
    const [matRows] = await conn.query(`SELECT Material_type FROM MATERIAL WHERE Catalog_id = ? FOR UPDATE`, [catalogId]);
    if (matRows.length === 0) throw new DomainError(404, 'Material not found.');

    const mType = matRows[0].Material_type;
    if (mType !== 'EBook' && mType !== 'Streaming') {
      throw new DomainError(400, 'Digital access is only available for E-books and Streaming titles.');
    }

    // 2. One active access per patron per title
    const [existing] = await conn.query(`
      SELECT 1 FROM DIGITAL_ACCESS da
      WHERE da.Card_no = ? AND da.Catalog_id = ? AND ${ACTIVE_ACCESS}
    `, [cardNo, catalogId]);
    if (existing.length > 0) throw new DomainError(409, 'You already have active access to this title.');

    // 3. The title's limit (and, for streams, an unexpired license)
    let maxCap, accessType, days;
    if (mType === 'EBook') {
      const [capRows] = await conn.query(`SELECT Num_licenses AS maxCap FROM EBOOK WHERE Catalog_id = ? FOR UPDATE`, [catalogId]);
      if (capRows.length === 0) throw new DomainError(404, 'Material not found.');
      maxCap = capRows[0].maxCap;
      accessType = 'Borrow';
      days = EBOOK_ACCESS_DAYS;
    } else {
      const [capRows] = await conn.query(`
        SELECT Max_streams AS maxCap, (License_expiry IS NOT NULL AND License_expiry < CURDATE()) AS expired
        FROM STREAMING_TITLE WHERE Catalog_id = ? FOR UPDATE
      `, [catalogId]);
      if (capRows.length === 0) throw new DomainError(404, 'Material not found.');
      if (capRows[0].expired) throw new DomainError(409, 'The streaming license for this title has expired.');
      maxCap = capRows[0].maxCap;
      accessType = 'Stream';
      days = STREAM_ACCESS_DAYS;
    }

    const [activeRows] = await conn.query(`
      SELECT COUNT(*) AS currentUses FROM DIGITAL_ACCESS da
      WHERE da.Catalog_id = ? AND ${ACTIVE_ACCESS}
    `, [catalogId]);
    if (activeRows[0].currentUses >= maxCap) {
      throw new DomainError(409,
        `All ${mType === 'EBook' ? 'licenses' : 'concurrent streams'} are currently in use. You can place a hold instead.`,
        { canHold: true });
    }

    // 4. Grant access. The key is (patron, title, start date): if the patron returned it earlier today,
    //    that row is reused instead of failing on the primary key.
    await conn.query(`
      INSERT INTO DIGITAL_ACCESS (Card_no, Catalog_id, Start_date, End_date, Access_type)
      VALUES (?, ?, CURDATE(), DATE_ADD(CURDATE(), INTERVAL ? DAY), ?)
      ON DUPLICATE KEY UPDATE End_date = VALUES(End_date), Access_type = VALUES(Access_type)
    `, [cardNo, catalogId, days, accessType]);
    const [row] = await conn.query(`
      SELECT DATE_FORMAT(End_date, '%Y-%m-%d') AS endDate FROM DIGITAL_ACCESS
      WHERE Card_no = ? AND Catalog_id = ? AND Start_date = CURDATE()
    `, [cardNo, catalogId]);
    return { accessType, endDate: row[0].endDate };
  });
}

// Return an e-book / stop a stream early. Only an access that is active right now can be ended; its
// Start_date and history are left untouched, End_date becomes today (which frees the license at once).
export async function endDigitalAccess(cardNo, catalogId, startDate) {
  const [res] = await pool.query(`
    UPDATE DIGITAL_ACCESS da
    SET da.End_date = CURDATE()
    WHERE da.Card_no = ? AND da.Catalog_id = ? AND da.Start_date = ? AND ${ACTIVE_ACCESS}
  `, [cardNo, catalogId, startDate]);
  if (res.affectedRows === 0) throw new DomainError(404, 'No active access found to end.');
}

// ==========================================
// STAFF REPORTS
// ==========================================

export async function getOverdueReport(pageArg = 1) {
  const page = Math.max(1, parseInt(pageArg, 10) || 1);
  const limit = 20;
  const offset = (page - 1) * limit;

  // 1. Get Aggregate Totals
  const [aggRows] = await pool.query(`
    SELECT COUNT(*) AS total, 
           SUM(DATEDIFF(CURDATE(), l.Due_date) * mt.Daily_fine_rate) AS accruedFines
    FROM LOAN l
    JOIN PATRON p ON l.Card_no = p.Card_no
    JOIN MEMBERSHIP_TYPE mt ON p.Membership_type = mt.Membership_type
    WHERE l.Return_date IS NULL AND l.Due_date < CURDATE()
  `);
  
  const total = aggRows[0].total || 0;
  const accruedFines = aggRows[0].accruedFines || 0;

  // 2. Get Paginated Data
  const [dataRows] = await pool.query(`
    SELECT 
      l.Loan_id AS loanId,
      p.Fname AS fname,
      p.Lname AS lname,
      p.Card_no AS cardNo,
      p.Email AS email,
      (SELECT GROUP_CONCAT(Phone SEPARATOR ', ') FROM PATRON_PHONE WHERE Card_no = p.Card_no) AS phones,
      p.Street AS street,
      z.City AS city,
      z.State AS state,
      p.Zip AS zip,
      m.Catalog_id AS catalogId,
      m.Title AS title,
      l.Copy_no AS copyNo,
      DATE_FORMAT(l.Due_date, '%Y-%m-%d') AS dueDate,
      DATEDIFF(CURDATE(), l.Due_date) AS daysOverdue,
      (DATEDIFF(CURDATE(), l.Due_date) * mt.Daily_fine_rate) AS accruedFine
    FROM LOAN l
    JOIN PATRON p ON l.Card_no = p.Card_no
    JOIN ZIP_CODE z ON p.Zip = z.Zip
    JOIN MEMBERSHIP_TYPE mt ON p.Membership_type = mt.Membership_type
    JOIN MATERIAL m ON l.Catalog_id = m.Catalog_id
    WHERE l.Return_date IS NULL AND l.Due_date < CURDATE()
    ORDER BY l.Due_date ASC, l.Loan_id ASC
    LIMIT ? OFFSET ?
  `, [limit, offset]);

  // Return exactly what the React component expects
  return {
    total,
    accruedFines,
    page: Number(page),
    totalPages: Math.ceil(total / limit) || 1,
    data: dataRows
  };
}

export async function getLoanMonths() {
  const [rows] = await pool.query(`
    SELECT DATE_FORMAT(MIN(Checkout_date), '%Y-%m') AS first,
           DATE_FORMAT(MAX(Checkout_date), '%Y-%m') AS last
    FROM LOAN
  `);
  return rows[0];
}

// C5 rewrite. The baseline was `WHERE DATE_FORMAT(l.Checkout_date, '%Y-%m') = ?`: a function wrapped around the
// column is not sargable, so no index on Checkout_date could be used. The function is now applied to the constant
// instead, giving a half-open range that idx_loan_checkout (Checkout_date, Catalog_id) can serve.
export async function getTopTitles(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) throw new DomainError(400, 'Choose a month (YYYY-MM).');
  const [rows] = await pool.query(`
    SELECT m.Catalog_id AS catalogId, m.Title AS title, m.Material_type AS type, m.Genre AS genre,
           COUNT(l.Loan_id) AS loans
    FROM LOAN l
    JOIN MATERIAL m ON l.Catalog_id = m.Catalog_id
    WHERE l.Checkout_date >= STR_TO_DATE(CONCAT(?, '-01'), '%Y-%m-%d')
      AND l.Checkout_date <  DATE_ADD(STR_TO_DATE(CONCAT(?, '-01'), '%Y-%m-%d'), INTERVAL 1 MONTH)
    GROUP BY m.Catalog_id, m.Title, m.Material_type, m.Genre
    ORDER BY loans DESC, m.Title ASC, m.Catalog_id ASC
    LIMIT 10
  `, [month, month]);
  return { month, data: rows };
}

export async function getGenres() {
  const [rows] = await pool.query(`
    SELECT Genre AS genre, COUNT(*) AS titles
    FROM MATERIAL
    WHERE Genre IS NOT NULL AND Genre != ''
    GROUP BY Genre
    ORDER BY Genre ASC
  `);
  return rows;
}

// Loans per membership type for one genre. Membership types with no loans are listed with 0.
export async function getGenreLoans(genre) {
  if (typeof genre !== 'string' || !genre.trim()) throw new DomainError(400, 'Choose a genre.');
  const [rows] = await pool.query(`
    SELECT mt.Membership_type AS membershipType, COUNT(x.Loan_id) AS loans
    FROM MEMBERSHIP_TYPE mt
    LEFT JOIN (
      SELECT l.Loan_id, p.Membership_type
      FROM LOAN l
      JOIN MATERIAL m ON l.Catalog_id = m.Catalog_id
      JOIN PATRON p ON l.Card_no = p.Card_no
      WHERE m.Genre = ?
    ) x ON x.Membership_type = mt.Membership_type
    GROUP BY mt.Membership_type, mt.Max_loans
    ORDER BY loans DESC, mt.Max_loans ASC
  `, [genre.trim()]);

  const total = rows.reduce((sum, r) => sum + Number(r.loans), 0);
  return { total, data: rows };
}

// ==========================================
// DATA SEEDING (scripts/seed-accounts.js)
// ==========================================

// A known staff account for logging in (created if it does not exist yet).
export async function upsertAdminStaff(email, passwordHash) {
  await pool.query(`
    INSERT INTO STAFF (Fname, Lname, Email, Phone, Job_title, Hire_date, Password_hash)
    VALUES ('Library', 'Admin', ?, '214-555-0100', 'Library Administrator', '2020-01-01', ?)
    ON DUPLICATE KEY UPDATE Password_hash = IFNULL(Password_hash, ?)
  `, [email, passwordHash, passwordHash]);
}

export async function getUnseededStaff() {
  const [rows] = await pool.query(`SELECT Employee_id AS id, Email FROM STAFF WHERE Password_hash IS NULL`);
  return rows;
}

// Only the first `maxCardNo` patrons get a login; the rest of the bulk-loaded patrons stay without one.
export async function getUnseededPatrons(maxCardNo) {
  const [rows] = await pool.query(`SELECT Card_no AS id, Email FROM PATRON WHERE Password_hash IS NULL AND Card_no <= ?`, [maxCardNo]);
  return rows;
}

export async function seedStaffPassword(id, hash) {
  await pool.query(`UPDATE STAFF SET Password_hash = ? WHERE Employee_id = ?`, [hash, id]);
}

export async function seedPatronPassword(id, hash) {
  await pool.query(`UPDATE PATRON SET Password_hash = ? WHERE Card_no = ?`, [hash, id]);
}

export async function getPatronEmail(cardNo) {
  const [rows] = await pool.query(`SELECT Email FROM PATRON WHERE Card_no = ?`, [cardNo]);
  return rows[0]?.Email;
}

export async function closePool() {
  await pool.end();
}