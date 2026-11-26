import { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api, getMaterialDetail } from '../api';
import { useAuth } from '../AuthContext.jsx';

export default function MaterialDetail() {
  const { id } = useParams();
  const [material, setMaterial] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const fetchDetail = async () => {
      try {
        const data = await getMaterialDetail(id);
        setMaterial(data);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };
    fetchDetail();
  }, [id]);


  // ---- B5: borrow / stream / hold (patrons only) ----
  const { user } = useAuth();
  const isPatron = user?.role === 'patron';
  const [status, setStatus] = useState({ hold: null, access: null });
  const [msg, setMsg] = useState(null);   // { type: 'ok' | 'bad', text }
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!isPatron) return;
    try { setStatus(await api(`/patron/title-status/${id}`)); } catch { /* shown as "no hold / no access" */ }
  }, [id, isPatron]);
  useEffect(() => { loadStatus(); }, [loadStatus]);

  const act = async (fn, okText) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      setMsg({ type: 'ok', text: res?.message || okText });
    } catch (e) {
      setMsg({ type: 'bad', text: e.message });
    }
    try { setMaterial(await getMaterialDetail(id)); } catch { /* keep the old view */ }
    await loadStatus();
    setBusy(false);
  };
  const catalogId = Number(id);

  if (loading) return <div className="container" style={{ padding: '20px' }}>Loading details...</div>;
  if (error) return <div className="container" style={{ padding: '20px' }}>Error: {error}</div>;
  if (!material) return <div className="container" style={{ padding: '20px' }}>Material not found.</div>;

  return (
    <div className="container" style={{ padding: '20px' }}>
      <Link to="/catalog" style={{ display: 'inline-block', marginBottom: '20px' }}>← Back to Search</Link>
      
      <h2>{material.Title}</h2>
      <div style={{ marginBottom: '20px', padding: '15px', backgroundColor: '#f5f5f5', borderRadius: '5px' }}>
        <p><strong>Type:</strong> {material.Material_type}</p>
        <p><strong>Year:</strong> {material.Pub_year}</p>
        <p><strong>Genre:</strong> {material.Genre} | <strong>Language:</strong> {material.Language}</p>
        {material.Publisher_Name && <p><strong>Publisher:</strong> {material.Publisher_Name}</p>}
      </div>

      {!user && (
        <p><Link to="/login">Log in</Link> as a patron to borrow this title or place a hold.</p>
      )}
      {isPatron && (() => {
        const digital = material.Material_type === 'EBook' || material.Material_type === 'Streaming';
        const stream = material.Material_type === 'Streaming';
        const none = material.DigitalStats && material.DigitalStats.Available === 0;
        return (
          <div className="panel">
            <h3>Borrow or hold</h3>
            {msg && <p className={`msg ${msg.type}`} role="status">{msg.text}</p>}

            {digital && (status.access ? (
              <p>
                You have {stream ? 'a stream' : 'this e-book'} until <strong>{status.access.endDate || 'further notice'}</strong>.{' '}
                <button disabled={busy} onClick={() => act(
                  () => api('/patron/digital/end', { method: 'POST', body: { catalogId, startDate: status.access.startDate } }),
                  stream ? 'Stream ended.' : 'E-book returned.')}>
                  {stream ? 'Stop stream' : 'Return e-book'}
                </button>
              </p>
            ) : (
              <p>
                <button disabled={busy || none} onClick={() => act(
                  () => api('/patron/digital/borrow', { method: 'POST', body: { catalogId } }), 'Done.')}>
                  {stream ? 'Start stream' : 'Borrow e-book'}
                </button>
                {none && <span className="muted"> All {stream ? 'concurrent streams' : 'licenses'} are in use right now. Place a hold to get in line.</span>}
              </p>
            ))}

            {status.hold ? (
              <p>
                You have a <strong>{status.hold.status.toLowerCase()}</strong> hold on this title (placed {status.hold.datePlaced}).{' '}
                <button disabled={busy} onClick={() => act(
                  () => api(`/patron/holds/${catalogId}/${status.hold.datePlaced}`, { method: 'DELETE' }), 'Hold cancelled.')}>
                  Cancel hold
                </button>
              </p>
            ) : (
              <p>
                <button disabled={busy} onClick={() => act(
                  () => api('/patron/holds', { method: 'POST', body: { catalogId } }), 'Hold placed.')}>
                  Place hold
                </button>
                <span className="muted"> Join the queue for this title.</span>
              </p>
            )}
          </div>
        );
      })()}

      <h3>Creators</h3>
      <ul>
        {material.Creators && material.Creators.map((c, i) => (
          <li key={i}><strong>{c.Name}</strong> - <em>{c.Role}</em></li>
        ))}
        {(!material.Creators || material.Creators.length === 0) && <li>No creator information.</li>}
      </ul>

      {material.Copies && (
        <>
          <h3 style={{ marginTop: '30px' }}>Physical Copies</h3>
          <table border="1" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ backgroundColor: '#eaeaea' }}>
                <th style={{ padding: '8px' }}>Copy No</th>
                <th style={{ padding: '8px' }}>Status</th>
                <th style={{ padding: '8px' }}>Condition</th>
                <th style={{ padding: '8px' }}>Shelf Location</th>
              </tr>
            </thead>
            <tbody>
              {material.Copies.map(c => (
                <tr key={c.Copy_no}>
                  <td style={{ padding: '8px' }}>{c.Copy_no}</td>
                  <td style={{ padding: '8px', fontWeight: 'bold', color: c.Status === 'Available' ? 'green' : 'red' }}>
                    {c.Status}
                  </td>
                  <td style={{ padding: '8px' }}>{c.Phys_condition}</td>
                  <td style={{ padding: '8px' }}>{c.Location_desc || 'Unshelved'}</td>
                </tr>
              ))}
              {material.Copies.length === 0 && (
                <tr><td colSpan="4" style={{ padding: '8px' }}>No physical copies found.</td></tr>
              )}
            </tbody>
          </table>
        </>
      )}

      {material.DigitalStats && (
        <>
          <h3 style={{ marginTop: '30px' }}>Digital Availability</h3>
          <div style={{ padding: '15px', border: '1px solid #ccc', borderRadius: '5px' }}>
            <p>
              <strong>Total {material.Material_type === 'EBook' ? 'Licenses' : 'Concurrent Streams'}:</strong> {material.DigitalStats.Total}
            </p>
            <p style={{ color: material.DigitalStats.Available > 0 ? 'green' : 'red', fontSize: '1.2em' }}>
              <strong>Currently Available:</strong> {material.DigitalStats.Available}
            </p>
          </div>
        </>
      )}
    </div>
  );
}