import { useState, useEffect } from 'react';
import { api } from '../lib/api';

const ROLES = [
  { value: 'waiter', label: 'Floor Service (Waiter)' },
  { value: 'kds', label: 'Kitchen (KDS)' },
  { value: 'cashier', label: 'Cashier' },
  { value: 'manager', label: 'Management' },
];

export default function UserManagement() {
  const [users, setUsers] = useState([]);
  const [outlets, setOutlets] = useState([]);
  const [form, setForm] = useState({
    username: '',
    password: '',
    name: '',
    role: 'waiter',
    outletId: '',
  });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function load() {
    const [userList, boot] = await Promise.all([
      api('/auth/users'),
      api('/bootstrap'),
    ]);
    setUsers(userList);
    setOutlets(boot.outlets);
  }

  useEffect(() => { load().catch(console.error); }, []);

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await api('/auth/users', {
        method: 'POST',
        body: {
          ...form,
          outletId: form.role === 'manager' ? null : form.outletId || null,
        },
      });
      setSuccess(`User ${form.username} created`);
      setForm({ username: '', password: '', name: '', role: 'waiter', outletId: form.outletId });
      load();
    } catch (err) {
      setError(err.error || 'Failed to create user');
    }
  }

  async function toggleActive(user) {
    await api(`/auth/users/${user.id}`, {
      method: 'PATCH',
      body: { active: !user.active },
    });
    load();
  }

  const outletName = (id) => outlets.find((o) => o.id === id)?.name || 'All outlets';

  return (
    <div className="user-mgmt">
      <h3 style={{ marginBottom: '1rem' }}>Staff & Departments</h3>

      <form onSubmit={handleCreate} className="user-form">
        <div className="form-grid">
          <input placeholder="Full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <input placeholder="Username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
          <input placeholder="Password" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          {form.role !== 'manager' && (
            <select value={form.outletId} onChange={(e) => setForm({ ...form, outletId: e.target.value })} required>
              <option value="">Select outlet</option>
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          )}
        </div>
        {error && <div className="login-error">{error}</div>}
        {success && <div className="success-msg">{success}</div>}
        <button type="submit" className="btn" style={{ marginTop: '0.75rem' }}>Add staff member</button>
      </form>

      <div className="user-list">
        {users.map((u) => (
          <div key={u.id} className="user-row">
            <div>
              <strong>{u.name}</strong>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                @{u.username} · {u.department} · {outletName(u.outletId)}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <span className={`badge ${u.active ? 'online' : 'offline'}`}>{u.active ? 'Active' : 'Disabled'}</span>
              <button type="button" className="btn secondary" style={{ padding: '0.35rem 0.7rem', fontSize: '0.8rem' }} onClick={() => toggleActive(u)}>
                {u.active ? 'Disable' : 'Enable'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
