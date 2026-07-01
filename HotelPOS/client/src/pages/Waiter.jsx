import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api, formatCurrency, itemStatusLabel, tableStatusColor } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { queueOperation, syncPending } from '../lib/offline';
import { useAuth } from '../context/AuthContext';

export default function Waiter({ outletId, outletName }) {
  const { user, logout } = useAuth();
  const [tables, setTables] = useState([]);
  const [orders, setOrders] = useState([]);
  const [menu, setMenu] = useState([]);
  const [selectedTableId, setSelectedTableId] = useState(null);
  const [activeOrder, setActiveOrder] = useState(null);
  const [selectedItem, setSelectedItem] = useState(null);
  const [selectedMods, setSelectedMods] = useState([]);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [pendingCount, setPendingCount] = useState(0);
  const [adding, setAdding] = useState(false);
  const [firing, setFiring] = useState(false);
  const [adjustingId, setAdjustingId] = useState(null);
  const [toast, setToast] = useState(null);

  const activeOrderIdRef = useRef(null);
  const selectedTableIdRef = useRef(null);

  useEffect(() => { activeOrderIdRef.current = activeOrder?.id ?? null; }, [activeOrder?.id]);
  useEffect(() => { selectedTableIdRef.current = selectedTableId; }, [selectedTableId]);

  const selectedTable = tables.find((t) => t.id === selectedTableId) ?? null;

  const refresh = useCallback(async () => {
    const snap = await api(`/outlets/${outletId}/snapshot`);
    setTables(snap.tables);
    setOrders(snap.orders);
    setMenu(snap.menu);

    const orderId = activeOrderIdRef.current;
    if (orderId) {
      const updated = snap.orders.find((o) => o.id === orderId);
      if (updated) setActiveOrder(updated);
    }
  }, [outletId]);

  const { connected, on } = useSocket(outletId, null, 'waiter');

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onOrderUpdated = (o) => {
      setOrders((prev) => {
        const exists = prev.some((x) => x.id === o.id);
        return exists ? prev.map((x) => (x.id === o.id ? o : x)) : [...prev, o];
      });
      if (activeOrderIdRef.current === o.id) setActiveOrder(o);
    };

    const onOrderCreated = (o) => {
      setOrders((prev) => (prev.some((x) => x.id === o.id) ? prev : [...prev, o]));
      if (o.table_id === selectedTableIdRef.current) setActiveOrder(o);
    };

    const onOrderClosed = ({ tableId }) => {
      setOrders((prev) => prev.filter((o) => o.table_id !== tableId));
      setActiveOrder((current) => (current?.table_id === tableId ? null : current));
    };

    const onTableUpdated = ({ id, status }) => {
      setTables((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
    };

    const onSyncComplete = (snap) => {
      setTables(snap.tables);
      setOrders(snap.orders);
      setMenu(snap.menu);
      const orderId = activeOrderIdRef.current;
      if (orderId) {
        const updated = snap.orders.find((o) => o.id === orderId);
        if (updated) setActiveOrder(updated);
      }
    };

    const unsubs = [
      on('order:updated', onOrderUpdated),
      on('order:created', onOrderCreated),
      on('order:closed', onOrderClosed),
      on('table:updated', onTableUpdated),
      on('sync:complete', onSyncComplete),
    ];
    return () => unsubs.forEach((u) => u());
  }, [on]);

  useEffect(() => {
    const goOnline = async () => {
      setOffline(false);
      const snap = await syncPending(outletId);
      if (snap) {
        setTables(snap.tables);
        setOrders(snap.orders);
        setMenu(snap.menu);
      } else {
        refresh();
      }
    };
    const goOffline = () => setOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, [outletId, refresh]);

  async function openTable(table) {
    setSelectedTableId(table.id);
    setSelectedItem(null);
    setSelectedMods([]);

    let currentTable = table;
    let currentOrders = orders;

    if (currentTable.status !== 'free') {
      let existing = currentOrders.find((o) => o.table_id === table.id);
      if (existing) {
        setActiveOrder(existing);
        return;
      }
      const snap = await api(`/outlets/${outletId}/snapshot`);
      setTables(snap.tables);
      setOrders(snap.orders);
      currentOrders = snap.orders;
      currentTable = snap.tables.find((t) => t.id === table.id) || table;
      existing = currentOrders.find((o) => o.table_id === table.id);
      if (existing) {
        setActiveOrder(existing);
        return;
      }
      if (currentTable.status !== 'free') {
        alert('Table is currently in use');
        return;
      }
    }

    try {
      const order = await api(`/outlets/${outletId}/tables/${table.id}/open`, { method: 'POST' });
      setActiveOrder(order);
      setOrders((prev) => (prev.some((o) => o.id === order.id) ? prev : [...prev, order]));
      setTables((prev) => prev.map((t) => (t.id === table.id ? { ...t, status: 'occupied' } : t)));
    } catch (e) {
      alert(e.error || 'Failed to open table');
    }
  }

  async function addItem(menuItem) {
    if (!activeOrder || !menuItem.available || adding) return;

    setAdding(true);
    const payload = {
      menuItemId: menuItem.id,
      quantity: 1,
      modifierIds: selectedMods,
      clientTimestamp: new Date().toISOString(),
    };

    try {
      if (offline) {
        await queueOperation({ type: 'add_item', orderId: activeOrder.id, ...payload, clientId: crypto.randomUUID() });
        setPendingCount((c) => c + 1);
        const fakeItem = {
          id: `local-${Date.now()}`,
          name: menuItem.name,
          quantity: 1,
          unit_price: menuItem.price,
          status: 'pending',
          modifiers: (menuItem.modifiers || []).filter((m) => selectedMods.includes(m.id)),
        };
        setActiveOrder((o) => ({ ...o, items: [...(o.items || []), fakeItem] }));
      } else {
        const order = await api(`/orders/${activeOrder.id}/items`, { method: 'POST', body: payload });
        setActiveOrder(order);
        setOrders((prev) => prev.map((o) => (o.id === order.id ? order : o)));
      }
      setToast(`${menuItem.name} added`);
      setSelectedItem(null);
      setSelectedMods([]);
    } catch (e) {
      alert(e.error || 'Failed to add item');
    } finally {
      setAdding(false);
    }
  }

  async function adjustQty(itemId, delta) {
    if (!activeOrder || adjustingId) return;
    const item = activeOrder.items?.find((i) => i.id === itemId);
    if (!item || item.status !== 'pending') return;

    setAdjustingId(itemId);
    try {
      const order = await api(`/order-items/${itemId}/quantity`, { method: 'PATCH', body: { delta } });
      setActiveOrder(order);
      setOrders((prev) => prev.map((o) => (o.id === order.id ? order : o)));
      setToast(delta > 0 ? 'Quantity increased' : item.quantity <= 1 ? 'Item removed' : 'Quantity decreased');
    } catch (e) {
      alert(e.error || 'Could not update quantity');
    } finally {
      setAdjustingId(null);
    }
  }

  async function fireOrder() {
    if (!activeOrder || firing || activeOrder.fired_at) return;
    if (!activeOrder.items?.length) {
      alert('Add at least one item before firing');
      return;
    }

    setFiring(true);
    try {
      if (offline) {
        await queueOperation({ type: 'fire', orderId: activeOrder.id, clientId: crypto.randomUUID() });
        setPendingCount((c) => c + 1);
        setActiveOrder((o) => ({
          ...o,
          fired_at: new Date().toISOString(),
          items: o.items.map((i) => ({ ...i, status: i.status === 'pending' ? 'sent' : i.status })),
        }));
      } else {
        const order = await api(`/orders/${activeOrder.id}/fire`, { method: 'POST' });
        setActiveOrder(order);
        setOrders((prev) => prev.map((o) => (o.id === order.id ? order : o)));
      }
      setToast('Order sent to kitchen');
    } catch (e) {
      alert(e.error || 'Failed to fire order');
    } finally {
      setFiring(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <h1>Waiter · {outletName}</h1>
          <div className="meta">{user?.name} · Floor Service</div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <span className={`badge ${connected && !offline ? 'online' : 'offline'}`}>
            {offline ? '● Offline' : connected ? '● Live' : '● Connecting'}
          </span>
          {pendingCount > 0 && <span className="badge offline">{pendingCount} queued</span>}
          <button type="button" className="btn secondary" onClick={logout} style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Logout</button>
          <Link to="/" className="btn secondary" style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Home</Link>
        </div>
      </header>

      {toast && <div className="toast-banner">{toast}</div>}

      <div className="page-content waiter-layout">
        <section>
          <h3 style={{ marginBottom: '0.5rem', fontSize: '0.9rem', color: 'var(--text-muted)' }}>FLOOR PLAN</h3>
          <div className="floor-plan">
            {tables.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`table-btn ${selectedTableId === t.id ? 'active' : ''}`}
                onClick={() => openTable(t)}
              >
                <span className="dot" style={{ background: tableStatusColor(t.status) }} />
                T{t.number}
                <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{t.status}</span>
              </button>
            ))}
          </div>
        </section>

        {activeOrder && (
          <section className="order-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem', alignItems: 'center' }}>
              <strong>Table {selectedTable?.number ?? '—'}</strong>
              {activeOrder.fired_at ? (
                <span style={{ color: 'var(--warning)', fontSize: '0.85rem' }}>Sent to kitchen</span>
              ) : (
                <button type="button" className="btn success" onClick={fireOrder} disabled={firing || !activeOrder.items?.length}>
                  {firing ? 'Sending…' : 'Fire → Kitchen'}
                </button>
              )}
            </div>
            {(activeOrder.items || []).map((item) => (
              <div key={item.id} className="order-line">
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {item.status === 'pending' && !activeOrder.fired_at && (
                      <div className="qty-stepper">
                        <button
                          type="button"
                          className="qty-btn"
                          disabled={adjustingId === item.id}
                          onClick={() => adjustQty(item.id, -1)}
                          aria-label="Decrease quantity"
                        >−</button>
                        <span className="qty-val">{item.quantity}</span>
                        <button
                          type="button"
                          className="qty-btn"
                          disabled={adjustingId === item.id}
                          onClick={() => adjustQty(item.id, 1)}
                          aria-label="Increase quantity"
                        >+</button>
                      </div>
                    )}
                    {(item.status !== 'pending' || activeOrder.fired_at) && (
                      <span>{item.quantity}×</span>
                    )}
                    <span>{item.name}</span>
                  </div>
                  {item.modifiers?.length > 0 && (
                    <div style={{ fontSize: '0.75rem', color: 'var(--warning)' }}>
                      {item.modifiers.map((m) => m.name).join(', ')}
                    </div>
                  )}
                </div>
                <span className={`status-pill ${item.status}`}>{itemStatusLabel(item.status)}</span>
              </div>
            ))}
            {!activeOrder.items?.length && <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Add items below</p>}
          </section>
        )}

        {!activeOrder && (
          <p className="hint-banner">Select a table to start taking orders</p>
        )}

        {activeOrder && selectedItem ? (
          <section className="order-panel modifier-panel">
            <h3>{selectedItem.name} · {formatCurrency(selectedItem.price)}</h3>
            <div className="modifier-chips">
              {(selectedItem.modifiers || []).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`chip ${selectedMods.includes(m.id) ? 'selected' : ''}`}
                  onClick={() => setSelectedMods((prev) =>
                    prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id]
                  )}
                >
                  {m.name}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button type="button" className="btn block" onClick={() => addItem(selectedItem)} disabled={adding}>
                {adding ? 'Adding…' : 'Add to order'}
              </button>
              <button type="button" className="btn secondary" onClick={() => { setSelectedItem(null); setSelectedMods([]); }} disabled={adding}>
                Cancel
              </button>
            </div>
          </section>
        ) : activeOrder ? (
          <section>
            <h3 style={{ marginBottom: '0.5rem', fontSize: '0.9rem', color: 'var(--text-muted)' }}>MENU</h3>
            <div className="menu-grid">
              {menu.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`menu-item-btn ${!item.available ? 'unavailable' : ''}`}
                  disabled={!item.available || adding}
                  onClick={() => { setSelectedItem(item); setSelectedMods([]); }}
                >
                  <span>{item.name}{!item.available && ' (Out of stock)'}</span>
                  <span className="price">{formatCurrency(item.price)}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
