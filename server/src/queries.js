import { pool } from './db.js';
const ACTIVE_ACCESS = "(da.End_date IS NULL OR da.End_date >= CURDATE())";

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
               WHERE st.Catalog_id = m.Catalog_id AND st.Max_streams > (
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

  if (filters.title) { query += ` AND m.Title LIKE ?`; params.push(`%${filters.title}%`); }
  if (filters.creator) {
    query += ` AND EXISTS (
      SELECT 1 FROM MATERIAL_CREATOR mc2
      JOIN CREATOR cr2 ON mc2.Creator_id = cr2.Creator_id
      WHERE mc2.Catalog_id = m.Catalog_id AND cr2.Name LIKE ?
    )`;
    params.push(`%${filters.creator}%`);
  }
  if (filters.genre) { query += ` AND m.Genre LIKE ?`; params.push(`%${filters.genre}%`); }
  if (filters.language) { query += ` AND m.Language LIKE ?`; params.push(`%${filters.language}%`); }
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
  const conn = await pool.getConnection();
  try {
    const [matRows] = await conn.query(`
      SELECT m.Catalog_id, m.Title, m.Pub_year, m.Genre, m.Language, m.Material_type, p.Name as Publisher_Name
      FROM MATERIAL m
      LEFT JOIN PUBLISHER p ON m.Publisher_id = p.Publisher_id
      WHERE m.Catalog_id = ?
    `, [catalogId]);
    
    if (matRows.length === 0) return null;
    const material = matRows[0];

    const [creatorRows] = await conn.query(`
      SELECT c.Name, mc.Role 
      FROM MATERIAL_CREATOR mc
      JOIN CREATOR c ON mc.Creator_id = c.Creator_id
      WHERE mc.Catalog_id = ?
    `, [catalogId]);
    material.Creators = creatorRows;

    if (['Book', 'CD', 'DVD'].includes(material.Material_type)) {
      const [copyRows] = await conn.query(`
        SELECT c.Copy_no, c.Status, c.Phys_condition, s.Location_desc 
        FROM COPY c
        LEFT JOIN SHELF s ON c.Shelf_id = s.Shelf_id
        WHERE c.Catalog_id = ?
      `, [catalogId]);
      material.Copies = copyRows;
    } else {
      const table = material.Material_type === 'EBook' ? 'EBOOK' : 'STREAMING_TITLE';
      const capCol = material.Material_type === 'EBook' ? 'Num_licenses' : 'Max_streams';
      const [digitalRows] = await conn.query(`
        SELECT t.${capCol} as Capacity, 
               (SELECT COUNT(*) FROM DIGITAL_ACCESS da 
                WHERE da.Catalog_id = t.Catalog_id 
                AND ${ACTIVE_ACCESS}) AS Active_uses
        FROM ${table} t WHERE t.Catalog_id = ?
      `, [catalogId]);
      if (digitalRows.length > 0) {
        material.DigitalStats = {
          Total: digitalRows[0].Capacity,
          Available: Math.max(0, digitalRows[0].Capacity - digitalRows[0].Active_uses)
        };
      }
    }
    return material;
  } finally {
    conn.release();
  }
}

// ==========================================
// STAFF TRANSACTIONS (CHECKOUT/RETURN)
// ==========================================

export async function processCheckout(catalogId, copyNo, cardNo, employeeId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [copyRows] = await conn.query(`SELECT Status FROM COPY WHERE Catalog_id = ? AND Copy_no = ? FOR UPDATE`, [catalogId, copyNo]);
    if (copyRows.length === 0) throw new Error('Copy not found.');
    if (copyRows[0].Status !== 'Available') throw new Error(`Copy is currently '${copyRows[0].Status}'.`);

    const [patronRows] = await conn.query(`
      SELECT p.Membership_type, m.Max_loans, m.Loan_period_days 
      FROM PATRON p JOIN MEMBERSHIP_TYPE m ON p.Membership_type = m.Membership_type 
      WHERE p.Card_no = ?
    `, [cardNo]);
    if (patronRows.length === 0) throw new Error('Patron not found.');
    
    const [loanCount] = await conn.query(`SELECT COUNT(*) as active_loans FROM LOAN WHERE Card_no = ? AND Return_date IS NULL`, [cardNo]);
    if (loanCount[0].active_loans >= patronRows[0].Max_loans) throw new Error('Patron has reached maximum loans.');

    await conn.query(`
      INSERT INTO LOAN (Checkout_date, Due_date, Catalog_id, Copy_no, Card_no, Employee_id)
      VALUES (CURDATE(), DATE_ADD(CURDATE(), INTERVAL ? DAY), ?, ?, ?, ?)
    `, [patronRows[0].Loan_period_days, catalogId, copyNo, cardNo, employeeId]);

    await conn.query(`UPDATE COPY SET Status = 'Checked Out' WHERE Catalog_id = ? AND Copy_no = ?`, [catalogId, copyNo]);

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function processReturn(catalogId, copyNo) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [activeLoans] = await conn.query(`
      SELECT l.Loan_id, l.Due_date, m.Daily_fine_rate
      FROM LOAN l JOIN PATRON p ON l.Card_no = p.Card_no JOIN MEMBERSHIP_TYPE m ON p.Membership_type = m.Membership_type
      WHERE l.Catalog_id = ? AND l.Copy_no = ? AND l.Return_date IS NULL FOR UPDATE
    `, [catalogId, copyNo]);
    
    if (activeLoans.length === 0) throw new Error('No active loan found.');
    const loan = activeLoans[0];

    await conn.query(`
      UPDATE LOAN SET Return_date = CURDATE(), Fine_amount = GREATEST(0, DATEDIFF(CURDATE(), Due_date)) * ? WHERE Loan_id = ?
    `, [loan.Daily_fine_rate, loan.Loan_id]);

    await conn.query(`UPDATE COPY SET Status = 'Available' WHERE Catalog_id = ? AND Copy_no = ?`, [catalogId, copyNo]);

    const [updated] = await conn.query(`SELECT Fine_amount FROM LOAN WHERE Loan_id = ?`, [loan.Loan_id]);
    await conn.commit();
    return updated[0].Fine_amount;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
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
    ORDER BY l.Due_date ASC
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
      total: currentLoans + returnedLoans,
      currentLoans: currentLoans,
      returnedLoans: returnedLoans
    }
  };
}

