import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api, formatCurrency } from '../lib/api';
import { useSocket } from '../hooks/useSocket';
import { useAuth } from '../context/AuthContext';

export default function Cashier({ outletId, outletName }) {
  const { user, logout } = useAuth();
  const [tables, setTables] = useState([]);
  const [orders, setOrders] = useState([]);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [bill, setBill] = useState(null);
  const [splitCount, setSplitCount] = useState(1);
  const [activeSplit, setActiveSplit] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState('card');
  const [discount, setDiscount] = useState(0);
  const [receipt, setReceipt] = useState(null);
  const [showApproval, setShowApproval] = useState(false);
  const [approvalId, setApprovalId] = useState(null);
  const [zReport, setZReport] = useState(null);

  const refresh = useCallback(async () => {
    const snap = await api(`/outlets/${outletId}/snapshot`);
    setTables(snap.tables);
    setOrders(snap.orders.filter((o) => o.fired_at || o.items?.length > 0));
  }, [outletId]);

  const { connected, on } = useSocket(outletId, null, 'cashier');

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    const u1 = on('order:updated', (o) => setOrders((p) => p.map((x) => (x.id === o.id ? o : x))));
    const u2 = on('order:closed', ({ orderId }) => {
      setOrders((p) => p.filter((o) => o.id !== orderId));
      if (selectedOrder?.id === orderId) { setSelectedOrder(null); setBill(null); }
    });
    const u3 = on('table:updated', ({ id, status }) => setTables((p) => p.map((t) => (t.id === id ? { ...t, status } : t))));
    return () => { u1(); u2(); u3(); };
  }, [on, selectedOrder]);

  async function selectOrder(order) {
    setSelectedOrder(order);
    setReceipt(null);
    const b = await api(`/orders/${order.id}/bill`);
    setBill(b);
  }

  async function requestDiscountApproval() {
    if (discount <= 0) return true;
    try {
      const req = await api(`/outlets/${outletId}/approvals`, {
        method: 'POST',
        body: { orderId: selectedOrder.id, type: 'discount', amount: discount, reason: 'Cashier discount', requestedBy: 'Deepak' },
      });
      setApprovalId(req.id);
      setShowApproval(true);
      return false;
    } catch { return false; }
  }

  async function pay() {
    if (!bill || !selectedOrder) return;

    if (discount > 0 && !approvalId) {
      const ok = await requestDiscountApproval();
      if (!ok) { alert('Manager approval required for discount. Check Manager dashboard.'); return; }
    }

    const splitTotal = (bill.total - discount) / splitCount;
    const payments = [];
    for (let i = 1; i <= splitCount; i++) {
      if (splitCount === 1 || i === activeSplit) {
        payments.push({
          amount: Math.round(splitTotal * 100) / 100,
          method: paymentMethod,
          splitGroup: i,
          guestLabel: splitCount > 1 ? `Guest ${i}` : null,
        });
      }
    }

    const isPartialSplit = splitCount > 1 && activeSplit < splitCount;

    try {
      const result = await api(`/orders/${selectedOrder.id}/pay`, {
        method: 'POST',
        body: {
          payments,
          discount: isPartialSplit ? 0 : discount,
          discountApproved: discount > 0,
          finalize: !isPartialSplit,
        },
      });

      if (isPartialSplit) {
        setActiveSplit((s) => s + 1);
        alert(`Guest ${activeSplit} paid (${formatCurrency(splitTotal)}). Proceed to Guest ${activeSplit + 1}.`);
        return;
      }

      setReceipt(result);
      setSelectedOrder(null);
      setBill(null);
      setActiveSplit(1);
      refresh();
    } catch (e) {
      if (e.requiresApproval) {
        await requestDiscountApproval();
        alert('Discount needs manager approval');
      } else alert(e.error || 'Payment failed');
    }
  }

  async function runZReport() {
    const report = await api(`/outlets/${outletId}/z-report`, { method: 'POST' });
    setZReport(report);
  }

  const tableNum = (order) => tables.find((t) => t.id === order.table_id)?.number;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <h1>Cashier · {outletName}</h1>
          <div className="meta">{user?.name} · Billing terminal</div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <span className={`badge ${connected ? 'online' : 'offline'}`}>{connected ? '● Live' : '● Connecting'}</span>
          <button type="button" className="btn secondary" onClick={runZReport} style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Z-Report</button>
          <button type="button" className="btn secondary" onClick={logout} style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Logout</button>
          <Link to="/" className="btn secondary" style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>Home</Link>
        </div>
      </header>

      <div className="page-content cashier-layout">
        <div className="table-list">
          <h3 style={{ marginBottom: '0.75rem', fontSize: '0.9rem', color: 'var(--text-muted)' }}>OPEN TABLES</h3>
          {orders.length === 0 && <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>No open checks</p>}
          {orders.map((o) => (
            <button
              key={o.id}
              className={`table-list-item ${selectedOrder?.id === o.id ? 'active' : ''}`}
              onClick={() => selectOrder(o)}
            >
              <span>Table {tableNum(o)}</span>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{o.items?.length || 0} items</span>
            </button>
          ))}
        </div>

        <div className="bill-panel">
          {!selectedOrder ? (
            <p style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '2rem' }}>Select a table to view check</p>
          ) : bill ? (
            <>
              <h2 style={{ marginBottom: '1rem' }}>Table {tableNum(selectedOrder)}</h2>
              {bill.lineItems.map((item) => (
                <div key={item.id} className="bill-row">
                  <span>{item.quantity}× {item.name}</span>
                  <span>{formatCurrency(item.lineSubtotal)}</span>
                </div>
              ))}
              <div className="bill-row tax"><span>Subtotal</span><span>{formatCurrency(bill.subtotal)}</span></div>
              <div className="bill-row tax"><span>CGST</span><span>{formatCurrency(bill.cgst)}</span></div>
              <div className="bill-row tax"><span>SGST</span><span>{formatCurrency(bill.sgst)}</span></div>

              <div className="split-panel">
                <label style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Split bill</label>
                <div style={{ display: 'flex', gap: '0.5rem', margin: '0.5rem 0' }}>
                  {[1, 2, 3, 4].map((n) => (
                    <button key={n} className={`chip ${splitCount === n ? 'selected' : ''}`} onClick={() => { setSplitCount(n); setActiveSplit(1); }}>{n} way</button>
                  ))}
                </div>
                {splitCount > 1 && (
                  <p style={{ fontSize: '0.85rem', marginBottom: '0.5rem' }}>
                    Paying Guest {activeSplit} of {splitCount}: {formatCurrency((bill.total - discount) / splitCount)}
                  </p>
                )}
              </div>

              <div style={{ margin: '1rem 0' }}>
                <label style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Discount (needs approval)</label>
                <input type="number" value={discount} onChange={(e) => { setDiscount(Number(e.target.value)); setApprovalId(null); }} style={{ width: '100%', marginTop: '0.25rem' }} min="0" />
              </div>

              <div className="payment-methods">
                {['cash', 'card', 'upi'].map((m) => (
                  <button key={m} className={`pay-btn ${paymentMethod === m ? 'selected' : ''}`} onClick={() => setPaymentMethod(m)}>
                    {m.toUpperCase()}
                  </button>
                ))}
              </div>

              <div className="bill-row total">
                <span>Total{splitCount > 1 ? ` (split)` : ''}</span>
                <span>{formatCurrency((bill.total - discount) / (splitCount > 1 ? 1 : 1))}</span>
              </div>

              <button className="btn success block lg" onClick={pay} style={{ marginTop: '1rem' }}>
                Take Payment · {paymentMethod.toUpperCase()}
              </button>
            </>
          ) : null}

          {receipt && (
            <div className="receipt">
              {`EatGood HOTELS
Table ${tableNum({ table_id: receipt.tableId }) || '?'}
─────────────────────
Subtotal: ${formatCurrency(receipt.bill.subtotal)}
CGST:     ${formatCurrency(receipt.bill.cgst)}
SGST:     ${formatCurrency(receipt.bill.sgst)}
${receipt.discount ? `Discount: -${formatCurrency(receipt.discount)}` : ''}
TOTAL:    ${formatCurrency(receipt.bill.total - (receipt.discount || 0))}
─────────────────────
${receipt.payments.map((p) => `${p.method.toUpperCase()}: ${formatCurrency(p.amount)}`).join('\n')}
─────────────────────
Thank you!`}
            </div>
          )}

          {zReport && (
            <div className="receipt" style={{ marginTop: '1rem' }}>
              {`Z-REPORT · ${zReport.date}
─────────────────────
Orders:  ${zReport.order_count}
Total:   ${formatCurrency(zReport.total_sales)}
Cash:    ${formatCurrency(zReport.cash_total)}
Card:    ${formatCurrency(zReport.card_total)}
UPI:     ${formatCurrency(zReport.upi_total)}
─────────────────────`}
            </div>
          )}
        </div>
      </div>

      {showApproval && (
        <div className="modal-overlay">
          <div className="modal">
            <h3>Discount Pending Approval</h3>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              Manager must approve {formatCurrency(discount)} discount on Manager dashboard.
            </p>
            <div className="modal-actions">
              <button className="btn secondary" onClick={() => setShowApproval(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
