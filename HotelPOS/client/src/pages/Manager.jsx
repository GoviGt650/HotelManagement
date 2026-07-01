import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api, bootstrap, formatCurrency } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { useAuth } from '../context/AuthContext';
import UserManagement from '../components/UserManagement';
import OutletManagement from '../components/OutletManagement';
import SalesHistory from '../components/SalesHistory';

export default function Manager() {
  const { user, logout } = useAuth();
  const [brand, setBrand] = useState(null);
  const [summary, setSummary] = useState(null);
  const [approvals, setApprovals] = useState([]);
  const [tab, setTab] = useState('overview');

  const load = useCallback(async () => {
    const boot = await bootstrap();
    setBrand(boot.brand);
    const sum = await api(`/brands/${boot.brand.id}/summary`);
    setSummary(sum);
  }, []);

  const { connected, on } = useSocket(null, brand?.id, 'manager');

  useEffect(() => { load(); const iv = setInterval(load, 15000); return () => clearInterval(iv); }, [load]);

  useEffect(() => {
    if (!brand) return;
    const loadAll = async () => {
      const sum = await api(`/brands/${brand.id}/summary`);
      const all = [];
      for (const o of sum.outlets) {
        const pending = await api(`/outlets/${o.id}/approvals`);
        all.push(...pending);
      }
      setApprovals(all);
    };
    loadAll();
  }, [brand]);

  useEffect(() => {
    const u1 = on('approval:requested', (req) => {
      setApprovals((p) => (p.some((a) => a.id === req.id) ? p : [req, ...p]));
    });
    const u2 = on('approval:resolved', (req) => {
      setApprovals((p) => p.filter((a) => a.id !== req.id));
    });
    return () => { u1(); u2(); };
  }, [on]);

  async function resolveApproval(id, approved) {
    await api(`/approvals/${id}/resolve`, { method: 'POST', body: { approved, resolvedBy: user?.name || 'Manager' } });
    setApprovals((p) => p.filter((a) => a.id !== id));
  }

  if (!summary) {
    return <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>Loading chain overview…</div>;
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <h1>Manager · {brand?.name}</h1>
          <div className="meta">{user?.name} · {summary?.outlets.length} outlets</div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <span className={`badge ${connected ? 'online' : 'offline'}`}>{connected ? '● Live' : '● Polling'}</span>
          <button type="button" className="btn secondary" onClick={logout} style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Logout</button>
          <Link to="/" className="btn secondary" style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Home</Link>
        </div>
      </header>

      <div className="manager-page">
        <div className="tab-bar">
          <button type="button" className={`tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>Overview</button>
          <button type="button" className={`tab ${tab === 'sales' ? 'active' : ''}`} onClick={() => setTab('sales')}>Sales</button>
          <button type="button" className={`tab ${tab === 'outlets' ? 'active' : ''}`} onClick={() => setTab('outlets')}>Outlets</button>
          <button type="button" className={`tab ${tab === 'staff' ? 'active' : ''}`} onClick={() => setTab('staff')}>Staff</button>
        </div>

        {tab === 'staff' ? (
          <UserManagement />
        ) : tab === 'outlets' ? (
          <OutletManagement brandId={brand?.id} onCreated={load} />
        ) : tab === 'sales' ? (
          <SalesHistory brandId={brand?.id} />
        ) : (
        <>
        {approvals.length > 0 && (
          <div className="approval-banner">
            <div>
              <strong>{approvals.length} pending approval{approvals.length > 1 ? 's' : ''}</strong>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                {approvals[0].type}: {formatCurrency(approvals[0].amount)} — {approvals[0].reason}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button className="btn success" onClick={() => resolveApproval(approvals[0].id, true)}>Approve</button>
              <button className="btn danger" onClick={() => resolveApproval(approvals[0].id, false)}>Reject</button>
            </div>
          </div>
        )}

        <div className="outlet-cards">
          {summary.outlets.map((outlet) => (
            <div key={outlet.id} className="outlet-card">
              <h3>{outlet.name}</h3>
              <div className="city">{outlet.propertyName} · {outlet.city}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--accent)', marginBottom: '0.5rem' }}>
                StockRoom: {outlet.stockroomPropertyName || outlet.name}
              </div>

              <div className="stats-row">
                <div className="stat">
                  <div className="val">{formatCurrency(outlet.todayRevenue)}</div>
                  <div className="lbl">Today</div>
                </div>
                <div className="stat">
                  <div className="val">{outlet.todayOrders}</div>
                  <div className="lbl">Orders</div>
                </div>
                <div className="stat">
                  <div className="val">{outlet.activeTables}</div>
                  <div className="lbl">Active</div>
                </div>
                <div className="stat">
                  <div className="val" style={{ color: outlet.pendingKitchen > 3 ? 'var(--warning)' : 'inherit' }}>
                    {outlet.pendingKitchen}
                  </div>
                  <div className="lbl">Kitchen</div>
                </div>
              </div>

              {outlet.topItems?.length > 0 && (
                <div className="top-items">
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Moving today</div>
                  <ul>
                    {outlet.topItems.map((item) => (
                      <li key={item.name}><span>{item.name}</span><span>{item.qty}</span></li>
                    ))}
                  </ul>
                </div>
              )}

              {outlet.lastZReport && (
                <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Last close ({outlet.lastZReport.date}): {formatCurrency(outlet.lastZReport.total_sales)} · {outlet.lastZReport.order_count} orders
                  <span style={{ color: 'var(--success)', marginLeft: '0.5rem' }}>✓ Reconciled</span>
                </div>
              )}
            </div>
          ))}
        </div>

        <div style={{ marginTop: '2rem' }}>
          <h3 style={{ marginBottom: '0.75rem', fontSize: '0.9rem', color: 'var(--text-muted)' }}>APPROVAL QUEUE</h3>
          {approvals.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>No pending approvals</p>
          ) : (
            approvals.map((a) => (
              <div key={a.id} className="outlet-card" style={{ marginBottom: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong>{a.type}</strong> · {formatCurrency(a.amount)}
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{a.reason} · by {a.requested_by}</div>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button className="btn success" style={{ padding: '0.4rem 0.8rem' }} onClick={() => resolveApproval(a.id, true)}>Approve</button>
                  <button className="btn danger" style={{ padding: '0.4rem 0.8rem' }} onClick={() => resolveApproval(a.id, false)}>Reject</button>
                </div>
              </div>
            ))
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
}