export async function getPatronHolds(cardNo) {
  const [rows] = await pool.query(`
    SELECT m.Catalog_id AS catalogId, m.Title AS title, m.Material_type AS type,
           DATE_FORMAT(r.Date_placed, '%Y-%m-%d') AS datePlaced,
           r.Status AS status,
           (
             SELECT COUNT(*) + 1 
             FROM RESERVATION r2 
             WHERE r2.Catalog_id = r.Catalog_id 
               AND r2.Status IN ('Pending', 'Ready') 
               AND r2.Date_placed < r.Date_placed
           ) AS queuePosition
    FROM RESERVATION r
    JOIN MATERIAL m ON r.Catalog_id = m.Catalog_id
    WHERE r.Card_no = ?
    ORDER BY r.Date_placed DESC
  `, [cardNo]);
  return rows;
}

export async function getPatronDigitalAccess(cardNo) {
  const [rows] = await pool.query(`
    SELECT m.Catalog_id AS catalogId, m.Title AS title, m.Material_type AS type,
           DATE_FORMAT(da.Start_date, '%Y-%m-%d') AS startDate,
           DATE_FORMAT(da.End_date, '%Y-%m-%d') AS endDate,
           da.Access_type AS accessType,
           (${ACTIVE_ACCESS}) AS active
    FROM DIGITAL_ACCESS da
    JOIN MATERIAL m ON da.Catalog_id = m.Catalog_id
    WHERE da.Card_no = ?
    ORDER BY da.Start_date DESC
  `, [cardNo]);
  
  return rows.map(r => ({ ...r, active: !!r.active }));
}

export async function getPatronLoanHistory(cardNo, page = 1) {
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

export async function placeHold(cardNo, catalogId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Validate the material exists cleanly to prevent raw Foreign Key database errors
    const [matRows] = await conn.query(`SELECT 1 FROM MATERIAL WHERE Catalog_id = ?`, [catalogId]);
    if (matRows.length === 0) {
      throw new Error('Material not found.');
    }

    // 2. Enforce the one-active-hold rule with a lock to prevent concurrent duplicates
    const [existingHolds] = await conn.query(`
      SELECT Status FROM RESERVATION 
      WHERE Card_no = ? AND Catalog_id = ? AND Status IN ('Pending', 'Ready') 
      FOR UPDATE
    `, [cardNo, catalogId]);
    
    if (existingHolds.length > 0) {
      throw new Error('You already have an active hold on this title.');
    }

    // 3. Place the hold
    await conn.query(`
      INSERT INTO RESERVATION (Card_no, Catalog_id, Date_placed, Status) 
      VALUES (?, ?, CURDATE(), 'Pending')
    `, [cardNo, catalogId]);

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    // Mask any remaining raw MySQL errors so table names don't reach the frontend
    if (error.code && error.code.startsWith('ER_')) {
      throw new Error('Failed to place hold due to a system rule.');
    }
    throw error;
  } finally {
    conn.release();
  }
}

export async function cancelHold(cardNo, catalogId, datePlaced) {
  // Update status to 'Cancelled' instead of deleting to preserve hold history
  const [res] = await pool.query(`
    UPDATE RESERVATION 
    SET Status = 'Cancelled' 
    WHERE Card_no = ? AND Catalog_id = ? AND Date_placed = ? AND Status IN ('Pending', 'Ready')
  `, [cardNo, catalogId, datePlaced]);
  
  if (res.affectedRows === 0) {
    throw new Error('Active hold not found or already processed.');
  }
}

