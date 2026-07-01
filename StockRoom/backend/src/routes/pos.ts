import { Router, Request, Response } from 'express';
import { getDb } from '../db/database';
import {
  processPosOrderCompleted,
  logDishPrepared,
  findChefForProperty,
  findMenuItemByName,
  checkDishAvailability,
  resolvePropertyId,
} from '../services/posIntegration';
import { refreshAlerts } from '../services/alertService';

const router = Router();

function resolveProperty(req: Request, res: Response): string | null {
  const { propertyId, propertyName } = req.body;
  if (propertyId) return propertyId as string;
  if (!propertyName) {
    res.status(400).json({ error: 'propertyId or propertyName is required' });
    return null;
  }
  const id = resolvePropertyId(propertyName as string);
  if (!id) {
    res.status(404).json({ error: `Property not found: ${propertyName}` });
    return null;
  }
  return id;
}

// POST /api/pos/check-availability — HotelPOS checks recipe ingredients before taking order
router.post('/check-availability', (req: Request, res: Response) => {
  const { menuItemName, quantity = 1 } = req.body;
  const resolvedPropertyId = resolveProperty(req, res);
  if (!resolvedPropertyId) return;

  if (!menuItemName) {
    return res.status(400).json({ error: 'menuItemName is required' });
  }

  try {
    const result = checkDishAvailability(resolvedPropertyId, menuItemName, Number(quantity));
    res.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(400).json({ error: message });
  }
});

// POST /api/pos/order-completed — HotelPOS webhook when kitchen bumps an order
router.post('/order-completed', (req: Request, res: Response) => {
  const { propertyId, propertyName, posOrderId, items } = req.body;

  if ((!propertyId && !propertyName) || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'propertyId or propertyName and items[] are required' });
  }

  try {
    const db = getDb();
    let resolvedPropertyId = propertyId as string | undefined;

    if (!resolvedPropertyId && propertyName) {
      const row = db.prepare('SELECT id FROM properties WHERE LOWER(name)=LOWER(?)').get(propertyName) as
        | { id: string }
        | undefined;
      if (!row) return res.status(404).json({ error: `Property not found: ${propertyName}` });
      resolvedPropertyId = row.id;
    }

    const result = processPosOrderCompleted(resolvedPropertyId!, items, posOrderId);
    const io = (req as any).io;
    if (io && result.prepared.length > 0) {
      io.emit('stock_updated', { propertyId: resolvedPropertyId, source: 'pos_event' });
    }

    res.status(201).json(result);
  } catch (e) {
    res.status(400).json({ error: String(e) });
  }
});

// POST /api/pos/dish-prepared — single dish from POS (by id or name)
router.post('/dish-prepared', (req: Request, res: Response) => {
  const { propertyId, propertyName, menuItemId, menuItemName, quantityPrepared, posOrderId } = req.body;

  if ((!propertyId && !propertyName) || (!menuItemId && !menuItemName) || !quantityPrepared) {
    return res.status(400).json({ error: 'propertyId/propertyName, menuItemId/menuItemName, and quantityPrepared are required' });
  }

  try {
    const db = getDb();
    let resolvedPropertyId = propertyId as string | undefined;

    if (!resolvedPropertyId && propertyName) {
      const row = db.prepare('SELECT id FROM properties WHERE LOWER(name)=LOWER(?)').get(propertyName) as
        | { id: string }
        | undefined;
      if (!row) return res.status(404).json({ error: `Property not found: ${propertyName}` });
      resolvedPropertyId = row.id;
    }

    const chef = findChefForProperty(resolvedPropertyId!);
    if (!chef) return res.status(400).json({ error: 'No chef found for property' });

    let resolvedMenuItemId = menuItemId as string | undefined;
    if (!resolvedMenuItemId && menuItemName) {
      const row = findMenuItemByName(resolvedPropertyId!, menuItemName);
      if (!row) return res.status(404).json({ error: `Menu item not found: ${menuItemName}` });
      resolvedMenuItemId = row.id;
    }

    const result = logDishPrepared(resolvedPropertyId!, resolvedMenuItemId!, quantityPrepared, chef.id, 'pos_event');
    refreshAlerts(resolvedPropertyId!);

    const io = (req as any).io;
    if (io) io.emit('stock_updated', { propertyId: resolvedPropertyId, source: 'pos_event' });

    res.status(201).json({ ...result, posOrderId });
  } catch (e) {
    res.status(400).json({ error: String(e) });
  }
});

export default router;
