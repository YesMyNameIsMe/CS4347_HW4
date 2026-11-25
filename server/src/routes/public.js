import express from 'express';
import {pool} from '../db.js';

const router = express.Router();

router.get('/catalog', async (req, res) => {
  try {
    const {
      title, creator, genre, language, yearStart, yearEnd,
      type, isbn, available, sort, page = 1
    } = req.query;

    const limit = 20;
    const offset = (Number(page) - 1) * limit;
    const params = [];

    // Base query
    let query = `
      SELECT m.Catalog_id, m.Title, m.Pub_year, m.Genre, m.Language, m.Material_type,
             GROUP_CONCAT(DISTINCT cr.Name SEPARATOR ', ') AS Creators,
             b.ISBN,
             (EXISTS (
                SELECT 1 FROM COPY c 
                WHERE c.Catalog_id = m.Catalog_id AND c.Status = 'Available'
              ) OR m.Material_type IN ('EBook', 'Streaming')) AS Available_Now
      FROM MATERIAL m
      LEFT JOIN MATERIAL_CREATOR mc ON m.Catalog_id = mc.Catalog_id
      LEFT JOIN CREATOR cr ON mc.Creator_id = cr.Creator_id
      LEFT JOIN BOOK b ON m.Catalog_id = b.Catalog_id
      WHERE 1=1
    `;

    // Dynamic Filters
    if (title) { 
      query += ` AND m.Title LIKE ?`; 
      params.push(`%${title}%`); 
    }
    if (creator) {
      // Use EXISTS so we still SELECT all creators for the material in the GROUP_CONCAT
      query += ` AND EXISTS (
        SELECT 1 FROM MATERIAL_CREATOR mc2
        JOIN CREATOR cr2 ON mc2.Creator_id = cr2.Creator_id
        WHERE mc2.Catalog_id = m.Catalog_id AND cr2.Name LIKE ?
      )`;
      params.push(`%${creator}%`);
    }
    if (genre) { 
      query += ` AND m.Genre LIKE ?`; 
      params.push(`%${genre}%`); 
    }
    if (language) { 
      query += ` AND m.Language LIKE ?`; 
      params.push(`%${language}%`); 
    }
    if (yearStart) { 
      query += ` AND m.Pub_year >= ?`; 
      params.push(Number(yearStart)); 
    }
    if (yearEnd) { 
      query += ` AND m.Pub_year <= ?`; 
      params.push(Number(yearEnd)); 
    }
    if (type) { 
      query += ` AND m.Material_type = ?`; 
      params.push(type); 
    }
    if (isbn) { 
      query += ` AND b.ISBN = ?`; 
      params.push(isbn); 
    }

    query += ` GROUP BY m.Catalog_id, b.ISBN`;

    // Availability Filter (using HAVING because Available_Now is an alias)
    if (available === 'true') {
      query += ` HAVING Available_Now = 1`;
    }

    // Pagination - get total count first for frontend pagination controls
    const countQuery = `SELECT COUNT(*) AS total FROM (${query}) AS sub`;
    const [countResult] = await pool.query(countQuery, params);
    const total = countResult[0].total;

    // Sorting
    const sortOptions = {
      'title_asc': 'm.Title ASC',
      'title_desc': 'm.Title DESC',
      'year_asc': 'm.Pub_year ASC',
      'year_desc': 'm.Pub_year DESC'
    };
    const orderBy = sortOptions[sort] || sortOptions['title_asc'];
    
    query += ` ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
    
    // Execute final query
    const [rows] = await pool.query(query, [...params, limit, offset]);

    res.json({
      data: rows,
      total,
      page: Number(page),
      totalPages: Math.ceil(total / limit)
    });
  } catch (error) {
    console.error("Catalog Search error:", error);
    res.status(500).json({ error: 'Database search failed' });
  }
});

router.get('/catalog/:id', async (req, res) => {
  const { id } = req.params;
  const conn = await pool.getConnection();
  
  try {
    // 1. Get Base Material Info
    const [matRows] = await conn.query(`
      SELECT m.Catalog_id, m.Title, m.Pub_year, m.Genre, m.Language, m.Material_type, p.Name as Publisher_Name
      FROM MATERIAL m
      LEFT JOIN PUBLISHER p ON m.Publisher_id = p.Publisher_id
      WHERE m.Catalog_id = ?
    `, [id]);
    
    if (matRows.length === 0) {
      return res.status(404).json({ error: 'Material not found' });
    }
    const material = matRows[0];

    // 2. Get Creators & Roles
    const [creatorRows] = await conn.query(`
      SELECT c.Name, mc.Role 
      FROM MATERIAL_CREATOR mc
      JOIN CREATOR c ON mc.Creator_id = c.Creator_id
      WHERE mc.Catalog_id = ?
    `, [id]);
    material.Creators = creatorRows;

    // 3. Get Physical Copies OR Digital Status
    if (['Book', 'CD', 'DVD'].includes(material.Material_type)) {
      const [copyRows] = await conn.query(`
        SELECT c.Copy_no, c.Status, c.Phys_condition, s.Location_desc 
        FROM COPY c
        LEFT JOIN SHELF s ON c.Shelf_id = s.Shelf_id
        WHERE c.Catalog_id = ?
      `, [id]);
      material.Copies = copyRows;
    } else if (material.Material_type === 'EBook') {
      const [ebookRows] = await conn.query(`
        SELECT e.Num_licenses, 
               (SELECT COUNT(*) FROM DIGITAL_ACCESS da 
                WHERE da.Catalog_id = e.Catalog_id 
                AND (da.End_date IS NULL OR da.End_date >= CURDATE())) AS Active_uses 
        FROM EBOOK e WHERE e.Catalog_id = ?
      `, [id]);
      
      if (ebookRows.length > 0) {
        material.DigitalStats = {
          Total: ebookRows[0].Num_licenses,
          Available: Math.max(0, ebookRows[0].Num_licenses - ebookRows[0].Active_uses)
        };
      }
    } else if (material.Material_type === 'Streaming') {
      const [streamRows] = await conn.query(`
        SELECT s.Max_streams, 
               (SELECT COUNT(*) FROM DIGITAL_ACCESS da 
                WHERE da.Catalog_id = s.Catalog_id 
                AND (da.End_date IS NULL OR da.End_date >= CURDATE())) AS Active_uses 
        FROM STREAMING_TITLE s WHERE s.Catalog_id = ?
      `, [id]);
      
      if (streamRows.length > 0) {
        material.DigitalStats = {
          Total: streamRows[0].Max_streams,
          Available: Math.max(0, streamRows[0].Max_streams - streamRows[0].Active_uses)
        };
      }
    }

    res.json(material);
  } catch (error) {
    console.error("Material detail error:", error);
    res.status(500).json({ error: 'Database error' });
  } finally {
    conn.release();
  }
});

export default router;