import bcrypt from 'bcrypt';
import { 
  getUnseededPatrons, 
  getUnseededStaff, 
  seedPatronPassword, 
  seedStaffPassword 
} from '../src/queries.js';

async function seedAccounts() {
  try {
    // 1. Seed Patrons
    const patrons = await getUnseededPatrons();
    for (const patron of patrons) {
      const hash = await bcrypt.hash(patron.Email, 10); // Or your preferred default password logic
      await seedPatronPassword(patron.id, hash);
    }
    console.log(`Seeded ${patrons.length} patron accounts.`);

    // 2. Seed Staff
    const staff = await getUnseededStaff();
    for (const employee of staff) {
      const hash = await bcrypt.hash(employee.Email, 10);
      await seedStaffPassword(employee.id, hash);
    }
    console.log(`Seeded ${staff.length} staff accounts.`);

    process.exit(0);
  } catch (error) {
    console.error("Seeding error:", error);
    process.exit(1);
  }
}

seedAccounts();