const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+()\-.\s]{7,20}$/;

// Limits mirror the column sizes in schema.sql.
export function validateRegistration(b = {}) {
  const errors = {};
  const str = (key, max, label = key) => {
    const v = typeof b[key] === 'string' ? b[key].trim() : '';
    if (!v) errors[key] = `${label} is required`;
    else if (v.length > max) errors[key] = `${label} must be at most ${max} characters`;
    return v;
  };

  const fname = str('fname', 50, 'First name');
  const lname = str('lname', 50, 'Last name');
  const email = str('email', 100, 'E-mail');
  if (email && !EMAIL_RE.test(email)) errors.email = 'Enter a valid e-mail address';

  const street = str('street', 100, 'Street');
  const city = str('city', 60, 'City');
  const zip = str('zip', 10, 'ZIP');
  if (zip && !/^[0-9A-Za-z -]{3,10}$/.test(zip)) errors.zip = 'Enter a valid ZIP code';
  const state = str('state', 2, 'State').toUpperCase();
  if (state && !/^[A-Z]{2}$/.test(state)) errors.state = 'Use the 2-letter state code';
  const membershipType = str('membershipType', 30, 'Membership type');

  const password = typeof b.password === 'string' ? b.password : '';
  if (password.length < 8) errors.password = 'Password must be at least 8 characters';
  else if (Buffer.byteLength(password) > 72) errors.password = 'Password is too long (72 bytes max)';

  // phones: one or more, de-duplicated by digits
  const raw = Array.isArray(b.phones) ? b.phones : [];
  const seen = new Set();
  const phones = [];
  for (const p of raw) {
    const v = typeof p === 'string' ? p.trim() : '';
    if (!v) continue;
    if (!PHONE_RE.test(v)) { errors.phones = `"${v}" is not a valid phone number`; break; }
    const key = v.replace(/\D/g, '');
    if (!seen.has(key)) { seen.add(key); phones.push(v); }
  }
  if (!errors.phones && phones.length === 0) errors.phones = 'Provide at least one phone number';
  if (!errors.phones && phones.length > 5) errors.phones = 'At most 5 phone numbers';

  return { errors, value: { fname, lname, email, street, city, zip, state, membershipType, password, phones } };
}
