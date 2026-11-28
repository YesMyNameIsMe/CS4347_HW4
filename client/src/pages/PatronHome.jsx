import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';

const money = (n) => `$${Number(n).toFixed(2)}`;

export default function PatronHome() {
  const [profile, setProfile] = useState(null);
  const [loans, setLoans] = useState(null);      // { current: [...], fines: {...} }
  const [holds, setHolds] = useState([]);
  const [digital, setDigital] = useState([]);
  const [history, setHistory] = useState(null);  // { data, total, page, totalPages }
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState(null);          // { text, type: 'ok' | 'bad' }
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [p, l, h, d] = await Promise.all([
        api('/patron/profile'), api('/patron/loans'), api('/patron/holds'), api('/patron/digital'),
      ]);
      setProfile(p); setLoans(l); setHolds(h); setDigital(d);
    } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);
  useEffect(() => {
    api(`/patron/loans/history?page=${page}`).then(setHistory).catch((e) => setError(e.message));
  }, [page]);

  const run = async (fn, okText) => {
    setMsg(null);
    try { await fn(); setMsg({ text: okText, type: 'ok' }); await loadAll(); }
    catch (e) { setMsg({ text: e.message, type: 'bad' }); }
  };
  const cancelHold = (h) =>
    run(() => api(`/patron/holds/${h.catalogId}/${h.datePlaced}`, { method: 'DELETE' }), 'Hold cancelled.');
  const endAccess = (a) =>
    run(() => api('/patron/digital/end', { method: 'POST', body: { catalogId: a.catalogId, startDate: a.startDate } }),
      a.accessType === 'Stream' ? 'Stream ended.' : 'E-book returned.');

  if (error) return <p className="error">{error}</p>;
  if (!profile || !loans) return <p>Loading…</p>;

  const activeHolds = holds.filter((h) => h.status === 'Pending' || h.status === 'Ready');
  const pastHolds = holds.filter((h) => !(h.status === 'Pending' || h.status === 'Ready'));
  const activeDigital = digital.filter((a) => a.active);
  const pastDigital = digital.filter((a) => !a.active);
  const { fines } = loans;

  return (
    <section>
      <h1>Welcome, {profile.fname}</h1>
      <p>Library card #{profile.cardNo}. Member since {profile.joinDate}. {profile.membershipType} membership:
        up to {profile.maxLoans} loans, {profile.loanPeriodDays}-day loan period, {money(profile.dailyFineRate)}/day late fine.
        {' '}<Link to="/catalog">Search the catalog</Link></p>
      {msg && <p className={`msg ${msg.type}`} role="status">{msg.text}</p>}

      {/* ---------------- fines ---------------- */}
      <div className="panel">
        <h2>Fines owed: <span className={fines.total > 0 ? 'late' : ''}>{money(fines.total)}</span></h2>
        <p className="muted">
          {money(fines.currentLoans)} accruing on loans that are past due now, plus {money(fines.returnedLoans)} charged
          on items you returned late. (Fines on overdue items keep growing until the item is returned.)
        </p>
      </div>

      {/* ---------------- current loans ---------------- */}
      <section className="block">
        <h2>Current loans ({loans.current.length} of {profile.maxLoans})</h2>
        {loans.current.length === 0 ? <p>You have nothing checked out.</p> : (
          <table className="grid">
            <thead><tr><th>Title</th><th>Copy</th><th>Checked out</th><th>Due</th><th>Status</th><th className="num">Fine so far</th></tr></thead>
            <tbody>
              {loans.current.map((l) => (
                <tr key={l.loanId}>
                  <td><Link to={`/catalog/${l.catalogId}`}>{l.title}</Link> <span className="muted">({l.type})</span></td>
                  <td>{l.copyNo}</td>
                  <td>{l.checkoutDate}</td>
                  <td>{l.dueDate}</td>
                  <td>{l.daysOverdue > 0 ? <span className="late">Overdue {l.daysOverdue} day{l.daysOverdue === 1 ? '' : 's'}</span> : 'On time'}</td>
                  <td className="num">{money(l.fine)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ---------------- holds ---------------- */}
      <section className="block">
        <h2>My holds ({activeHolds.length})</h2>
        {activeHolds.length === 0 ? <p>No active holds. Place one from a title's page in the catalog.</p> : (
          <table className="grid">
            <thead><tr><th>Title</th><th>Placed</th><th>Status</th><th className="num">Queue position</th><th></th></tr></thead>
            <tbody>
              {activeHolds.map((h) => (
                <tr key={`${h.catalogId}-${h.datePlaced}`}>
                  <td><Link to={`/catalog/${h.catalogId}`}>{h.title}</Link> <span className="muted">({h.type})</span></td>
                  <td>{h.datePlaced}</td>
                  <td>{h.status}</td>
                  <td className="num">{h.queuePosition}</td>
                  <td><button onClick={() => cancelHold(h)}>Cancel hold</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pastHolds.length > 0 && (
          <details>
            <summary>Past holds ({pastHolds.length})</summary>
            <table className="grid">
              <thead><tr><th>Title</th><th>Placed</th><th>Outcome</th></tr></thead>
              <tbody>{pastHolds.map((h) => (
                <tr key={`${h.catalogId}-${h.datePlaced}`}><td>{h.title}</td><td>{h.datePlaced}</td><td>{h.status}</td></tr>
              ))}</tbody>
            </table>
          </details>
        )}
      </section>

      {/* ---------------- digital access ---------------- */}
      <section className="block">
        <h2>My e-books and streams ({activeDigital.length} active)</h2>
        {activeDigital.length === 0 ? <p>Nothing borrowed or streaming right now.</p> : (
          <table className="grid">
            <thead><tr><th>Title</th><th>Kind</th><th>Started</th><th>Access ends</th><th></th></tr></thead>
            <tbody>
              {activeDigital.map((a) => (
                <tr key={`${a.catalogId}-${a.startDate}`}>
                  <td><Link to={`/catalog/${a.catalogId}`}>{a.title}</Link></td>
                  <td>{a.accessType === 'Stream' ? 'Stream' : 'E-book'}</td>
                  <td>{a.startDate}</td>
                  <td>{a.endDate || 'No end date'}</td>
                  <td><button onClick={() => endAccess(a)}>{a.accessType === 'Stream' ? 'Stop stream' : 'Return e-book'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pastDigital.length > 0 && (
          <details>
            <summary>Past digital access ({pastDigital.length})</summary>
            <table className="grid">
              <thead><tr><th>Title</th><th>Kind</th><th>Started</th><th>Ended</th></tr></thead>
              <tbody>{pastDigital.map((a) => (
                <tr key={`${a.catalogId}-${a.startDate}`}><td>{a.title}</td><td>{a.accessType}</td><td>{a.startDate}</td><td>{a.endDate}</td></tr>
              ))}</tbody>
            </table>
          </details>
        )}
      </section>

      {/* ---------------- loan history ---------------- */}
      <section className="block">
        <h2>Loan history{history ? ` (${history.total})` : ''}</h2>
        {!history ? <p>Loading…</p> : history.total === 0 ? <p>No returned loans yet.</p> : (
          <>
            <table className="grid">
              <thead><tr><th>Title</th><th>Copy</th><th>Checked out</th><th>Due</th><th>Returned</th><th className="num">Fine</th></tr></thead>
              <tbody>
                {history.data.map((l) => (
                  <tr key={l.loanId}>
                    <td><Link to={`/catalog/${l.catalogId}`}>{l.title}</Link></td>
                    <td>{l.copyNo}</td>
                    <td>{l.checkoutDate}</td>
                    <td>{l.dueDate}</td>
                    <td>{l.returnDate}{l.late && <span className="late"> (late)</span>}</td>
                    <td className="num">{l.fine > 0 ? money(l.fine) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {history.totalPages > 1 && (
              <div className="pager">
                <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
                <span>Page {page} of {history.totalPages}</span>
                <button disabled={page >= history.totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            )}
          </>
        )}
      </section>
    </section>
  );
}
