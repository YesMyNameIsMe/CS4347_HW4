import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import PatronHome from './pages/PatronHome.jsx';
import StaffHome from './pages/StaffHome.jsx';
import StaffReports from './pages/StaffReports.jsx';
import CatalogSearch from './pages/CatalogSearch.jsx';
import MaterialDetail from './pages/MaterialDetail.jsx';

const home = (user) => (user.role === 'staff' ? '/staff' : '/patron');

// Redirects to /login unless the user is logged in with the required role.
function Protected({ role, children }) {
  const { user, loading } = useAuth();
  if (loading) return <p>Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) return <Navigate to={home(user)} replace />;
  return children;
}

// Logged-in users skip the login / register pages.
function GuestOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p>Loading…</p>;
  return user ? <Navigate to={home(user)} replace /> : children;
}

function Nav() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <nav>
      <strong>Library</strong>
      <Link to="/catalog">Catalog</Link>
      {user?.role === 'patron' && <Link to="/patron">My account</Link>}
      {user?.role === 'staff' && <><Link to="/staff">Dashboard</Link><Link to="/staff/reports">Reports</Link></>}
      {user ? (
        <>
          <span>{user.name} ({user.role})</span>
          <button onClick={async () => { await logout(); navigate('/login'); }}>Log out</button>
        </>
      ) : (
        <>
          <Link to="/login">Log in</Link>
          <Link to="/register">Register</Link>
        </>
      )}
    </nav>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  return (
    <>
      <Nav />
      <main>
        <Routes>
          <Route path="/" element={loading ? <p>Loading…</p> : <Navigate to={user ? home(user) : '/login'} replace />} />
          <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
          <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
          <Route path="/patron" element={<Protected role="patron"><PatronHome /></Protected>} />
          <Route path="/staff" element={<Protected role="staff"><StaffHome /></Protected>} />
          <Route path="/staff/reports" element={<Protected role="staff"><StaffReports /></Protected>} />
          <Route path="/catalog" element={<CatalogSearch/>}/>
          <Route path="/catalog/:id" element={<MaterialDetail/>}/>
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>
    </>
  );
}