export async function startDigitalAccess(cardNo, catalogId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Lock the parent MATERIAL row FIRST to serialize all access to this title.
    // This blocks concurrent transactions before they can establish a stale read-view snapshot.
    const [matRows] = await conn.query(`
      SELECT Material_type 
      FROM MATERIAL 
      WHERE Catalog_id = ? 
      FOR UPDATE
    `, [catalogId]);
    
    if (matRows.length === 0) throw new Error('Material not found.');
    
    const mType = matRows[0].Material_type;
    if (mType !== 'EBook' && mType !== 'Streaming') {
      throw new Error('Digital access is only available for E-books and Streaming titles.');
    }

    // 2. Enforce the one-active-access per patron rule
    const [existing] = await conn.query(`
      SELECT 1 FROM DIGITAL_ACCESS da 
      WHERE da.Card_no = ? AND da.Catalog_id = ? AND ${ACTIVE_ACCESS}
    `, [cardNo, catalogId]);
    
    if (existing.length > 0) {
      throw new Error('You already have active access to this title.');
    }

    // 3. Lock the specific capacity row and check live usage
    const table = mType === 'EBook' ? 'EBOOK' : 'STREAMING_TITLE';
    const capCol = mType === 'EBook' ? 'Num_licenses' : 'Max_streams';
    const accessType = mType === 'EBook' ? 'Borrow' : 'Stream';

    const [capRows] = await conn.query(`
      SELECT ${capCol} AS maxCap 
      FROM ${table} 
      WHERE Catalog_id = ? 
      FOR UPDATE
    `, [catalogId]);
    
    const [activeRows] = await conn.query(`
      SELECT COUNT(*) AS currentUses 
      FROM DIGITAL_ACCESS da 
      WHERE da.Catalog_id = ? AND ${ACTIVE_ACCESS}
    `, [catalogId]);
    
    if (activeRows[0].currentUses >= capRows[0].maxCap) {
      throw new Error(`All ${mType === 'EBook' ? 'licenses' : 'streams'} are currently in use.`);
    }

    // 4. Grant access (EBooks expire in 14 days; Streams stay active until stopped)
    if (mType === 'EBook') {
      await conn.query(`
        INSERT INTO DIGITAL_ACCESS (Card_no, Catalog_id, Start_date, End_date, Access_type)
        VALUES (?, ?, CURDATE(), DATE_ADD(CURDATE(), INTERVAL 14 DAY), ?)
      `, [cardNo, catalogId, accessType]);
    } else {
      await conn.query(`
        INSERT INTO DIGITAL_ACCESS (Card_no, Catalog_id, Start_date, End_date, Access_type)
        VALUES (?, ?, CURDATE(), NULL, ?)
      `, [cardNo, catalogId, accessType]);
    }

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function endDigitalAccess(cardNo, catalogId, startDate) {
  const [res] = await pool.query(`
    UPDATE DIGITAL_ACCESS 
    SET End_date = CURDATE() - INTERVAL 1 DAY,
        Start_date = LEAST(Start_date, CURDATE() - INTERVAL 1 DAY)
    WHERE Card_no = ? AND Catalog_id = ? AND Start_date = ?
  `, [cardNo, catalogId, startDate]);
  if (res.affectedRows === 0) throw new Error('Active digital access not found.');
}

// ==========================================
// STAFF REPORTS
// ==========================================

export async function getOverdueReport(page = 1) {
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

export async function getTopTitles(month) {
  const [rows] = await pool.query(`
    SELECT m.Catalog_id AS catalogId, m.Title AS title, m.Material_type AS type, m.Genre AS genre, 
           COUNT(l.Loan_id) AS loans
    FROM LOAN l
    JOIN MATERIAL m ON l.Catalog_id = m.Catalog_id
    WHERE DATE_FORMAT(l.Checkout_date, '%Y-%m') = ?
    GROUP BY m.Catalog_id, m.Title, m.Material_type, m.Genre
    ORDER BY loans DESC, m.Title ASC
    LIMIT 10
  `, [month]);
  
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

export async function getGenreLoans(genre) {
  const [rows] = await pool.query(`
    SELECT p.Membership_type AS membershipType, COUNT(l.Loan_id) AS loans
    FROM LOAN l
    JOIN MATERIAL m ON l.Catalog_id = m.Catalog_id
    JOIN PATRON p ON l.Card_no = p.Card_no
    WHERE m.Genre = ?
    GROUP BY p.Membership_type
    ORDER BY loans DESC
  `, [genre]);
  
  const total = rows.reduce((sum, r) => sum + Number(r.loans), 0);
  
  return { total, data: rows };
}

// ==========================================
// DATA SEEDING (scripts/seed-accounts.js)
// ==========================================

export async function getUnseededPatrons() {
  const [rows] = await pool.query(`SELECT Card_no AS id, Email FROM PATRON WHERE Password_hash IS NULL`);
  return rows;
}

export async function getUnseededStaff() {
  const [rows] = await pool.query(`SELECT Employee_id AS id, Email FROM STAFF WHERE Password_hash IS NULL`);
  return rows;
}

export async function seedPatronPassword(id, hash) {
  await pool.query(`UPDATE PATRON SET Password_hash = ? WHERE Card_no = ?`, [hash, id]);
}

export async function seedStaffPassword(id, hash) {
  await pool.query(`UPDATE STAFF SET Password_hash = ? WHERE Employee_id = ?`, [hash, id]);
}