import { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Home from './pages/Home';
import Waiter from './pages/Waiter';
import KDS from './pages/KDS';
import Cashier from './pages/Cashier';
import Manager from './pages/Manager';
import { bootstrap } from './lib/api';

function OutletPicker({ children, defaultOutletIndex = 0 }) {
  const { user } = useAuth();
  const [outlets, setOutlets] = useState([]);
  const [selected, setSelected] = useState(null);
  const location = useLocation();

  const canSwitchOutlet = user?.role === 'manager' || user?.role === 'admin';

  useEffect(() => {
    bootstrap().then((data) => {
      setOutlets(data.outlets);
      const preferred = user?.outletId || data.outlets[defaultOutletIndex]?.id || data.outlets[0]?.id;
      setSelected(preferred);
    });
  }, [defaultOutletIndex, user?.outletId]);

  if (!selected) return <div className="loading-screen">Loading outlet…</div>;

  const outlet = outlets.find((o) => o.id === selected);

  return (
    <>
      {canSwitchOutlet && !location.pathname.includes('/manager') && (
        <div style={{ background: 'var(--surface)', borderBottom: '1px solid var(--border)', padding: '0.5rem 1rem' }}>
          <div className="outlet-select">
            <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', alignSelf: 'center' }}>Outlet:</label>
            <select value={selected} onChange={(e) => setSelected(e.target.value)}>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>
        </div>
      )}
      {children({ outletId: selected, outletName: outlet?.name })}
    </>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/waiter" element={
        <ProtectedRoute role="waiter">
          <OutletPicker defaultOutletIndex={0}>
            {({ outletId, outletName }) => <Waiter outletId={outletId} outletName={outletName} />}
          </OutletPicker>
        </ProtectedRoute>
      } />
      <Route path="/kds" element={
        <ProtectedRoute role="kds">
          <OutletPicker defaultOutletIndex={0}>
            {({ outletId, outletName }) => <KDS outletId={outletId} outletName={outletName} />}
          </OutletPicker>
        </ProtectedRoute>
      } />
      <Route path="/cashier" element={
        <ProtectedRoute role="cashier">
          <OutletPicker defaultOutletIndex={0}>
            {({ outletId, outletName }) => <Cashier outletId={outletId} outletName={outletName} />}
          </OutletPicker>
        </ProtectedRoute>
      } />
      <Route path="/manager" element={
        <ProtectedRoute role="manager">
          <Manager />
        </ProtectedRoute>
      } />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
