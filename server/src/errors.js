// Expected, user-caused problems raised by the data-access layer and the routes (no SQL in this file).
export class DomainError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;   // HTTP status for the response
    this.extra = extra;     // extra JSON fields, e.g. { canHold: true }
  }
}

// Every route's catch block calls this: expected errors become JSON; anything else is logged on the
// server and the browser only sees a generic message (SQL text and table names never reach it).
export function sendError(res, err, fallback = 'Something went wrong on the server.') {
  if (err instanceof DomainError) return res.status(err.status).json({ error: err.message, ...err.extra });
  console.error(err);
  return res.status(500).json({ error: fallback });
}

// Input helpers for routes
export function toPositiveInt(value, label = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new DomainError(400, `Invalid ${label}.`);
  return n;
}
export function toIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) throw new DomainError(400, 'Invalid date.');
  return String(value);
}
export function toPage(value) {
  return Math.max(1, parseInt(value, 10) || 1);
}
