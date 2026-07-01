import { useAuth, ROLE_LABELS } from '../context/AuthContext';
import Login from '../pages/Login';

export default function ProtectedRoute({ role, children }) {
  const { user, loading, hasRole } = useAuth();

  if (loading) {
    return <div className="loading-screen">Checking session…</div>;
  }

  if (!user || !hasRole(role)) {
    return <Login role={role} title={ROLE_LABELS[role]} />;
  }

  return children;
}
