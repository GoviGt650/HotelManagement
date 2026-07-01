import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api, formatWait } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { useAuth } from '../context/AuthContext';

function hasKitchenWork(order) {
  return (order.items || []).some((i) => ['sent', 'preparing'].includes(i.status));
}

function kitchenOrders(orders) {
  return orders.filter((o) => o.fired_at && hasKitchenWork(o));
}

function getAge(firedAt) {
  if (!firedAt) return 0;
  return Date.now() - new Date(firedAt).getTime();
}

function ageClass(ms) {
  if (ms > 900000) return 'age-critical';
  if (ms > 600000) return 'age-warn';
  return '';
}

function Ticket({ order, onBump, selected, onSelect, bumping }) {
  const [age, setAge] = useState(getAge(order.fired_at));

  useEffect(() => {
    const iv = setInterval(() => setAge(getAge(order.fired_at)), 1000);
    return () => clearInterval(iv);
  }, [order.fired_at]);

  return (
    <div
      className={`kds-ticket ${ageClass(age)} ${selected ? 'active' : ''}`}
      style={selected ? { outline: '3px solid var(--accent)' } : {}}
      onClick={() => onSelect(order.id)}
    >
      <header>
        <span className="table-num">T{order.tableNumber || '?'}</span>
        <span className="timer" style={{ color: age > 600000 ? 'var(--danger)' : age > 300000 ? 'var(--warning)' : 'var(--text)' }}>
          {formatWait(age)}
        </span>
      </header>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.5rem', textTransform: 'uppercase' }}>
        In kitchen
      </div>
      {(order.items || []).filter((i) => ['sent', 'preparing'].includes(i.status)).map((item) => (
        <div key={item.id} className="kds-item">
          <div>
            <strong>{item.quantity}× {item.name}</strong>
            {item.modifiers?.length > 0 && (
              <div className="mods">{item.modifiers.map((m) => m.name).join(' · ')}</div>
            )}
          </div>
          <span className={`status-pill ${item.status}`}>{item.status}</span>
        </div>
      ))}
      <button
        type="button"
        className="bump-btn"
        disabled={bumping}
        onClick={(e) => { e.stopPropagation(); onBump(order.id); }}
      >
        {bumping ? 'Bumping…' : '▶ BUMP COMPLETE'}
      </button>
    </div>
  );
}

export default function KDS({ outletId, outletName }) {
  const { user, logout } = useAuth();
  const [orders, setOrders] = useState([]);
  const [tables, setTables] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [bumpingId, setBumpingId] = useState(null);

  const enrich = useCallback((list, tableList) =>
    kitchenOrders(list).map((o) => ({
      ...o,
      tableNumber: tableList.find((t) => t.id === o.table_id)?.number,
    })), []);

  const refresh = useCallback(async () => {
    const snap = await api(`/outlets/${outletId}/snapshot`);
    setTables(snap.tables);
    setOrders(enrich(snap.orders, snap.tables));
  }, [outletId, enrich]);

  const { connected, on } = useSocket(outletId, null, 'kds');

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    const applyOrder = (o) => {
      if (!o.fired_at || !hasKitchenWork(o)) {
        setOrders((prev) => prev.filter((x) => x.id !== o.id));
        if (selectedId === o.id) setSelectedId(null);
        return;
      }
      const table = tables.find((t) => t.id === o.table_id);
      setOrders((prev) => {
        const enriched = { ...o, tableNumber: table?.number };
        const exists = prev.some((x) => x.id === o.id);
        return exists ? prev.map((x) => (x.id === o.id ? enriched : x)) : [...prev, enriched];
      });
    };

    const removeOrder = (orderId) => {
      setOrders((prev) => prev.filter((o) => o.id !== orderId));
      if (selectedId === orderId) setSelectedId(null);
    };

    const unsubs = [
      on('order:fired', applyOrder),
      on('order:updated', applyOrder),
      on('order:bumped', ({ orderId }) => removeOrder(orderId)),
      on('order:closed', ({ orderId }) => removeOrder(orderId)),
    ];
    return () => unsubs.forEach((u) => u());
  }, [on, tables, selectedId]);

  async function bump(orderId) {
    if (bumpingId) return;
    setBumpingId(orderId);
    try {
      await api(`/orders/${orderId}/bump-all`, { method: 'POST' });
      setOrders((prev) => prev.filter((o) => o.id !== orderId));
      if (selectedId === orderId) setSelectedId(null);
    } finally {
      setBumpingId(null);
    }
  }

  useEffect(() => {
    function handleKey(e) {
      if (e.code === 'Space' && selectedId && !bumpingId) {
        e.preventDefault();
        bump(selectedId);
      }
      if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
        e.preventDefault();
        const idx = orders.findIndex((o) => o.id === selectedId);
        const next = e.code === 'ArrowDown'
          ? Math.min(idx + 1, orders.length - 1)
          : Math.max(idx - 1, 0);
        if (orders[next]) setSelectedId(orders[next].id);
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [selectedId, orders, bumpingId]);

  const sorted = [...orders].sort((a, b) => new Date(a.fired_at) - new Date(b.fired_at));

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <h1>Kitchen Display · {outletName}</h1>
          <div className="meta">{user?.name} · Touch-free: Space to bump, ↑↓ to select</div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <span className={`badge ${connected ? 'online' : 'offline'}`}>{connected ? '● Live' : '● Connecting'}</span>
          <button type="button" className="btn secondary" onClick={logout} style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Logout</button>
          <Link to="/" className="btn secondary" style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Home</Link>
        </div>
      </header>

      <div className="kds-page">
        {sorted.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>🍳</div>
            Waiting for tickets…
          </div>
        ) : (
          <div className="kds-grid">
            {sorted.map((order) => (
              <Ticket
                key={order.id}
                order={order}
                bumping={bumpingId === order.id}
                selected={selectedId === order.id}
                onSelect={setSelectedId}
                onBump={bump}
              />
            ))}
          </div>
        )}
        <p className="kds-hint">Bump removes ticket from kitchen — waiter sees table as Ready for pickup</p>
      </div>
    </div>
  );
}
