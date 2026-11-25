import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function PatronHome() {
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api('/patron/profile').then(setP).catch((e) => setError(e.message)); }, []);

  if (error) return <p className="error">{error}</p>;
  if (!p) return <p>Loading…</p>;
  return (
    <section>
      <h1>Welcome, {p.fname}</h1>
      <p>Library card #{p.cardNo}. Member since {p.joinDate}.</p>
      <table>
        <tbody>
          <tr><th>Name</th><td>{p.fname} {p.lname}</td></tr>
          <tr><th>E-mail</th><td>{p.email}</td></tr>
          <tr><th>Phone(s)</th><td>{p.phones.join(', ')}</td></tr>
          <tr><th>Address</th><td>{p.street}, {p.city}, {p.state} {p.zip}</td></tr>
          <tr><th>Membership</th><td>{p.membershipType}: up to {p.maxLoans} loans, {p.loanPeriodDays}-day loan period, ${p.dailyFineRate}/day late fine</td></tr>
        </tbody>
      </table>
      <p><button><Link to="/catalog">Catalog</Link></button></p>
    </section>
  );
}
