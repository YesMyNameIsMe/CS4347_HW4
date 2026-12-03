DROP DATABASE IF EXISTS librarydb;
CREATE DATABASE librarydb;
USE librarydb;

-- decomposition tables

-- Zip -> City, State (BR1); shared by PATRON and PUBLISHER
CREATE TABLE ZIP_CODE (
    Zip   VARCHAR(10) NOT NULL,
    City  VARCHAR(60) NOT NULL,
    State CHAR(2)     NOT NULL,
    PRIMARY KEY (Zip)
) ENGINE=InnoDB;

-- Membership_type -> Max_loans, Loan_period_days, Daily_fine_rate (BR2)
CREATE TABLE MEMBERSHIP_TYPE (
    Membership_type  VARCHAR(30)   NOT NULL,
    Max_loans        SMALLINT      NOT NULL,
    Loan_period_days SMALLINT      NOT NULL,
    Daily_fine_rate  DECIMAL(6,2)  NOT NULL,
    PRIMARY KEY (Membership_type),
    CONSTRAINT ck_mt_max_loans    CHECK (Max_loans > 0),
    CONSTRAINT ck_mt_period       CHECK (Loan_period_days > 0),
    CONSTRAINT ck_mt_fine         CHECK (Daily_fine_rate >= 0)
) ENGINE=InnoDB;

-- Section -> Floor (BR3)
CREATE TABLE LIBRARY_SECTION (
    Section VARCHAR(50) NOT NULL,
    Floor   SMALLINT    NOT NULL,
    PRIMARY KEY (Section)
) ENGINE=InnoDB;

-- People and organizations

