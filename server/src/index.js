import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import publicRoutes from './routes/public.js';
import authRoutes from './routes/auth.js';
import patronRoutes from './routes/patron.js';
import staffRoutes from './routes/staff.js';
import cookieSession from 'cookie-session';

const app = express();

// Session secret comes from the environment, never from source control.
let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  if (process.env.NODE_ENV === 'production') throw new Error('SESSION_SECRET must be set in production.');
  sessionSecret = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET not set: using a random one (logins reset on restart).');
}

app.use(cookieSession({
  name: 'session',
  keys: [sessionSecret],                          
  maxAge: 24 * 60 * 60 * 1000,                    
  httpOnly: true,                                 
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
}));

app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));

app.use('/api', publicRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/patron', patronRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Optional: serve the built React app (npm run build in client/) from the same server.
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});


const port = Number(process.env.PORT || 4000);
app.listen(port, () => console.log(`API listening on http://localhost:${port}`));