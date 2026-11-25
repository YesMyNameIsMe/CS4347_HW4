-- Run ONCE if you already loaded an older schema.sql / data.sql (avoids reloading the data).
-- A fresh run of the updated schema.sql already contains these columns.
USE librarydb;
ALTER TABLE PATRON ADD COLUMN Password_hash VARCHAR(100) NULL;
ALTER TABLE STAFF  ADD COLUMN Password_hash VARCHAR(100) NULL;
