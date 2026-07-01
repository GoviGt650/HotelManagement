import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { fetchMe, login as apiLogin, logoutApi, getToken } from '../lib/api';

const AuthContext = createContext(null);

const ROLE_LABELS = {
  waiter: 'Waiter App',
  kds: 'Kitchen Display',
  cashier: 'Cashier Terminal',
  manager: 'Manager Dashboard',
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadUser = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const { user: me } = await fetchMe();
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUser();
    const onLogout = () => setUser(null);
    window.addEventListener('auth:logout', onLogout);
    return () => window.removeEventListener('auth:logout', onLogout);
  }, [loadUser]);

  async function login(username, password, role) {
    const data = await apiLogin(username, password, role);
    setUser(data.user);
    return data.user;
  }

  async function logout() {
    await logoutApi();
    setUser(null);
  }

  function hasRole(role) {
    if (!user) return false;
    if (user.role === 'admin') return true;
    return user.role === role;
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, hasRole, reload: loadUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export { ROLE_LABELS };
