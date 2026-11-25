import { useState, useEffect } from 'react';
import { searchCatalog } from '../api';
import { Link } from 'react-router-dom';

export default function CatalogSearch() {
  const [filters, setFilters] = useState({
    title: '', creator: '', genre: '', language: '',
    yearStart: '', yearEnd: '', type: '', isbn: '',
    available: false, sort: 'title_asc', page: 1
  });

  const [results, setResults] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(false);

  // Auto-search on mount and when sort/page changes
  useEffect(() => {
    handleSearch();
  }, [filters.page, filters.sort]);

  const handleSearch = async (e) => {
    if (e) e.preventDefault();
    setLoading(true);
    try {
      const res = await searchCatalog(filters);
      setResults(res.data);
      setPagination({ total: res.total, totalPages: res.totalPages });
    } catch (err) {
      console.error(err);
      alert('Search failed');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFilters(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
      page: 1 // Reset to page 1 on any filter change
    }));
  };

  return (
    <div className="container" style={{ padding: '20px' }}>
      <h2>Catalog Search</h2>
      
      <form onSubmit={handleSearch} style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '20px' }}>
        <input name="title" placeholder="Title Keyword" value={filters.title} onChange={handleChange} />
        <input name="creator" placeholder="Creator/Author" value={filters.creator} onChange={handleChange} />
        <input name="genre" placeholder="Genre" value={filters.genre} onChange={handleChange} />
        <input name="language" placeholder="Language" value={filters.language} onChange={handleChange} />
        <input name="yearStart" type="number" placeholder="Year Start" value={filters.yearStart} onChange={handleChange} />
        <input name="yearEnd" type="number" placeholder="Year End" value={filters.yearEnd} onChange={handleChange} />
        <input name="isbn" placeholder="Exact ISBN" value={filters.isbn} onChange={handleChange} />
        
        <select name="type" value={filters.type} onChange={handleChange}>
          <option value="">All Types</option>
          <option value="Book">Book</option>
          <option value="CD">CD</option>
          <option value="DVD">DVD</option>
          <option value="EBook">EBook</option>
          <option value="Streaming">Streaming</option>
        </select>

        <label style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
          <input name="available" type="checkbox" checked={filters.available} onChange={handleChange} />
          Available Now
        </label>

        <select name="sort" value={filters.sort} onChange={handleChange}>
          <option value="title_asc">Title (A-Z)</option>
          <option value="title_desc">Title (Z-A)</option>
          <option value="year_desc">Newest First</option>
          <option value="year_asc">Oldest First</option>
        </select>

        <button type="submit">Search</button>
      </form>

      {loading ? <p>Loading...</p> : (
        <>
          <p>Found {pagination.total} results.</p>
          <table border="1" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr>
                <td>Title</td>
                <th>Creators</th>
                <th>Type</th>
                <th>Year</th>
                <th>Language</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {results.map(item => (
                <tr key={item.Catalog_id}>
                  <td>
                    <Link to={`/catalog/${item.Catalog_id}`}>{item.Title}</Link>
                    {item.ISBN && <small><br/>ISBN: {item.ISBN}</small>}
                  </td>
                  <td>{item.Creators || 'Unknown'}</td>
                  <td>{item.Material_type}</td>
                  <td>{item.Pub_year}</td>
                  <td>{item.Language}</td>
                  <td style={{ color: item.Available_Now ? 'green' : 'red' }}>
                    {item.Available_Now ? 'Available' : 'Checked Out'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {pagination.totalPages > 1 && (
            <div style={{ marginTop: '15px', display: 'flex', gap: '10px' }}>
              <button 
                disabled={filters.page <= 1} 
                onClick={() => setFilters(p => ({ ...p, page: p.page - 1 }))}
              >
                Previous
              </button>
              <span>Page {filters.page} of {pagination.totalPages}</span>
              <button 
                disabled={filters.page >= pagination.totalPages} 
                onClick={() => setFilters(p => ({ ...p, page: p.page + 1 }))}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}