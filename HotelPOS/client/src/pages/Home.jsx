import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { bootstrap } from '../lib/api';

const SURFACES = [
  { path: '/waiter', icon: '📱', title: 'Waiter App', desc: 'Floor orders · Mobile', login: 'aarav / waiter123' },
  { path: '/kds', icon: '🍳', title: 'Kitchen Display', desc: 'Ticket queue · Touch-free', login: 'priya / kds123' },
  { path: '/cashier', icon: '💳', title: 'Cashier', desc: 'Billing · Split · Z-report', login: 'deepak / cashier123' },
  { path: '/manager', icon: '📊', title: 'Manager', desc: 'Chain overview · Staff · Approvals', login: 'sunita / manager123' },
];

const STOCKROOM_HOME = '/stockroom/';

export default function Home() {
  const [data, setData] = useState(null);

  useEffect(() => {
    bootstrap().then(setData).catch(console.error);
  }, []);

  return (
    <div className="nav-home">
      <div style={{ textAlign: 'center' }}>
        <h1>HotelPOS</h1>
        <p>
          Four surfaces, one live state.
          {data && ` · ${data.brand?.name}`}
        </p>
      </div>
      <div className="surface-grid">
        {SURFACES.map((s) => (
          <Link key={s.path} to={s.path} className="surface-card">
            <div className="icon">{s.icon}</div>
            <h2>{s.title}</h2>
            <span>{s.desc}</span>
            <span style={{ display: 'block', marginTop: '0.5rem', fontSize: '0.75rem', color: 'var(--accent)' }}>
              Login: {s.login}
            </span>
          </Link>
        ))}
        <a href={STOCKROOM_HOME} className="surface-card" style={{ textDecoration: 'none' }}>
          <div className="icon">📦</div>
          <h2>StockRoom</h2>
          <span>Inventory · Recipes · Purchase</span>
          <span style={{ display: 'block', marginTop: '0.5rem', fontSize: '0.75rem', color: 'var(--accent)' }}>
            Same port · Friend&apos;s app
          </span>
        </a>
      </div>
      <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'center', maxWidth: 520 }}>
      © HotelPOS Pvt. Ltd.
      </p>
    </div>
  );
}
