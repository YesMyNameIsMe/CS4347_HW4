import express from 'express';
import bcrypt from 'bcryptjs';
import { getPatronByEmail, getStaffByEmail, createPatron } from '../queries.js';
import { validateRegistration } from '../validate.js';

const router = express.Router();
const COST = Number(process.env.BCRYPT_COST || 10);
// Compared against when the e-mail is unknown, so response time does not reveal which e-mails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', COST);

// 1. Session Check (Used by AuthContext on page refresh)
router.get('/me', (req, res) => {
  if (req.session?.user) {
    res.json({ user: req.session.user });
  } else {
    res.json({ user: null });
  }
});

// 2. Login
router.post('/login', async (req, res) => {
  try {
    // The frontend radio buttons send role ('patron' or 'staff'), along with email and password
    const { role, email, password } = req.body || {};
    if (!['patron', 'staff'].includes(role) || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Role, e-mail and password are required.' });
    }

    const user = role === 'staff' ? await getStaffByEmail(email.trim()) : await getPatronByEmail(email.trim());

    // Always run exactly one bcrypt comparison, whether or not the account exists
    const match = await bcrypt.compare(password, user?.Password_hash || DUMMY_HASH);
    if (!user || !user.Password_hash || !match) {
      return res.status(401).json({ error: 'Invalid credentials' });   // same message for every failure
    }

    const sessionUser = { id: user.id, name: user.name, role: user.role };

    // Save to cookie-session
    req.session.user = sessionUser;

    // Return wrapped in 'user' object so frontend data.user.role doesn't crash
    res.json({ user: sessionUser });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: 'Server error during login' });
  }
});

// 3. Logout
router.post('/logout', (req, res) => {
  req.session = null; // Clears the cookie
  res.json({ message: 'Logged out' });
});

// 4. Register
router.post('/register', async (req, res) => {
  const { errors, value } = validateRegistration(req.body);
  if (Object.keys(errors).length) {
    return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: errors });
  }
  try {
    const passwordHash = await bcrypt.hash(value.password, COST);
    const { password, ...rest } = value;
    // No "does this e-mail exist?" check: the UNIQUE constraint decides (error 1062).
    const id = await createPatron({ ...rest, passwordHash });

    const user = { id, name: value.fname, role: 'patron' };
    req.session.user = user;               // log the new patron in
    res.status(201).json({ user });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY' && /uq_patron_email/.test(error.sqlMessage)) {
      return res.status(409).json({ error: 'That e-mail is already registered.', fields: { email: 'Already registered' } });
    }
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {   // membership type not in MEMBERSHIP_TYPE
      return res.status(400).json({ error: 'Unknown membership type.', fields: { membershipType: 'Choose a listed type' } });
    }
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Database error during registration' });
  }
});

export default router;
