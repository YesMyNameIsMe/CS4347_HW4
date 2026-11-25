import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';

const EMPTY = {
  fname: '', lname: '', email: '', password: '', confirm: '',
  street: '', zip: '', city: '', state: '', membershipType: '',
};

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [phones, setPhones] = useState(['']);
  const [types, setTypes] = useState([]);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/membership-types').then(setTypes).catch(() => setFormError('Could not load membership types.'));
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setPhone = (i, v) => setPhones((p) => p.map((x, j) => (j === i ? v : x)));

  // If the ZIP is already known, fill in city and state.
  const lookupZip = async () => {
    if (form.zip.trim().length < 3) return;
    try {
      const z = await api('/zip/' + encodeURIComponent(form.zip.trim()));
      setForm((f) => ({ ...f, city: z.city, state: z.state }));
    } catch { /* unknown ZIP: the user types city/state */ }
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError('');
    const local = {};
    if (form.password !== form.confirm) local.confirm = 'Passwords do not match';
    if (Object.keys(local).length) { setErrors(local); return; }
    setErrors({});
    setBusy(true);
    try {
      const { confirm, ...payload } = form;
      await register({ ...payload, phones });
      navigate('/patron');
    } catch (err) {
      setErrors(err.fields || {});
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const field = (k, label, props = {}) => (
    <label>{label}
      <input value={form[k]} onChange={set(k)} {...props} />
      {errors[k] && <span className="error">{errors[k]}</span>}
    </label>
  );

  return (
    <form onSubmit={submit}>
      <h1>Patron registration</h1>
      {formError && <p className="error" role="alert">{formError}</p>}

      <div className="row">
        {field('fname', 'First name', { required: true, maxLength: 50 })}
        {field('lname', 'Last name', { required: true, maxLength: 50 })}
      </div>
      {field('email', 'E-mail', { type: 'email', required: true, maxLength: 100, autoComplete: 'username' })}
      <div className="row">
        {field('password', 'Password (8+ characters)', { type: 'password', required: true, minLength: 8, autoComplete: 'new-password' })}
        {field('confirm', 'Confirm password', { type: 'password', required: true, autoComplete: 'new-password' })}
      </div>

      <fieldset>
        <legend>Phone number(s)</legend>
        {phones.map((p, i) => (
          <div className="row" key={i}>
            <input value={p} onChange={(e) => setPhone(i, e.target.value)} placeholder="214-555-0100" maxLength={20} required={i === 0} />
            {phones.length > 1 && <button type="button" onClick={() => setPhones((x) => x.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        {phones.length < 5 && <button type="button" onClick={() => setPhones((x) => [...x, ''])}>Add another phone</button>}
        {errors.phones && <span className="error">{errors.phones}</span>}
      </fieldset>

      <fieldset>
        <legend>Address</legend>
        {field('street', 'Street', { required: true, maxLength: 100 })}
        <div className="row">
          <label>ZIP
            <input value={form.zip} onChange={set('zip')} onBlur={lookupZip} required maxLength={10} />
            {errors.zip && <span className="error">{errors.zip}</span>}
          </label>
          {field('city', 'City', { required: true, maxLength: 60 })}
          {field('state', 'State (2 letters)', { required: true, maxLength: 2 })}
        </div>
      </fieldset>

      <label>Membership type
        <select value={form.membershipType} onChange={set('membershipType')} required>
          <option value="">Select…</option>
          {types.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name}: up to {t.maxLoans} loans, {t.loanPeriodDays}-day loans, ${t.dailyFineRate}/day fine
            </option>
          ))}
        </select>
        {errors.membershipType && <span className="error">{errors.membershipType}</span>}
      </label>

      <button type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Register'}</button>
      <p>Already registered? <Link to="/login">Log in</Link></p>
    </form>
  );
}
