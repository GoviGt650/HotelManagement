import { Router, Request, Response } from 'express';
import { getDb } from '../db/database';
import { v4 as uuidv4 } from 'uuid';

const router = Router();

router.get('/:propertyId', (req: Request, res: Response) => {
  const db = getDb();
  const recipes = db.prepare(`
    SELECT r.id, r.name, r.category,
      COUNT(ri.id) AS ingredientCount
    FROM recipes r
    LEFT JOIN recipe_ingredients ri ON ri.recipe_id = r.id
    WHERE r.property_id = ?
    GROUP BY r.id
    ORDER BY r.category, r.name
  `).all(req.params.propertyId);
  res.json(recipes);
});

router.get('/:propertyId/:id', (req: Request, res: Response) => {
  const db = getDb();
  const recipe = db.prepare('SELECT * FROM recipes WHERE id=? AND property_id=?').get(req.params.id, req.params.propertyId);
  if (!recipe) return res.status(404).json({ error: 'Not found' });

  const ingredients = db.prepare(`
    SELECT ri.id, ri.quantity_base_units, i.id AS ingredientId, i.name, i.base_unit, i.category,
      COALESCE(SUM(st.quantity_base_units), 0) AS currentStock
    FROM recipe_ingredients ri
    JOIN ingredients i ON i.id = ri.ingredient_id
    LEFT JOIN stock_transactions st ON st.ingredient_id = i.id AND st.property_id = ?
    WHERE ri.recipe_id = ?
    GROUP BY ri.id
  `).all(req.params.propertyId, req.params.id);

  res.json({ ...recipe, ingredients });
});

// GET /api/recipes/:propertyId/menu-items/list
router.get('/:propertyId/menu-items/list', (req: Request, res: Response) => {
  const db = getDb();
  const items = db.prepare(`
    SELECT m.id, m.name, m.category, m.selling_price, m.recipe_id, r.name AS recipeName
    FROM menu_items m
    LEFT JOIN recipes r ON r.id = m.recipe_id
    WHERE m.property_id = ?
    ORDER BY m.category, m.name
  `).all(req.params.propertyId);
  res.json(items);
});

// POST /api/recipes/:propertyId/menu-items — register POS menu item (no recipe yet)
router.post('/:propertyId/menu-items', (req: Request, res: Response) => {
  const db = getDb();
  const propertyId = req.params.propertyId;
  const property = db.prepare('SELECT id FROM properties WHERE id=?').get(propertyId);
  if (!property) return res.status(404).json({ error: 'Property not found' });

  const name = String(req.body?.name || '').trim();
  const category = String(req.body?.category || 'Mains').trim() || 'Mains';
  const sellingPrice = Number(req.body?.sellingPrice ?? req.body?.price ?? 0);

  if (!name) return res.status(400).json({ error: 'Item name is required' });

  const existing = db.prepare(
    'SELECT id FROM menu_items WHERE property_id=? AND LOWER(name)=LOWER(?)'
  ).get(propertyId, name) as { id: string } | undefined;
  if (existing) {
    return res.status(200).json({ id: existing.id, name, category, sellingPrice, existing: true });
  }

  const id = uuidv4();
  db.prepare(
    'INSERT INTO menu_items (id, property_id, name, category, selling_price) VALUES (?, ?, ?, ?, ?)'
  ).run(id, propertyId, name, category, sellingPrice || null);

  res.status(201).json({ id, name, category, sellingPrice, existing: false });
});

// DELETE /api/recipes/:propertyId/menu-items — remove untracked menu item by name
router.delete('/:propertyId/menu-items', (req: Request, res: Response) => {
  const db = getDb();
  const propertyId = req.params.propertyId;
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Item name is required' });

  const item = db.prepare(
    'SELECT id, recipe_id FROM menu_items WHERE property_id=? AND LOWER(name)=LOWER(?)'
  ).get(propertyId, name) as { id: string; recipe_id: string | null } | undefined;
  if (!item) return res.status(404).json({ error: 'Menu item not found' });

  const inService = db.prepare('SELECT id FROM service_logs WHERE menu_item_id=? LIMIT 1').get(item.id);
  if (inService || item.recipe_id) {
    return res.status(409).json({ error: 'Cannot remove — item has recipe or service history' });
  }

  db.prepare('DELETE FROM menu_items WHERE id=?').run(item.id);
  res.json({ ok: true, name });
});

export default router;
