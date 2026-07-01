import { Router, Request, Response } from 'express';
import { getDb } from '../db/database';
import { logDishPrepared, findChefForProperty } from '../services/posIntegration';
import { refreshAlerts } from '../services/alertService';

const router = Router();

// POST /api/service-logs — log dish prepared (deducts recipe ingredients)
router.post('/', (req: Request, res: Response) => {
  const { propertyId, menuItemId, quantityPrepared, loggedBy, source = 'manual' } = req.body;

  if (!propertyId || !menuItemId || !quantityPrepared || !loggedBy) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  try {
    const result = logDishPrepared(propertyId, menuItemId, quantityPrepared, loggedBy, source);
    refreshAlerts(propertyId);
    res.status(201).json({ serviceLogId: result.serviceLogId, deductions: result.deductions });
  } catch (e) {
    res.status(400).json({ error: String(e) });
  }
});

// GET /api/service-logs/:propertyId
router.get('/:propertyId', (req: Request, res: Response) => {
  const db = getDb();
  const { from, to } = req.query;
  let sql = `
    SELECT sl.id, sl.quantity_prepared, sl.logged_at, sl.source,
           m.name AS menuItemName, m.category, m.selling_price,
           u.name AS loggedByName
    FROM service_logs sl
    JOIN menu_items m ON m.id = sl.menu_item_id
    JOIN users u ON u.id = sl.logged_by
    WHERE sl.property_id = ?
  `;
  const params: string[] = [req.params.propertyId];
  if (from) { sql += ' AND sl.logged_at >= ?'; params.push(from as string); }
  if (to) { sql += ' AND sl.logged_at <= ?'; params.push(to as string); }
  sql += ' ORDER BY sl.logged_at DESC LIMIT 50';
  res.json(db.prepare(sql).all(...params));
});

// POST /api/service-logs/pos-event — legacy POS webhook (by menu item id)
router.post('/pos-event', (req: Request, res: Response) => {
  const { propertyId, menuItemId, quantityPrepared } = req.body;

  if (!propertyId || !menuItemId || !quantityPrepared) {
    return res.status(400).json({ error: 'propertyId, menuItemId, and quantityPrepared are required' });
  }

  const chef = findChefForProperty(propertyId);
  if (!chef) return res.status(400).json({ error: 'No chef found for property' });

  try {
    const result = logDishPrepared(propertyId, menuItemId, quantityPrepared, chef.id, 'pos_event');
    refreshAlerts(propertyId);

    const io = (req as any).io;
    if (io) io.emit('stock_updated', { propertyId, source: 'pos_event' });

    res.status(201).json({ serviceLogId: result.serviceLogId, deductions: result.deductions });
  } catch (e) {
    res.status(400).json({ error: String(e) });
  }
});

export default router;
