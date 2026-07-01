import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ShoppingCart, Building2, AlertTriangle, CheckCircle,
  RefreshCw, Plus, Package,
  Truck, ClipboardList
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { getSocket, joinProperty } from '../lib/socket';
import { useToast } from '../hooks/useToast';
import { SkeletonList } from '../components/Skeleton';

type Section = 'chain' | 'requests' | 'orders' | 'create';

const NAV: { id: Section; label: string; Icon: any }[] = [
  { id: 'chain',    label: 'Chain Stock',   Icon: Building2     },
  { id: 'requests', label: 'Approved',      Icon: ClipboardList },
  { id: 'orders',   label: 'Orders',        Icon: Truck         },
  { id: 'create',   label: 'New Order',     Icon: Plus          },
];

export default function PurchaseConsole() {
  const [section, setSection] = useState<Section>('chain');
  const [propertyId, setPropertyId] = useState('');
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data: properties } = useQuery({ queryKey: ['properties'], queryFn: api.getProperties });

  useEffect(() => {
    if (properties?.length && !propertyId) setPropertyId(properties[0].id);
  }, [properties, propertyId]);

  useEffect(() => {
    if (!propertyId) return;
    joinProperty(propertyId);
  }, [propertyId]);

  useEffect(() => {
    const socket = getSocket();
    const handler = () => {
      qc.invalidateQueries({ queryKey: ['chain'] });
      qc.invalidateQueries({ queryKey: ['stock'] });
      qc.invalidateQueries({ queryKey: ['purchase-requests-all'] });
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      toast('info', 'Stock updated', 'Levels changed for an outlet');
    };
    socket.on('stock_updated', handler);
    return () => { socket.off('stock_updated', handler); };
  }, [qc, toast]);

  const { data: chain, isLoading: chainLoading } = useQuery({
    queryKey: ['chain'],
    queryFn: api.getChainView,
    refetchInterval: 60_000,
  });

  const { data: allRequests } = useQuery({
    queryKey: ['purchase-requests-all'],
    queryFn: () => api.getPurchaseRequests({}),
    refetchInterval: 30_000,
  });

  const selectedProperty = properties?.find((p: any) => p.id === propertyId);
  const approvedRequests = (allRequests ?? []).filter((r: any) =>
    ['approved', 'adjusted'].includes(r.status) && (!propertyId || r.property_id === propertyId || r.propertyId === propertyId)
  );
  const pendingOrdersCount = approvedRequests.length;

  return (
    <div style={{ display: 'flex', minHeight: '100dvh', background: 'var(--bg)' }}>
      {/* Sidebar */}
      <nav className="sidebar">
        <div style={{ padding: '20px 16px 12px' }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none', marginBottom: 6 }}>
            <span style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>← Home</span>
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
            <div style={{ width: 32, height: 32, background: '#B45309', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <ShoppingCart size={16} color="white" />
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.9375rem' }}>Purchase</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Chain Console</div>
            </div>
          </div>
        </div>

        <div style={{ padding: '0 8px 12px' }}>
          <p className="section-label" style={{ padding: '0 8px' }}>HotelPOS Outlet</p>
          <select
            className="input"
            style={{ margin: '4px 8px', width: 'calc(100% - 16px)', fontSize: '0.875rem' }}
            value={propertyId}
            onChange={e => setPropertyId(e.target.value)}
          >
            {(properties ?? chain?.properties ?? []).map((p: any) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <p style={{ padding: '4px 8px 0', fontSize: '0.6875rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
            Stock &amp; orders filtered to this restaurant
          </p>
        </div>

        <div style={{ flex: 1, padding: '0 8px 12px', display: 'flex', flexDirection: 'column', gap: 2 }}>
          {NAV.map(n => (
            <button key={n.id} onClick={() => setSection(n.id)}
              className={`sidebar-item ${section === n.id ? 'active-amber' : ''}`}>
              <n.Icon size={16} />
              <span style={{ flex: 1 }}>{n.label}</span>
              {n.id === 'requests' && pendingOrdersCount > 0 && <span className="badge badge-low">{pendingOrdersCount}</span>}
            </button>
          ))}
        </div>

        <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border)', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          Meena Iyer · Purchase Manager
        </div>
      </nav>

      {/* Main */}
      <main style={{ flex: 1, minWidth: 0 }}>
        <div style={{ padding: '24px 28px', maxWidth: 1200, margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 28 }}>
            <div>
              <h1 style={{ fontWeight: 800, fontSize: '1.375rem', marginBottom: 4 }}>
                {NAV.find(n => n.id === section)?.label}
              </h1>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>
                {selectedProperty?.name ?? 'Select outlet'} · HotelPOS outlet stock
              </p>
            </div>
          </div>

          {section === 'chain'    && <ChainStockSection chain={chain} propertyId={propertyId} outletName={selectedProperty?.name} isLoading={chainLoading} />}
          {section === 'requests' && <ApprovedRequestsSection requests={approvedRequests} outletName={selectedProperty?.name} onRefresh={() => qc.invalidateQueries({ queryKey: ['purchase-requests-all'] })} />}
          {section === 'orders'   && <OrdersSection propertyId={propertyId} outletName={selectedProperty?.name} />}
          {section === 'create'   && (
            <CreateOrderSection
              propertyId={propertyId}
              outletName={selectedProperty?.name}
              approvedRequests={approvedRequests}
              onSuccess={() => {
                qc.invalidateQueries({ queryKey: ['purchase-requests-all'] });
                qc.invalidateQueries({ queryKey: ['chain'] });
                qc.invalidateQueries({ queryKey: ['stock', propertyId] });
                qc.invalidateQueries({ queryKey: ['purchase-orders', propertyId] });
                setSection('orders');
              }}
            />
          )}
        </div>
      </main>
    </div>
  );
}

/* ─── Chain Stock (filtered by outlet) ─────────────────────────────── */
function ChainStockSection({ chain, propertyId, outletName, isLoading }: any) {
  const { data: menuItems } = useQuery({
    queryKey: ['menu-items', propertyId],
    queryFn: () => api.getMenuItems(propertyId),
    enabled: !!propertyId,
  });

  if (isLoading) return <SkeletonList count={4} />;
  if (!chain) return null;

  const properties: any[] = chain.properties ?? [];
  const chainStock: any[] = (chain.stockItems ?? []).filter(
    (s: any) => !propertyId || s.propertyId === propertyId
  );

  const healthColor = (ok: number, total: number) => {
    const pct = total ? ok / total * 100 : 100;
    return pct >= 80 ? 'var(--ok)' : pct >= 50 ? 'var(--low)' : 'var(--breach)';
  };

  const selectedProp = properties.find((p: any) => p.id === propertyId);
  const items = chainStock;
  const ok     = items.filter((s: any) => s.status === 'ok').length;
  const low    = items.filter((s: any) => s.status === 'low').length;
  const crit   = items.filter((s: any) => s.status === 'critical').length;
  const breach = items.filter((s: any) => s.status === 'breach').length;
  const color  = healthColor(ok, items.length);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* Selected outlet summary */}
      {selectedProp && (
        <div className="card" style={{ borderTop: `4px solid ${color}` }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '1.125rem' }}>{outletName ?? selectedProp.name}</div>
              <div style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', marginTop: 4 }}>
                {items.length} ingredients · {(menuItems ?? []).length} HotelPOS menu items
              </div>
            </div>
            <div style={{ width: 40, height: 40, background: '#FEF3C7', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Building2 size={18} style={{ color: '#B45309' }} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {[{ label: 'OK', val: ok, color: 'var(--ok)' }, { label: 'Low', val: low, color: 'var(--low)' }, { label: 'Crit', val: crit, color: 'var(--critical)' }, { label: 'Out', val: breach, color: 'var(--breach)' }].map(s => (
              <div key={s.label} style={{ flex: 1, background: 'var(--surface-2)', borderRadius: 8, padding: '8px 4px', textAlign: 'center' }}>
                <div className="data-num" style={{ fontSize: '1.25rem', color: s.color }}>{s.val}</div>
                <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{s.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {(menuItems ?? []).length > 0 && (
        <div className="card">
          <p className="section-label" style={{ marginBottom: 10 }}>Menu items at {outletName}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(menuItems as any[]).map((m: any) => (
              <span key={m.id} className="badge badge-gray">{m.name}</span>
            ))}
          </div>
        </div>
      )}

      {/* Critical items for this outlet */}
      {items.filter((s: any) => s.status === 'critical' || s.status === 'breach').length > 0 && (
        <div className="card">
          <p className="section-label" style={{ marginBottom: 12 }}>
            Needs Attention — {outletName} ({items.filter((s: any) => s.status === 'critical' || s.status === 'breach').length} items)
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {items
              .filter((s: any) => s.status === 'critical' || s.status === 'breach')
              .sort((a: any, b: any) => (a.status === 'breach' ? -1 : b.status === 'breach' ? 1 : 0))
              .map((s: any) => (
                <div key={`${s.propertyId}-${s.ingredientId}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderRadius: 8, background: s.status === 'breach' ? 'var(--breach-bg)' : 'var(--critical-bg)', border: `1px solid var(--${s.status}-border)` }}>
                  <AlertTriangle size={14} style={{ color: `var(--${s.status})`, flexShrink: 0 }} />
                  <span style={{ flex: 1, fontWeight: 600, fontSize: '0.875rem' }}>{s.name}</span>
                  <span className="data-num" style={{ fontSize: '0.8125rem', color: `var(--${s.status})` }}>{s.displayQuantity}</span>
                  <span className={`badge badge-${s.status}`}>{s.status}</span>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Stock table for selected outlet */}
      <div className="card" style={{ overflowX: 'auto' }}>
        <p className="section-label" style={{ marginBottom: 12 }}>
          Stock — {outletName ?? 'Outlet'} ({items.length} ingredients)
        </p>
        {items.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem', padding: '12px 0' }}>
            No stock for this outlet. Restart StockRoom backend to sync ingredients from HotelPOS catalog.
          </p>
        ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)' }}>
              {['Ingredient', 'Category', 'Stock', 'Par Level', 'Status'].map(h => (
                <th key={h} style={{ textAlign: h === 'Ingredient' || h === 'Category' ? 'left' : 'right', padding: '8px 12px', fontWeight: 600, color: 'var(--text-muted)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.sort((a: any, b: any) => {
              const ord = { breach: 0, critical: 1, low: 2, ok: 3 };
              return (ord[a.status as keyof typeof ord] ?? 3) - (ord[b.status as keyof typeof ord] ?? 3) || a.name.localeCompare(b.name);
            }).map((s: any) => (
              <tr key={`${s.propertyId}-${s.ingredientId}`} style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '8px 12px', fontWeight: 500 }}>{s.name}</td>
                <td style={{ padding: '8px 12px', color: 'var(--text-muted)' }}>{s.category}</td>
                <td className="data-num" style={{ textAlign: 'right', padding: '8px 12px' }}>{s.displayQuantity}</td>
                <td className="data-num" style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--text-muted)' }}>
                  {s.parLevel ? `${s.parLevel.toFixed(0)} ${s.baseUnit}` : '—'}
                </td>
                <td style={{ textAlign: 'right', padding: '8px 12px' }}>
                  <span className={`badge badge-${s.status}`}>{s.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>
    </div>
  );
}

/* ─── Approved Requests ──────────────────────────────────────────────── */
function ApprovedRequestsSection({ requests, outletName }: any) {
  if (requests.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon"><CheckCircle size={24} /></div>
        <p style={{ fontWeight: 600 }}>No approved requests for {outletName ?? 'this outlet'}</p>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>Chef can raise requests from Chef View → Request tab.</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10, padding: '12px 14px', fontSize: '0.875rem', color: '#92400E', display: 'flex', gap: 8 }}>
        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
        {requests.length} approved request{requests.length > 1 ? 's' : ''} for <strong>{outletName}</strong> waiting to be ordered.
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {requests.map((r: any) => (
              <div key={r.id} className="card-sm" style={{ display: 'flex', alignItems: 'center', gap: 12, borderLeft: '4px solid var(--ok)' }}>
                <div style={{ width: 32, height: 32, background: '#F0FDF4', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Package size={14} style={{ color: 'var(--ok)' }} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.9375rem' }}>{r.ingredientName}</div>
                  <div style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
                    {r.quantity} {r.unit}
                    {r.raisedByName && ` · by ${r.raisedByName}`}
                    {r.notes && ` · "${r.notes}"`}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span className="badge badge-ok">approved</span>
                  {r.vendorName && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>{r.vendorName}</div>}
                </div>
              </div>
            ))}
      </div>
    </div>
  );
}

/* ─── Orders List ────────────────────────────────────────────────────── */
function OrdersSection({ propertyId, outletName }: { propertyId: string; outletName?: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data: orders, isLoading, refetch } = useQuery({
    queryKey: ['purchase-orders', propertyId],
    queryFn: () => api.getPurchaseOrders(propertyId ? { propertyId } : {}),
    enabled: !!propertyId,
    refetchInterval: 30_000,
  });

  const receiveMut = useMutation({
    mutationFn: (orderId: string) => api.receivePurchaseOrder(orderId, propertyId),
    onSuccess: () => {
      refetch();
      qc.invalidateQueries({ queryKey: ['chain'] });
      toast('success', 'Stock updated', 'Delivery received into outlet stock');
    },
    onError: (e: Error) => toast('error', 'Receive failed', e.message),
  });

  if (isLoading) return <SkeletonList />;

  const filtered = (orders ?? []).filter((o: any) => !propertyId || o.property_id === propertyId);

  if (!filtered.length) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon"><Truck size={24} /></div>
        <p style={{ fontWeight: 600 }}>No purchase orders for {outletName ?? 'this outlet'}</p>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>Create an order from the New Order tab — stock updates when the order is placed.</p>
      </div>
    );
  }

  const statusColor: Record<string, string> = {
    pending: 'low', sent: 'low', partial: 'low', complete: 'ok', cancelled: 'breach',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {(filtered as any[]).map((o: any) => (
        <div key={o.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '1rem' }}>PO #{o.id.slice(0, 8)}</div>
              <div style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', marginTop: 2 }}>
                {o.propertyName ?? outletName} · {new Date(o.created_at).toLocaleString()}
              </div>
            </div>
            <span className={`badge badge-${statusColor[o.status] ?? 'gray'}`}>{o.status}</span>
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
              {o.itemCount ?? 0} item{(o.itemCount ?? 0) !== 1 ? 's' : ''}
            </span>
            {o.estimatedValue != null && (
              <span className="data-num" style={{ fontSize: '0.875rem' }}>Est. ₹{Math.round(o.estimatedValue).toLocaleString()}</span>
            )}
            {o.status === 'complete' && (
              <span style={{ fontSize: '0.8125rem', color: 'var(--ok)', fontWeight: 600 }}>✓ Stock received</span>
            )}
            {(o.status === 'pending' || o.status === 'partial') && (
              <button
                className="btn btn-sm btn-amber"
                disabled={receiveMut.isPending}
                onClick={() => receiveMut.mutate(o.id)}
              >
                {receiveMut.isPending ? <RefreshCw size={14} /> : <Truck size={14} />}
                Receive to stock
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ─── Create Order ───────────────────────────────────────────────────── */
interface OrderLine {
  ingredientId: string;
  quantity: string;
  unit: string;
}

function defaultDisplayUnit(baseUnit: string): string {
  if (baseUnit === 'g') return 'kg';
  if (baseUnit === 'ml') return 'litre';
  return baseUnit;
}

function CreateOrderSection({ propertyId, outletName, approvedRequests, onSuccess }: any) {
  const { toast } = useToast();
  const [vendorName, setVendorName] = useState('');
  const [selectedReqs, setSelectedReqs] = useState<string[]>([]);
  const [lines, setLines] = useState<OrderLine[]>([{ ingredientId: '', quantity: '', unit: 'kg' }]);

  const { data: ingredients } = useQuery({
    queryKey: ['ingredients', propertyId],
    queryFn: () => api.getIngredients(propertyId),
    enabled: !!propertyId,
  });

  const { data: stock } = useQuery({
    queryKey: ['stock', propertyId],
    queryFn: () => api.getStock(propertyId),
    enabled: !!propertyId,
  });

  const stockById = new Map((stock ?? []).map((s: any) => [s.ingredientId, s]));

  const addLine = () => setLines(prev => [...prev, { ingredientId: '', quantity: '', unit: 'kg' }]);

  const addLowStock = () => {
    const low = (stock ?? []).filter((s: any) => ['low', 'critical', 'breach'].includes(s.status));
    if (!low.length) {
      toast('info', 'No low stock', 'All ingredients are above par level');
      return;
    }
    setLines(low.slice(0, 5).map((s: any) => ({
      ingredientId: s.ingredientId,
      quantity: s.baseUnit === 'g' ? '5' : s.baseUnit === 'ml' ? '2' : '10',
      unit: defaultDisplayUnit(s.baseUnit),
    })));
  };

  const updateLine = (idx: number, patch: Partial<OrderLine>) => {
    setLines(prev => prev.map((line, i) => {
      if (i !== idx) return line;
      const next = { ...line, ...patch };
      if (patch.ingredientId) {
        const ing = (ingredients ?? []).find((x: any) => x.id === patch.ingredientId);
        if (ing) next.unit = defaultDisplayUnit(ing.base_unit);
      }
      return next;
    }));
  };

  const removeLine = (idx: number) => setLines(prev => prev.filter((_, i) => i !== idx));

  const toggleReq = (r: any) => {
    setSelectedReqs(prev =>
      prev.includes(r.id) ? prev.filter(id => id !== r.id) : [...prev, r.id]
    );
  };

  const createMut = useMutation({
    mutationFn: (data: object) => api.createPurchaseOrder(data),
    onSuccess: (data: any) => {
      const n = data?.received?.length ?? data?.itemCount ?? 0;
      toast('success', 'Order placed & stock updated', `${n} ingredient(s) added to ${outletName ?? 'outlet'} stock`);
      setLines([{ ingredientId: '', quantity: '', unit: 'kg' }]);
      setSelectedReqs([]);
      setVendorName('');
      onSuccess();
    },
    onError: (e: Error) => toast('error', 'Order failed', e.message),
  });

  const submit = () => {
    const items = lines
      .filter(l => l.ingredientId && parseFloat(l.quantity) > 0)
      .map(l => ({
        ingredientId: l.ingredientId,
        quantity: parseFloat(l.quantity),
        unit: l.unit,
      }));

    if (!propertyId) {
      toast('warning', 'Select outlet', 'Choose a HotelPOS outlet in the sidebar');
      return;
    }
    if (!items.length && !selectedReqs.length) {
      toast('warning', 'Add items', 'Pick ingredients and quantities, or select approved requests');
      return;
    }

    createMut.mutate({
      propertyId,
      items: items.length ? items : undefined,
      requestIds: selectedReqs.length ? selectedReqs : undefined,
      receiveImmediately: true,
      vendorName: vendorName || undefined,
    });
  };

  const canSubmit = (lines.some(l => l.ingredientId && parseFloat(l.quantity) > 0) || selectedReqs.length > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="card" style={{ background: 'rgba(180,83,9,0.06)', border: '1px solid rgba(180,83,9,0.2)' }}>
        <p style={{ fontWeight: 700, fontSize: '0.875rem', marginBottom: 6 }}>How it works</p>
        <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', lineHeight: 1.5, margin: 0 }}>
          Place order for <strong>{outletName}</strong> → ingredients are <strong>received into stock immediately</strong>.
          Check Chain Stock tab to see updated levels.
        </p>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p className="section-label">Order for {outletName ?? 'outlet'}</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div>
            <label className="field-label">HotelPOS Outlet</label>
            <input className="input" readOnly value={outletName ?? ''} style={{ background: 'var(--surface-2)' }} />
          </div>
          <div>
            <label className="field-label">Vendor (optional)</label>
            <input className="input" placeholder="e.g. Metro Cash & Carry" value={vendorName} onChange={e => setVendorName(e.target.value)} />
          </div>
        </div>
      </div>

      {approvedRequests.length > 0 && (
        <div className="card">
          <p className="section-label" style={{ marginBottom: 10 }}>Or include approved requests (optional)</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {approvedRequests.map((r: any) => (
              <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', padding: '8px 10px', borderRadius: 8, background: selectedReqs.includes(r.id) ? '#F0FDF4' : 'var(--surface-2)', border: `1px solid ${selectedReqs.includes(r.id) ? 'var(--ok-border)' : 'var(--border)'}` }}>
                <input type="checkbox" checked={selectedReqs.includes(r.id)} onChange={() => toggleReq(r)} style={{ width: 16, height: 16, accentColor: 'var(--ok)' }} />
                <span style={{ flex: 1, fontWeight: 500, fontSize: '0.875rem' }}>{r.ingredientName}</span>
                <span className="data-num" style={{ fontSize: '0.8125rem' }}>{r.requested_quantity_base_units ?? r.quantity} {r.base_unit ?? r.unit}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <p className="section-label" style={{ margin: 0 }}>Order ingredients</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm btn-ghost" onClick={addLowStock}>
              <AlertTriangle size={13} /> Add low-stock items
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={addLine}><Plus size={13} /> Add row</button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {lines.map((line, idx) => {
            const st = stockById.get(line.ingredientId);
            return (
              <div key={idx} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: 8, alignItems: 'center', padding: '10px', background: 'var(--surface-2)', borderRadius: 10 }}>
                <div>
                  <select
                    className="input"
                    value={line.ingredientId}
                    onChange={e => updateLine(idx, { ingredientId: e.target.value })}
                    style={{ fontSize: '0.875rem', width: '100%' }}
                  >
                    <option value="">Select ingredient…</option>
                    {(ingredients ?? []).map((ing: any) => (
                      <option key={ing.id} value={ing.id}>{ing.name}</option>
                    ))}
                  </select>
                  {st && (
                    <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginTop: 4 }}>
                      Current: {st.displayQuantity} · <span className={`badge badge-${st.status}`} style={{ fontSize: '0.625rem' }}>{st.status}</span>
                    </div>
                  )}
                </div>
                <input className="input" type="number" min="0" step="0.01" placeholder="Qty" value={line.quantity}
                  onChange={e => updateLine(idx, { quantity: e.target.value })} style={{ fontSize: '0.875rem' }} />
                <select className="input" value={line.unit} onChange={e => updateLine(idx, { unit: e.target.value })} style={{ fontSize: '0.875rem' }}>
                  <option value="kg">kg</option>
                  <option value="g">g</option>
                  <option value="litre">litre</option>
                  <option value="ml">ml</option>
                  <option value="piece">piece</option>
                </select>
                <button type="button" className="btn btn-sm btn-ghost" style={{ color: 'var(--breach)' }} onClick={() => removeLine(idx)} disabled={lines.length === 1}>✕</button>
              </div>
            );
          })}
        </div>
      </div>

      <button type="button" className="btn btn-amber btn-full btn-lg" disabled={createMut.isPending || !canSubmit} onClick={submit}>
        {createMut.isPending
          ? <><RefreshCw size={16} style={{ animation: 'spin 1s linear infinite' }} /> Placing order…</>
          : <><Truck size={16} /> Place order &amp; update stock</>}
      </button>
    </div>
  );
}

