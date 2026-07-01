import { useState, useEffect } from 'react';
import { api, bootstrap, formatCurrency } from '../lib/api';

function defaultRange() {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 6);
  return {
    from: from.toISOString().split('T')[0],
    to: to.toISOString().split('T')[0],
  };
}

export default function SalesHistory({ brandId }) {
  const range = defaultRange();
  const [fromDate, setFromDate] = useState(range.from);
  const [toDate, setToDate] = useState(range.to);
  const [outletId, setOutletId] = useState('');
  const [outlets, setOutlets] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    bootstrap().then((b) => setOutlets(b.outlets)).catch(console.error);
  }, []);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ from: fromDate, to: toDate });
      if (outletId) params.set('outletId', outletId);
      const result = await api(`/brands/${brandId}/sales-history?${params}`);
      setData(result);
    } catch (e) {
      setError(e.error || 'Failed to load sales history');
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (brandId) load();
  }, [brandId]);

  return (
    <div className="sales-history">
      <h3 style={{ marginBottom: '1rem' }}>Sales History</h3>

      <div className="sales-filters">
        <label>
          From
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </label>
        <label>
          Outlet
          <select value={outletId} onChange={(e) => setOutletId(e.target.value)}>
            <option value="">All outlets</option>
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>
        <button type="button" className="btn" onClick={load} disabled={loading}>
          {loading ? 'Loading…' : 'Apply'}
        </button>
      </div>

      {error && <div className="login-error">{error}</div>}

      {data && (
        <>
          <div className="stats-row" style={{ marginTop: '1.25rem' }}>
            <div className="stat">
              <div className="val">{formatCurrency(data.totals.revenue)}</div>
              <div className="lbl">Revenue</div>
            </div>
            <div className="stat">
              <div className="val">{data.totals.paidOrders}</div>
              <div className="lbl">Paid orders</div>
            </div>
            <div className="stat">
              <div className="val">{data.totals.paymentCount}</div>
              <div className="lbl">Payments</div>
            </div>
          </div>

          {data.byMethod?.length > 0 && (
            <div className="outlet-card" style={{ marginTop: '1rem' }}>
              <h4 style={{ marginBottom: '0.75rem', fontSize: '0.9rem' }}>By payment method</h4>
              <ul className="top-items">
                {data.byMethod.map((m) => (
                  <li key={m.method}>
                    <span style={{ textTransform: 'uppercase' }}>{m.method}</span>
                    <span>{formatCurrency(m.total)} · {m.count} txns</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="sales-grid">
            <div className="outlet-card">
              <h4 style={{ marginBottom: '0.75rem', fontSize: '0.9rem' }}>Top performing products</h4>
              {data.topProducts?.length === 0 ? (
                <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>No sales in this period</p>
              ) : (
                <ul className="top-items product-rank">
                  {data.topProducts.map((p, i) => (
                    <li key={p.menu_item_id || p.name}>
                      <span>
                        <span className="rank">{i + 1}</span>
                        {p.name}
                      </span>
                      <span>{p.quantity} sold · {formatCurrency(p.revenue)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="outlet-card">
              <h4 style={{ marginBottom: '0.75rem', fontSize: '0.9rem' }}>By outlet</h4>
              <ul className="top-items">
                {data.byOutlet.map((o) => (
                  <li key={o.id}>
                    <span>{o.name}<br /><small style={{ color: 'var(--text-muted)' }}>{o.propertyName}</small></span>
                    <span>{formatCurrency(o.revenue)} · {o.orders} orders</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {data.dailyBreakdown?.length > 0 && (
            <div className="outlet-card" style={{ marginTop: '1rem' }}>
              <h4 style={{ marginBottom: '0.75rem', fontSize: '0.9rem' }}>Daily breakdown</h4>
              <ul className="top-items">
                {data.dailyBreakdown.map((d) => (
                  <li key={d.date}>
                    <span>{d.date}</span>
                    <span>{formatCurrency(d.revenue)} · {d.orders} orders</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
