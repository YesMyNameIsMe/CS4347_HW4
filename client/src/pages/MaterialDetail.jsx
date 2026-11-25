import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { getMaterialDetail } from '../api';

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