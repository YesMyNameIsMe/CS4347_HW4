import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext.jsx';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [role, setRole] = useState('patron');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const user = await login(role, email, password);
      navigate(user.role === 'staff' ? '/staff' : '/patron');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <h1>Log in</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <fieldset>
        <legend>I am a</legend>
        <label className="inline"><input type="radio" checked={role === 'patron'} onChange={() => setRole('patron')} /> Patron</label>
        <label className="inline"><input type="radio" checked={role === 'staff'} onChange={() => setRole('staff')} /> Staff member</label>
      </fieldset>
      <label>E-mail
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
      </label>
      <label>Password
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
      </label>
      <button type="submit" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
      <p>New patron? <Link to="/register">Create an account</Link></p>
    </form>
  );
}
