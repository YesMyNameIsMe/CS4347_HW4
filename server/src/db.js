import 'dotenv/config';
import mysql from 'mysql2/promise';

export const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'librarydb',
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_POOL_SIZE || 10),   // the D4 concurrency test raises this to 30
  dateStrings: true, // return DATE columns as 'YYYY-MM-DD' strings
});
