import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/database';

const router = Router();

router.get('/', (_req, res) => {
  const db = getDb();
  const properties = db.prepare('SELECT id, name, created_at FROM properties ORDER BY name').all();
  res.json(properties);
});

router.post('/', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Property name is required' });

  const db = getDb();
  const existing = db.prepare('SELECT id, name FROM properties WHERE LOWER(name)=LOWER(?)').get(name) as
    | { id: string; name: string }
    | undefined;
  if (existing) return res.status(409).json({ error: 'A property with this name already exists', id: existing.id, name: existing.name });

  const id = uuidv4();
  db.prepare('INSERT INTO properties (id, name) VALUES (?, ?)').run(id, name);

  const storeId = uuidv4();
  const chefId = uuidv4();
  const managerId = uuidv4();
  db.prepare('INSERT INTO users (id, name, role, property_id) VALUES (?, ?, ?, ?)').run(storeId, `${name} Store`, 'store_keeper', id);
  db.prepare('INSERT INTO users (id, name, role, property_id) VALUES (?, ?, ?, ?)').run(chefId, `${name} Chef`, 'chef', id);
  db.prepare('INSERT INTO users (id, name, role, property_id) VALUES (?, ?, ?, ?)').run(managerId, `${name} Manager`, 'fb_manager', id);

  res.status(201).json({ id, name, created_at: new Date().toISOString() });
});

router.get('/:id', (req, res) => {
  const db = getDb();
  const property = db.prepare('SELECT id, name, created_at FROM properties WHERE id=?').get(req.params.id);
  if (!property) return res.status(404).json({ error: 'Not found' });
  res.json(property);
});

router.get('/:id/users', (req, res) => {
  const db = getDb();
  const users = db.prepare('SELECT id, name, role, property_id FROM users WHERE property_id=? OR property_id IS NULL ORDER BY role').all(req.params.id);
  res.json(users);
});

export default router;
