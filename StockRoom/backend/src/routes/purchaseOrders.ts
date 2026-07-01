import { Router, Request, Response } from 'express';
import { getDb } from '../db/database';
import { getStockBalance } from '../services/stockLedger';
import { createPurchaseOrder, receivePurchaseOrder, resolvePurchaseManager } from '../services/purchaseOrderService';
import { refreshAlerts } from '../services/alertService';

const router = Router();

// GET /api/purchase-orders/chain — must be before /:id
router.get('/chain', (_req: Request, res: Response) => {
  const db = getDb();

  const properties = db.prepare('SELECT id, name, created_at FROM properties ORDER BY name').all() as {
    id: string;
    name: string;
  }[];

  const stockItems: object[] = [];
  for (const p of properties) {
    const balances = getStockBalance(p.id);
    for (const b of balances) {
      stockItems.push({
        propertyId: p.id,
        propertyName: p.name,
        ingredientId: b.ingredientId,
        name: b.name,
        category: b.category,
        baseUnit: b.baseUnit,
        status: b.status,
        parLevel: b.parLevelBaseUnits,
        displayQuantity: formatChainQty(b.quantityBaseUnits, b.baseUnit),
      });
    }
  }

  const pendingRequests = db.prepare(`
    SELECT pr.id, pr.property_id AS propertyId, p.name AS propertyName,
           pr.ingredient_id AS ingredientId, i.name AS ingredientName,
           pr.requested_quantity_base_units, pr.approved_quantity_base_units,
           pr.display_unit AS unit, i.base_unit, i.vendor_name AS vendorName,
           pr.status, pr.notes, pr.created_at, raiser.name AS raisedByName
    FROM purchase_requests pr
    JOIN properties p ON p.id = pr.property_id
    JOIN ingredients i ON i.id = pr.ingredient_id
    JOIN users raiser ON raiser.id = pr.raised_by
    WHERE pr.status IN ('approved','adjusted')
    ORDER BY pr.created_at DESC
  `).all().map((r: any) => ({
    ...r,
    quantity: r.approved_quantity_base_units ?? r.requested_quantity_base_units,
  }));

  res.json({ properties, stockItems, pendingRequests });
});

// GET /api/purchase-orders?propertyId=... — list POs
router.get('/', (req: Request, res: Response) => {
  const db = getDb();
  const { propertyId } = req.query;
  let sql = `
    SELECT po.id, po.status, po.created_at, po.property_id,
      u.name AS createdByName, p.name AS propertyName,
      COUNT(poi.id) AS itemCount,
      SUM(poi.quantity_ordered_base_units * COALESCE(i.vendor_price_per_base_unit, 0)) AS estimatedValue
    FROM purchase_orders po
    JOIN users u ON u.id = po.created_by
    JOIN properties p ON p.id = po.property_id
    LEFT JOIN purchase_order_items poi ON poi.po_id = po.id
    LEFT JOIN ingredients i ON i.id = poi.ingredient_id
    WHERE 1=1
  `;
  const params: string[] = [];
  if (propertyId) { sql += ' AND po.property_id=?'; params.push(propertyId as string); }
  sql += ' GROUP BY po.id ORDER BY po.created_at DESC';
  res.json(db.prepare(sql).all(...params));
});

// POST /api/purchase-orders — create PO (from requests and/or direct items) and receive into stock
router.post('/', (req: Request, res: Response) => {
  const { propertyId, requestIds, items, receiveImmediately, vendorName, notes } = req.body;

  if (!propertyId) {
    return res.status(400).json({ error: 'propertyId is required' });
  }

  try {
    const result = createPurchaseOrder({
      propertyId,
      requestIds,
      items,
      receiveImmediately: receiveImmediately !== false,
      vendorName,
      notes,
    });

    const io = (req as any).io;
    if (io) {
      io.emit('stock_updated', { propertyId, source: 'purchase_order' });
    }

    res.status(201).json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(400).json({ error: message });
  }
});

// POST /api/purchase-orders/:id/receive — receive a pending PO into stock
router.post('/:id/receive', (req: Request, res: Response) => {
  const { propertyId, notes } = req.body;
  if (!propertyId) return res.status(400).json({ error: 'propertyId is required' });

  try {
    const recordedBy = resolvePurchaseManager(propertyId);
    const result = receivePurchaseOrder(req.params.id, propertyId, recordedBy, notes);
    refreshAlerts(propertyId);

    const io = (req as any).io;
    if (io) io.emit('stock_updated', { propertyId, source: 'purchase_order' });

    res.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(400).json({ error: message });
  }
});

// GET /api/purchase-orders/:id
router.get('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const po = db.prepare(`
    SELECT po.*, p.name AS propertyName, u.name AS createdByName
    FROM purchase_orders po
    JOIN properties p ON p.id = po.property_id
    JOIN users u ON u.id = po.created_by
    WHERE po.id=?
  `).get(req.params.id);
  if (!po) return res.status(404).json({ error: 'Not found' });

  const items = db.prepare(`
    SELECT poi.*, i.name AS ingredientName, i.base_unit, i.vendor_name
    FROM purchase_order_items poi
    JOIN ingredients i ON i.id = poi.ingredient_id
    WHERE poi.po_id=?
  `).all(req.params.id);

  res.json({ ...po, items });
});

export default router;

function formatChainQty(qty: number, baseUnit: string): string {
  if (baseUnit === 'g') return qty >= 1000 ? `${(qty / 1000).toFixed(2)} kg` : `${qty.toFixed(0)} g`;
  if (baseUnit === 'ml') return qty >= 1000 ? `${(qty / 1000).toFixed(2)} L` : `${qty.toFixed(0)} ml`;
  return `${qty} ${baseUnit}`;
}
