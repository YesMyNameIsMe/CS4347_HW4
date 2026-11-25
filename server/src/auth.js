import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

let secret = process.env.JWT_SECRET;
if (!secret) {
  secret = crypto.randomBytes(32).toString('hex');
  console.warn('JWT_SECRET not set: using a random one (logins reset on restart).');
}

export const COOKIE = 'lib_session';
const MAX_AGE_MS = 8 * 60 * 60 * 1000;

export function startSession(res, user) {
  const token = jwt.sign({ id: user.id, role: user.role, name: user.name }, secret, { expiresIn: '8h' });
  res.cookie(COOKIE, token, {
    httpOnly: true,                                   // not readable from JavaScript
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: MAX_AGE_MS,
  });
}

export function endSession(res) {
  res.clearCookie(COOKIE);
}

// Sets req.user from the cookie (or leaves it undefined).
export function attachUser(req, _res, next) {
  const token = req.cookies?.[COOKIE];
  if (token) {
    try {
      const p = jwt.verify(token, secret);
      req.user = { id: p.id, role: p.role, name: p.name };
    } catch { /* expired or tampered: treat as logged out */ }
  }
  next();
}

export function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please log in.' });
    if (req.user.role !== role) return res.status(403).json({ error: 'Not allowed for your role.' });
    next();
  };
}
