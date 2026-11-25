import { createContext, useContext, useEffect, useState } from 'react';
import { api } from './api.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Restore the session (the cookie is HttpOnly, so ask the server who we are).
  useEffect(() => {
    api('/auth/me')
      .then((d) => setUser(d.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const login = async (role, email, password) => {
    const d = await api('/auth/login', { method: 'POST', body: { role, email, password } });
    setUser(d.user);
    return d.user;
  };
  const register = async (payload) => {
    const d = await api('/auth/register', { method: 'POST', body: payload });
    setUser(d.user);
    return d.user;
  };
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' });
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>{children}</AuthContext.Provider>
  );
}
