
-- The application's title search uses MATCH ... AGAINST, so idx_material_title MUST exist for the app to run.
USE librarydb;

-- Overdue report: WHERE Return_date IS NULL AND Due_date < CURDATE() ORDER BY Due_date, Loan_id LIMIT n.
-- Return_date first (equality on NULL), Due_date second (range + order); InnoDB appends Loan_id, so no filesort.
CREATE INDEX idx_loan_overdue ON LOAN (Return_date, Due_date);

-- Checkout loan count and patron dashboard: WHERE Card_no = ? AND Return_date IS NULL [ORDER BY Due_date, Loan_id].
-- COUNT(*) is answered from the index alone (covering, "Using index"); the dashboard needs no sort.
-- Starts with Card_no, so this composite index can also support the LOAN foreign key to PATRON.
-- Check SHOW INDEX to see whether a separate single-column foreign-key index is still present.
CREATE INDEX idx_loan_card_open ON LOAN (Card_no, Return_date, Due_date);

-- Top-10 titles per month: a range on Checkout_date, grouped by Catalog_id (covering for the aggregation).
CREATE INDEX idx_loan_checkout ON LOAN (Checkout_date, Catalog_id);

-- Catalog search by genre + year range.
CREATE INDEX idx_material_genre_year ON MATERIAL (Genre, Pub_year);

-- Catalog search by title keyword (LIKE '%word%' cannot use a B+-tree).
CREATE FULLTEXT INDEX idx_material_title ON MATERIAL (Title);

ANALYZE TABLE LOAN, MATERIAL;
