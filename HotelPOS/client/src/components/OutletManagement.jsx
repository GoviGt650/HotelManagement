import { useState, useEffect } from 'react';
import { api, bootstrap, fetchStockroomProperties, formatCurrency } from '../lib/api';

const OUTLET_TYPES = [
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'bar', label: 'Bar' },
  { value: 'cafe', label: 'Café' },
];

const MENU_CATEGORIES = ['Mains', 'Starters', 'Breads', 'Beverages', 'Cocktails', 'Snacks', 'Breakfast', 'Coffee', 'Bakery', 'Mocktails'];

export default function OutletManagement({ brandId, onCreated }) {
  const [properties, setProperties] = useState([]);
  const [outlets, setOutlets] = useState([]);
  const [stockroomProperties, setStockroomProperties] = useState([]);
  const [stockroomError, setStockroomError] = useState('');
  const [stockroomReachable, setStockroomReachable] = useState(false);
  const [loadingStockroom, setLoadingStockroom] = useState(false);

  const [form, setForm] = useState({
    name: '',
    type: 'restaurant',
    propertyId: '',
    tableCount: 8,
    stockroomLink: 'existing',
    stockroomPropertyId: '',
    stockroomPropertyName: '',
    cloneMenuFromOutletId: '',
  });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [menuOutletId, setMenuOutletId] = useState('');
  const [menuItems, setMenuItems] = useState([]);
  const [menuForm, setMenuForm] = useState({
    name: '',
    price: '',
    category: 'Mains',
    cgstRate: 2.5,
    sgstRate: 2.5,
  });
  const [menuError, setMenuError] = useState('');
  const [menuSuccess, setMenuSuccess] = useState('');
  const [menuSubmitting, setMenuSubmitting] = useState(false);

  async function loadStockroom() {
    setLoadingStockroom(true);
    const sr = await fetchStockroomProperties();
    setStockroomProperties(sr.properties || []);
    setStockroomError(sr.error || '');
    setStockroomReachable(sr.reachable === true);
    if (sr.properties?.length && !form.stockroomPropertyId) {
      setForm((f) => ({ ...f, stockroomPropertyId: sr.properties[0].id }));
    }
    setLoadingStockroom(false);
    return sr;
  }

  async function load() {
    const [boot, outletList] = await Promise.all([
      bootstrap(),
      api(`/brands/${brandId}/outlets`),
    ]);
    setProperties(boot.properties);
    setOutlets(outletList);
    await loadStockroom();

    if (!form.propertyId && boot.properties[0]) {
      setForm((f) => ({ ...f, propertyId: boot.properties[0].id }));
    }
    if (!form.cloneMenuFromOutletId && outletList[0]) {
      setForm((f) => ({ ...f, cloneMenuFromOutletId: outletList[0].id }));
    }
    if (!menuOutletId && outletList[0]) {
      setMenuOutletId(outletList[0].id);
    }
  }

  async function loadMenu(outletId) {
    if (!outletId) {
      setMenuItems([]);
      return;
    }
    const items = await api(`/outlets/${outletId}/menu`);
    setMenuItems(items);
  }

  useEffect(() => {
    if (brandId) load().catch(console.error);
  }, [brandId]);

  useEffect(() => {
    if (menuOutletId) loadMenu(menuOutletId).catch(console.error);
  }, [menuOutletId]);

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const body = {
        name: form.name,
        type: form.type,
        propertyId: form.propertyId,
        tableCount: Number(form.tableCount) || 8,
        stockroomLink: form.stockroomLink,
        cloneMenuFromOutletId: form.cloneMenuFromOutletId || null,
      };
      if (form.stockroomLink === 'existing') {
        if (!form.stockroomPropertyId) {
          throw { error: 'Select a StockRoom property from the dropdown' };
        }
        body.stockroomPropertyId = form.stockroomPropertyId;
      } else {
        body.stockroomPropertyName = form.stockroomPropertyName || form.name;
      }

      const result = await api(`/brands/${brandId}/outlets`, { method: 'POST', body });
      setSuccess(
        `Created "${result.outlet.name}" with ${result.menuCopied} menu items · StockRoom: ${result.stockroom?.name || '—'}`
      );
      setForm((f) => ({
        ...f,
        name: '',
        stockroomPropertyName: '',
      }));
      await load();
      onCreated?.();
    } catch (err) {
      setError(err.error || 'Failed to create outlet');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddMenu(e) {
    e.preventDefault();
    setMenuError('');
    setMenuSuccess('');
    setMenuSubmitting(true);
    try {
      const result = await api(`/outlets/${menuOutletId}/menu/items`, {
        method: 'POST',
        body: {
          name: menuForm.name,
          price: Number(menuForm.price),
          category: menuForm.category,
          cgstRate: Number(menuForm.cgstRate),
          sgstRate: Number(menuForm.sgstRate),
        },
      });
      const srNote = result.stockroom?.ok
        ? ' · synced to StockRoom'
        : result.stockroom?.skipped
          ? ''
          : result.stockroom?.error
            ? ` · StockRoom: ${result.stockroom.error}`
            : '';
      setMenuSuccess(`Added "${result.item.name}"${srNote}`);
      setMenuForm((f) => ({ ...f, name: '', price: '' }));
      await loadMenu(menuOutletId);
    } catch (err) {
      setMenuError(err.error || 'Failed to add menu item');
    } finally {
      setMenuSubmitting(false);
    }
  }

  async function handleRemoveMenu(item) {
    if (!window.confirm(`Remove "${item.name}" from menu?`)) return;
    setMenuError('');
    try {
      const result = await api(`/outlets/${menuOutletId}/menu/items/${item.id}`, { method: 'DELETE' });
      if (result.unavailable) {
        setMenuSuccess(`"${item.name}" marked unavailable (in active orders)`);
      } else {
        setMenuSuccess(`Removed "${item.name}"`);
      }
      await loadMenu(menuOutletId);
    } catch (err) {
      setMenuError(err.error || 'Failed to remove item');
    }
  }

  const linkedLabel = (outlet) =>
    outlet.stockroom_property_name || outlet.name;

  const selectedStockroom = stockroomProperties.find((p) => p.id === form.stockroomPropertyId);

  return (
    <div className="user-mgmt">
      <h3 style={{ marginBottom: '0.5rem' }}>Outlets & StockRoom</h3>
      <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
        Add a new stall in HotelPOS, link it to StockRoom, and manage menu items per outlet.
      </p>

      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap' }}>
        <span className={`badge ${stockroomReachable ? 'online' : 'offline'}`}>
          {loadingStockroom ? 'Loading StockRoom…' : stockroomReachable ? `● StockRoom (${stockroomProperties.length} properties)` : '● StockRoom offline'}
        </span>
        <button type="button" className="btn secondary" style={{ padding: '0.35rem 0.7rem', fontSize: '0.8rem' }} onClick={() => loadStockroom()}>
          Refresh StockRoom list
        </button>
      </div>

      {stockroomError && (
        <div className="login-error" style={{ marginBottom: '1rem' }}>
          {stockroomError}
        </div>
      )}

      <form onSubmit={handleCreate} className="user-form">
        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.5rem', textTransform: 'uppercase' }}>
          New outlet
        </div>
        <div className="form-grid">
          <input
            placeholder="Outlet name (e.g. Poolside Grill)"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {OUTLET_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
          <select
            value={form.propertyId}
            onChange={(e) => setForm({ ...form, propertyId: e.target.value })}
            required
          >
            <option value="">Hotel property</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {p.city}</option>
            ))}
          </select>
          <input
            type="number"
            min={1}
            max={50}
            placeholder="Tables"
            value={form.tableCount}
            onChange={(e) => setForm({ ...form, tableCount: e.target.value })}
          />
          <select
            value={form.cloneMenuFromOutletId}
            onChange={(e) => setForm({ ...form, cloneMenuFromOutletId: e.target.value })}
          >
            <option value="">No menu (empty)</option>
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>Copy menu from {o.name}</option>
            ))}
          </select>
        </div>

        <div style={{ marginTop: '1rem' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.5rem', textTransform: 'uppercase' }}>
            StockRoom link
          </div>
          <div className="form-grid">
            <select
              value={form.stockroomLink}
              onChange={(e) => setForm({ ...form, stockroomLink: e.target.value })}
            >
              <option value="existing">Attach to existing StockRoom property</option>
              <option value="new">Create new StockRoom property</option>
            </select>

            {form.stockroomLink === 'existing' ? (
              <select
                value={form.stockroomPropertyId}
                onChange={(e) => setForm({ ...form, stockroomPropertyId: e.target.value })}
                required={stockroomProperties.length > 0}
                disabled={stockroomProperties.length === 0}
              >
                <option value="">
                  {stockroomProperties.length === 0
                    ? 'No properties — refresh or create new'
                    : 'Select StockRoom property'}
                </option>
                {stockroomProperties.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            ) : (
              <input
                placeholder="New StockRoom property name"
                value={form.stockroomPropertyName}
                onChange={(e) => setForm({ ...form, stockroomPropertyName: e.target.value })}
                required
              />
            )}
          </div>
          {form.stockroomLink === 'existing' && selectedStockroom && (
            <div style={{ fontSize: '0.8rem', color: 'var(--accent)', marginTop: '0.35rem' }}>
              Orders will use ingredients from <strong>{selectedStockroom.name}</strong>
            </div>
          )}
          {form.stockroomLink === 'new' && !form.stockroomPropertyName && form.name && (
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
              Will create StockRoom property: <strong>{form.name}</strong>
            </div>
          )}
        </div>

        {error && <div className="login-error">{error}</div>}
        {success && <div className="success-msg">{success}</div>}
        <button type="submit" className="btn" style={{ marginTop: '0.75rem' }} disabled={submitting}>
          {submitting ? 'Creating…' : 'Create outlet'}
        </button>
      </form>

      <div className="user-list" style={{ marginTop: '1.5rem' }}>
        {outlets.map((o) => (
          <div key={o.id} className="user-row">
            <div>
              <strong>{o.name}</strong>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                {o.property_name} · {o.city} · {o.type}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--accent)', marginTop: '0.15rem' }}>
                StockRoom: {linkedLabel(o)}
              </div>
            </div>
          </div>
        ))}
      </div>

      <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '2rem 0' }} />

      <h3 style={{ marginBottom: '0.5rem' }}>Menu items</h3>
      <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
        Add dishes to an outlet menu. Items are also registered in the linked StockRoom property (recipe can be added later in StockRoom).
      </p>

      <div className="form-grid" style={{ marginBottom: '1rem' }}>
        <select value={menuOutletId} onChange={(e) => setMenuOutletId(e.target.value)}>
          <option value="">Select outlet</option>
          {outlets.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </select>
      </div>

      {menuOutletId && (
        <>
          <form onSubmit={handleAddMenu} className="user-form">
            <div className="form-grid">
              <input
                placeholder="Dish name"
                value={menuForm.name}
                onChange={(e) => setMenuForm({ ...menuForm, name: e.target.value })}
                required
              />
              <input
                type="number"
                min={1}
                step={0.01}
                placeholder="Price (₹)"
                value={menuForm.price}
                onChange={(e) => setMenuForm({ ...menuForm, price: e.target.value })}
                required
              />
              <select value={menuForm.category} onChange={(e) => setMenuForm({ ...menuForm, category: e.target.value })}>
                {MENU_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                type="number"
                step={0.1}
                placeholder="CGST %"
                value={menuForm.cgstRate}
                onChange={(e) => setMenuForm({ ...menuForm, cgstRate: e.target.value })}
              />
              <input
                type="number"
                step={0.1}
                placeholder="SGST %"
                value={menuForm.sgstRate}
                onChange={(e) => setMenuForm({ ...menuForm, sgstRate: e.target.value })}
              />
            </div>
            {menuError && <div className="login-error">{menuError}</div>}
            {menuSuccess && <div className="success-msg">{menuSuccess}</div>}
            <button type="submit" className="btn" style={{ marginTop: '0.75rem' }} disabled={menuSubmitting}>
              {menuSubmitting ? 'Adding…' : 'Add menu item'}
            </button>
          </form>

          <div className="user-list" style={{ marginTop: '1rem' }}>
            {menuItems.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>No menu items yet for this outlet.</p>
            ) : (
              menuItems.map((item) => (
                <div key={item.id} className="user-row">
                  <div>
                    <strong>{item.name}</strong>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      {item.category} · {formatCurrency(item.price)}
                      {!item.available && <span style={{ color: 'var(--danger)', marginLeft: '0.5rem' }}>Unavailable</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn secondary"
                    style={{ padding: '0.35rem 0.7rem', fontSize: '0.8rem' }}
                    onClick={() => handleRemoveMenu(item)}
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
