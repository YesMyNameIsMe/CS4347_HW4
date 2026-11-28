import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';

const money = (n) => `$${Number(n).toFixed(2)}`;

/* ------------------------------------------------ (i) overdue loans with contact info */
function OverdueReport() {
  const [page, setPage] = useState(1);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    api(`/staff/reports/overdue?page=${page}`).then(setD).catch((e) => setError(e.message));
  }, [page]);

  return (
    <section className="block">
      <h2>(i) Overdue loans</h2>
      {error && <p className="error">{error}</p>}
      {!d ? <p>Loading…</p> : (
        <>
          <p>{d.total.toLocaleString()} loans are past due and not returned. Fines accrued so far: {money(d.accruedFines)}.
            Most overdue first.</p>
          <table className="grid">
            <thead>
              <tr><th>Patron</th><th>Contact</th><th>Title (copy)</th><th>Due</th><th className="num">Days overdue</th><th className="num">Fine</th></tr>
            </thead>
            <tbody>
              {d.data.map((r) => (
                <tr key={r.loanId}>
                  <td>{r.fname} {r.lname}<br /><span className="muted">Card #{r.cardNo}</span></td>
                  <td>
                    <a href={`mailto:${r.email}`}>{r.email}</a><br />
                    {r.phones || <em>no phone on file</em>}<br />
                    <span className="muted">{r.street}, {r.city}, {r.state} {r.zip}</span>
                  </td>
                  <td><Link to={`/catalog/${r.catalogId}`}>{r.title}</Link> <span className="muted">(copy {r.copyNo})</span></td>
                  <td>{r.dueDate}</td>
                  <td className="num late">{r.daysOverdue}</td>
                  <td className="num">{money(r.accruedFine)}</td>
                </tr>
              ))}
              {d.data.length === 0 && <tr><td colSpan="6">No overdue loans.</td></tr>}
            </tbody>
          </table>
          <div className="pager">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <span>Page {d.page} of {d.totalPages}</span>
            <button disabled={page >= d.totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------ (ii) top 10 titles in a month */
function TopTitlesReport() {
  const [range, setRange] = useState(null);   // { first, last } months that have loans
  const [month, setMonth] = useState('');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/staff/reports/loan-months').then((r) => { setRange(r); setMonth(r.last || ''); }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!month) return;
    setError('');
    api(`/staff/reports/top-titles?month=${month}`).then(setD).catch((e) => { setD(null); setError(e.message); });
  }, [month]);

  return (
    <section className="block">
      <h2>(ii) 10 most-borrowed titles in a month</h2>
      <form className="inline-form" onSubmit={(e) => e.preventDefault()}>
        <label>Month
          <input type="month" value={month} min={range?.first} max={range?.last} onChange={(e) => setMonth(e.target.value)} />
        </label>
        {range && <span className="muted">Loans exist from {range.first} to {range.last}.</span>}
      </form>
      {error && <p className="error">{error}</p>}
      {d && (d.data.length === 0 ? <p>No loans were checked out in {d.month}.</p> : (
        <table className="grid">
          <thead><tr><th className="num">#</th><th>Title</th><th>Type</th><th>Genre</th><th className="num">Loans</th></tr></thead>
          <tbody>
            {d.data.map((r, i) => (
              <tr key={r.catalogId}>
                <td className="num">{i + 1}</td>
                <td><Link to={`/catalog/${r.catalogId}`}>{r.title}</Link></td>
                <td>{r.type}</td><td>{r.genre}</td>
                <td className="num">{r.loans}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </section>
  );
}

/* ------------------------------------------------ (iii) loans per membership type for a genre */
function GenreReport() {
  const [genres, setGenres] = useState([]);
  const [genre, setGenre] = useState('');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/staff/genres').then((g) => { setGenres(g); if (g.length) setGenre(g[0].genre); }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!genre) return;
    setError('');
    api(`/staff/reports/genre-loans?genre=${encodeURIComponent(genre)}`).then(setD).catch((e) => { setD(null); setError(e.message); });
  }, [genre]);

  return (
    <section className="block">
      <h2>(iii) Loans per membership type for a genre</h2>
      <form className="inline-form" onSubmit={(e) => e.preventDefault()}>
        <label>Genre
          <select value={genre} onChange={(e) => setGenre(e.target.value)}>
            {genres.map((g) => <option key={g.genre} value={g.genre}>{g.genre} ({g.titles.toLocaleString()} titles)</option>)}
          </select>
        </label>
      </form>
      {error && <p className="error">{error}</p>}
      {d && (
        <table className="grid">
          <thead><tr><th>Membership type</th><th className="num">Loans</th></tr></thead>
          <tbody>
            {d.data.map((r) => <tr key={r.membershipType}><td>{r.membershipType}</td><td className="num">{r.loans.toLocaleString()}</td></tr>)}
            <tr><th>Total</th><th className="num">{d.total.toLocaleString()}</th></tr>
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function StaffReports() {
  return (
    <div>
      <h1>Staff reports</h1>
      <p><Link to="/staff">← Back to staff dashboard</Link></p>
      <OverdueReport />
      <TopTitlesReport />
      <GenreReport />
    </div>
  );
}
