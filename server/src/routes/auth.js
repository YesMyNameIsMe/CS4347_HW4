import express from 'express';
import bcrypt from 'bcrypt';
import { getPatronByEmail, getStaffByEmail, createPatron } from '../queries.js';

const router = express.Router();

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
    const { role, email, password } = req.body;
    
    let user;
    if (role === 'staff') {
      user = await getStaffByEmail(email);
    } else {
      user = await getPatronByEmail(email);
    }
    
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const match = await bcrypt.compare(password, user.Password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });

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
  try {
    const { fname, lname, email, password, street, zip, membershipType } = req.body;
    
    const existing = await getPatronByEmail(email);
    if (existing) return res.status(400).json({ error: 'Email already registered' });

    const passwordHash = await bcrypt.hash(password, 10);
    
    const newId = await createPatron({
      fname, lname, email, passwordHash, street, zip, membershipType
    });

    res.status(201).json({ message: 'Registration successful', id: newId });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'Email already exists' });
    }
    console.error("Registration error:", error);
    res.status(500).json({ error: 'Database error during registration' });
  }
});

export default router;