// Creates login accounts after the data has been loaded (all SQL lives in src/queries.js):
//   * a known admin staff account, plus a password for every other STAFF row that has none
//   * a password for the first 20 bulk-loaded patrons so you can log in as a patron
// Each hash gets its own random salt. Safe to re-run: it only fills in rows whose Password_hash is NULL.
// The other ~20,000 generated patrons stay without a login (they exist only as data for the queries).
import bcrypt from 'bcryptjs';
import {
  upsertAdminStaff,
  getUnseededStaff,
  getUnseededPatrons,
  seedStaffPassword,
  seedPatronPassword,
  getPatronEmail,
  closePool
} from '../src/queries.js';

const COST = Number(process.env.BCRYPT_COST || 10);
const STAFF_PASSWORD = 'staffpass1';
const PATRON_PASSWORD = 'patronpass1';
const ADMIN_EMAIL = 'admin@library.example.org';
const SEEDED_PATRONS = 20;

async function seedAccounts() {
  try {
    await upsertAdminStaff(ADMIN_EMAIL, await bcrypt.hash(STAFF_PASSWORD, COST));

    const staff = await getUnseededStaff();
    for (const employee of staff) await seedStaffPassword(employee.id, await bcrypt.hash(STAFF_PASSWORD, COST));
    console.log(`Seeded ${staff.length} staff accounts.`);

    const patrons = await getUnseededPatrons(SEEDED_PATRONS);
    for (const patron of patrons) await seedPatronPassword(patron.id, await bcrypt.hash(PATRON_PASSWORD, COST));
    console.log(`Seeded ${patrons.length} patron accounts.`);

    console.log(`\nStaff login:  ${ADMIN_EMAIL}  /  ${STAFF_PASSWORD}   (any STAFF e-mail works with this password)`);
    console.log(`Patron login: ${await getPatronEmail(1)}  /  ${PATRON_PASSWORD}   (patrons 1-${SEEDED_PATRONS})`);
    await closePool();
  } catch (error) {
    console.error('Seeding error:', error);
    process.exit(1);
  }
}

seedAccounts();