CREATE TABLE PATRON (
    Card_no         INT UNSIGNED NOT NULL AUTO_INCREMENT,
    Fname           VARCHAR(50)  NOT NULL,
    Lname           VARCHAR(50)  NOT NULL,
    Email           VARCHAR(100) NOT NULL,
    Street          VARCHAR(100) NOT NULL,
    Zip             VARCHAR(10)  NOT NULL,
    Membership_type VARCHAR(30)  NOT NULL,
    Join_date       DATE         NOT NULL,
    PRIMARY KEY (Card_no),
    CONSTRAINT uq_patron_email UNIQUE (Email),
    CONSTRAINT fk_patron_zip FOREIGN KEY (Zip)
        -- ON DELETE RESTRICT: a ZIP row still used by a patron must not disappear.
        REFERENCES ZIP_CODE (Zip) ON DELETE RESTRICT,
    CONSTRAINT fk_patron_mtype FOREIGN KEY (Membership_type)
        -- ON DELETE RESTRICT: a membership plan in use cannot be dropped because patrons would lose their policy.
        REFERENCES MEMBERSHIP_TYPE (Membership_type) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- BR4: phone is multivalued
CREATE TABLE PATRON_PHONE (
    Card_no INT UNSIGNED NOT NULL,
    Phone   VARCHAR(20)  NOT NULL,
    PRIMARY KEY (Card_no, Phone),
    CONSTRAINT fk_patron_phone_patron FOREIGN KEY (Card_no)
        -- ON DELETE CASCADE: a phone number has to be related to a patron.
        REFERENCES PATRON (Card_no) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE STAFF (
    Employee_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    Fname       VARCHAR(50)  NOT NULL,
    Lname       VARCHAR(50)  NOT NULL,
    Email       VARCHAR(100) NOT NULL,
    Phone       VARCHAR(20),
    Job_title   VARCHAR(60)  NOT NULL,
    Hire_date   DATE         NOT NULL,
    PRIMARY KEY (Employee_id),
    CONSTRAINT uq_staff_email UNIQUE (Email)
) ENGINE=InnoDB;

CREATE TABLE PUBLISHER (
    Publisher_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    Name         VARCHAR(100) NOT NULL,
    Street       VARCHAR(100),
    Zip          VARCHAR(10),
    Phone        VARCHAR(20),
    Website      VARCHAR(200),
    PRIMARY KEY (Publisher_id),
    CONSTRAINT uq_publisher_name UNIQUE (Name),
    CONSTRAINT fk_publisher_zip FOREIGN KEY (Zip)
        -- ON DELETE RESTRICT: do not drop a ZIP row still used by a publisher.
        REFERENCES ZIP_CODE (Zip) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE CREATOR (
    Creator_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    Name       VARCHAR(100)  NOT NULL,
    Biography  TEXT,
    PRIMARY KEY (Creator_id)
) ENGINE=InnoDB;

-- Shelving

CREATE TABLE SHELF (
    Shelf_id      INT UNSIGNED NOT NULL AUTO_INCREMENT,
    Location_desc VARCHAR(100) NOT NULL,
    Section       VARCHAR(50)  NOT NULL,
    PRIMARY KEY (Shelf_id),
    CONSTRAINT fk_shelf_section FOREIGN KEY (Section)
       -- ON DELETE RESTRICT: a section that still has shelves can't be removed.
        REFERENCES LIBRARY_SECTION (Section) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- material superclass + one table per subtype

CREATE TABLE MATERIAL (
    Catalog_id    INT UNSIGNED NOT NULL AUTO_INCREMENT,
    Title         VARCHAR(200) NOT NULL,
    Pub_year      SMALLINT,
    Genre         VARCHAR(50),
    Language      VARCHAR(30),
    Material_type VARCHAR(10)  NOT NULL,
    Publisher_id  INT UNSIGNED NULL,
    PRIMARY KEY (Catalog_id),
    -- Lets subtype tables reference (Catalog_id, Material_type) so each catalog item can only have a subtype row of its own declared type.
    CONSTRAINT uq_material_id_type UNIQUE (Catalog_id, Material_type),
    CONSTRAINT ck_material_type CHECK
        (Material_type IN ('Book','CD','DVD','EBook','Streaming')),
    CONSTRAINT fk_material_publisher FOREIGN KEY (Publisher_id)
        -- ON DELETE SET NULL: the catalog record outlives its publisher; only the link is cleared.
        REFERENCES PUBLISHER (Publisher_id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE BOOK (
    Catalog_id    INT UNSIGNED NOT NULL,
    Material_type VARCHAR(10) GENERATED ALWAYS AS ('Book') STORED NOT NULL,
    ISBN          VARCHAR(17)  NOT NULL,
    Page_count    INT,
    Format        VARCHAR(20),
    PRIMARY KEY (Catalog_id),
    CONSTRAINT uq_book_isbn UNIQUE (ISBN),            -- BR5
    CONSTRAINT fk_book_material FOREIGN KEY (Catalog_id, Material_type)
        -- ON DELETE CASCADE: subtype row is part of its material.
        REFERENCES MATERIAL (Catalog_id, Material_type) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE CD (
    Catalog_id    INT UNSIGNED NOT NULL,
    Material_type VARCHAR(10) GENERATED ALWAYS AS ('CD') STORED NOT NULL,
    Track_count   INT,
    Duration_min  INT,
    PRIMARY KEY (Catalog_id),
    CONSTRAINT fk_cd_material FOREIGN KEY (Catalog_id, Material_type)
        -- ON DELETE CASCADE: subtype row is part of its material.
        REFERENCES MATERIAL (Catalog_id, Material_type) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE DVD (
    Catalog_id    INT UNSIGNED NOT NULL,
    Material_type VARCHAR(10) GENERATED ALWAYS AS ('DVD') STORED NOT NULL,
    Runtime_min   INT,
    MPAA_rating   VARCHAR(5),
    Region_code   TINYINT UNSIGNED,
    PRIMARY KEY (Catalog_id),
    CONSTRAINT fk_dvd_material FOREIGN KEY (Catalog_id, Material_type)
        -- ON DELETE CASCADE: subtype row is part of its material.
        REFERENCES MATERIAL (Catalog_id, Material_type) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE EBOOK (
    Catalog_id    INT UNSIGNED NOT NULL,
    Material_type VARCHAR(10) GENERATED ALWAYS AS ('EBook') STORED NOT NULL,
    File_format   VARCHAR(20),
    File_size_MB  DECIMAL(8,2),
    Num_licenses  INT NOT NULL DEFAULT 1,
    PRIMARY KEY (Catalog_id),
    CONSTRAINT fk_ebook_material FOREIGN KEY (Catalog_id, Material_type)
        -- ON DELETE CASCADE: subtype row is part of its material.
        REFERENCES MATERIAL (Catalog_id, Material_type) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE STREAMING_TITLE (
    Catalog_id     INT UNSIGNED NOT NULL,
    Material_type  VARCHAR(10) GENERATED ALWAYS AS ('Streaming') STORED NOT NULL,
    Access_url     VARCHAR(500) NOT NULL,
    License_expiry DATE,
    Max_streams    INT NOT NULL DEFAULT 1,
    PRIMARY KEY (Catalog_id),
    CONSTRAINT fk_streaming_material FOREIGN KEY (Catalog_id, Material_type)
        -- ON DELETE CASCADE: subtype row is part of its material.
        REFERENCES MATERIAL (Catalog_id, Material_type) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Physical copies (weak entity of material)

CREATE TABLE COPY (
    Catalog_id     INT UNSIGNED NOT NULL,
    Copy_no        INT UNSIGNED NOT NULL,
    Status         VARCHAR(12)  NOT NULL DEFAULT 'Available',
    Acquired_date  DATE,
    Phys_condition VARCHAR(50),
    Shelf_id       INT UNSIGNED NULL,
    PRIMARY KEY (Catalog_id, Copy_no),
    -- Rule:  a copy’s status is one of Available, Checked Out, Lost, Damaged;
    CONSTRAINT ck_copy_status CHECK
        (Status IN ('Available','Checked Out','Lost','Damaged')),
    CONSTRAINT fk_copy_material FOREIGN KEY (Catalog_id)
        -- ON DELETE CASCADE: a weak entity cannot exist without its owner material
        REFERENCES MATERIAL (Catalog_id) ON DELETE CASCADE,
    CONSTRAINT fk_copy_shelf FOREIGN KEY (Shelf_id)
        -- ON DELETE SET NULL: removing a shelf leaves the copy in the system as "unshelved".
        REFERENCES SHELF (Shelf_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Loans

CREATE TABLE LOAN (
    Loan_id       INT UNSIGNED NOT NULL AUTO_INCREMENT,
    Checkout_date DATE         NOT NULL,
    Due_date      DATE         NOT NULL,
    Return_date   DATE         NULL,
    Fine_amount   DECIMAL(8,2) NOT NULL DEFAULT 0,
    Catalog_id    INT UNSIGNED NOT NULL,
    Copy_no       INT UNSIGNED NOT NULL,
    Card_no       INT UNSIGNED NOT NULL,
    Employee_id   INT UNSIGNED NULL,
    -- D3 safety net: at most one OPEN loan (Return_date IS NULL) per copy. MySQL has no partial indexes, but a
    -- UNIQUE index ignores NULLs: open loans get the key 'catalog#copy', returned loans get NULL (never collide).
    Open_copy     VARCHAR(24)  GENERATED ALWAYS AS
                      (IF(Return_date IS NULL, CONCAT(Catalog_id, '#', Copy_no), NULL)) STORED,
    PRIMARY KEY (Loan_id),
    -- Candidate key from Part C: (Catalog_id, Copy_no, Checkout_date) -> rest
    CONSTRAINT uq_loan_event UNIQUE (Catalog_id, Copy_no, Checkout_date),
    CONSTRAINT uq_one_open_loan UNIQUE (Open_copy),
    -- Rule: a loan’s due date is after its checkout date, and a return date (if any) is not before the checkout date.
    CONSTRAINT ck_loan_due    CHECK (Due_date > Checkout_date),
    CONSTRAINT ck_loan_return CHECK (Return_date IS NULL OR Return_date >= Checkout_date),
    CONSTRAINT ck_loan_fine   CHECK (Fine_amount >= 0),
    CONSTRAINT fk_loan_copy FOREIGN KEY (Catalog_id, Copy_no)
        -- ON DELETE RESTRICT: loan history should be visible after a copy was deleted.
        REFERENCES COPY (Catalog_id, Copy_no) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_patron FOREIGN KEY (Card_no)
        -- ON DELETE RESTRICT: a patron with loan/fine history cannot be deleted.
        REFERENCES PATRON (Card_no) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_staff FOREIGN KEY (Employee_id)
        -- ON DELETE SET NULL: keep the loan record when the processing employee leaves.
        REFERENCES STAFF (Employee_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- M:N relationships

CREATE TABLE MATERIAL_CREATOR (
    Catalog_id INT UNSIGNED NOT NULL,
    Creator_id INT UNSIGNED NOT NULL,
    Role       VARCHAR(40)  NOT NULL,
    PRIMARY KEY (Catalog_id, Creator_id),
    CONSTRAINT fk_mc_material FOREIGN KEY (Catalog_id)
        -- ON DELETE CASCADE: the link is meaningless once the material is gone.
        REFERENCES MATERIAL (Catalog_id) ON DELETE CASCADE,
    CONSTRAINT fk_mc_creator FOREIGN KEY (Creator_id)
        -- ON DELETE CASCADE: the link is meaningless once the creator is gone.
        REFERENCES CREATOR (Creator_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE DIGITAL_ACCESS (
    Card_no     INT UNSIGNED NOT NULL,
    Catalog_id  INT UNSIGNED NOT NULL,
    Start_date  DATE         NOT NULL,
    End_date    DATE         NULL,
    Access_type VARCHAR(30)  NOT NULL, -- added NOT NULL

    PRIMARY KEY (Card_no, Catalog_id, Start_date),
-- ADDED: Restricts Access_type to the three permitted values.
    CONSTRAINT ck_digital_access_type CHECK
        (Access_type IN ('Borrow', 'Download', 'Stream')),
-- ADDED: Ensures the end date is not earlier than the start date.
    CONSTRAINT ck_digital_access_dates CHECK
        (End_date IS NULL OR End_date >= Start_date),

    CONSTRAINT fk_digital_access_patron FOREIGN KEY (Card_no)
        REFERENCES PATRON (Card_no) ON DELETE CASCADE,

    CONSTRAINT fk_digital_access_material FOREIGN KEY (Catalog_id)
        REFERENCES MATERIAL (Catalog_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE RESERVATION (
    Card_no     INT UNSIGNED NOT NULL,
    Catalog_id  INT UNSIGNED NOT NULL,
    Date_placed DATE         NOT NULL,
    Status      VARCHAR(12)  NOT NULL DEFAULT 'Pending',
    PRIMARY KEY (Card_no, Catalog_id, Date_placed),
     -- ADDED: Restricts reservation status to the five permitted values.
    CONSTRAINT ck_reservation_status CHECK
        (Status IN ('Pending', 'Ready', 'Fulfilled', 'Cancelled', 'Expired')),
    
    CONSTRAINT fk_res_patron FOREIGN KEY (Card_no)
        -- ON DELETE CASCADE: a reservation is comes from the patron so it should go if its account disappears. 
        REFERENCES PATRON (Card_no) ON DELETE CASCADE,
    CONSTRAINT fk_res_material FOREIGN KEY (Catalog_id)
        -- ON DELETE CASCADE: a reservation for a removed title can no longer be filled.
        REFERENCES MATERIAL (Catalog_id) ON DELETE CASCADE
) ENGINE=InnoDB;

ALTER TABLE PATRON ADD COLUMN Password_hash VARCHAR(100) NULL;
ALTER TABLE STAFF  ADD COLUMN Password_hash VARCHAR(100) NULL;

DELIMITER $$

CREATE TRIGGER trg_copy_bi BEFORE INSERT ON COPY
FOR EACH ROW
BEGIN
    IF NOT EXISTS (SELECT 1 FROM BOOK WHERE Catalog_id = NEW.Catalog_id)
       AND NOT EXISTS (SELECT 1 FROM CD   WHERE Catalog_id = NEW.Catalog_id)
       AND NOT EXISTS (SELECT 1 FROM DVD  WHERE Catalog_id = NEW.Catalog_id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'COPY allowed only for physical materials (Book, CD, DVD)';
    END IF;
END$$


CREATE TRIGGER trg_copy_bu BEFORE UPDATE ON COPY
FOR EACH ROW
BEGIN
    IF NEW.Catalog_id <> OLD.Catalog_id
       AND NOT EXISTS (SELECT 1 FROM BOOK WHERE Catalog_id = NEW.Catalog_id)
       AND NOT EXISTS (SELECT 1 FROM CD   WHERE Catalog_id = NEW.Catalog_id)
       AND NOT EXISTS (SELECT 1 FROM DVD  WHERE Catalog_id = NEW.Catalog_id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'COPY allowed only for physical materials (Book, CD, DVD)';
    END IF;
END$$

CREATE TRIGGER trg_da_bi BEFORE INSERT ON DIGITAL_ACCESS
FOR EACH ROW
BEGIN
    IF NOT EXISTS (SELECT 1 FROM EBOOK WHERE Catalog_id = NEW.Catalog_id)
       AND NOT EXISTS (SELECT 1 FROM STREAMING_TITLE WHERE Catalog_id = NEW.Catalog_id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'DIGITAL_ACCESS allowed only for digital materials (EBook, Streaming)';
    END IF;
END$$

CREATE TRIGGER trg_da_bu BEFORE UPDATE ON DIGITAL_ACCESS
FOR EACH ROW
BEGIN
    IF NEW.Catalog_id <> OLD.Catalog_id
       AND NOT EXISTS (SELECT 1 FROM EBOOK WHERE Catalog_id = NEW.Catalog_id)
       AND NOT EXISTS (SELECT 1 FROM STREAMING_TITLE WHERE Catalog_id = NEW.Catalog_id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'DIGITAL_ACCESS allowed only for digital materials (EBook, Streaming)';
    END IF;
END$$

DELIMITER ;
