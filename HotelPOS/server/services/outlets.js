const { v4: uuid } = require('uuid');
const { getDb } = require('../db');
const { listStockroomProperties, createStockroomProperty } = require('./stockroom');

const db = () => getDb();

const OUTLET_TYPES = ['restaurant', 'bar', 'cafe'];

function cloneMenu(fromOutletId, toOutletId) {
  const items = db().prepare('SELECT * FROM menu_items WHERE outlet_id = ?').all(fromOutletId);
  for (const item of items) {
    const newId = uuid();
    db().prepare(
      'INSERT INTO menu_items (id, outlet_id, name, price, category, cgst_rate, sgst_rate, available) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(newId, toOutletId, item.name, item.price, item.category, item.cgst_rate, item.sgst_rate, item.available);

    const links = db().prepare('SELECT modifier_id FROM menu_item_modifiers WHERE menu_item_id = ?').all(item.id);
    for (const link of links) {
      db().prepare('INSERT INTO menu_item_modifiers (menu_item_id, modifier_id) VALUES (?, ?)').run(newId, link.modifier_id);
    }
  }
  return items.length;
}

async function createOutlet({
  brandId,
  propertyId,
  name,
  type = 'restaurant',
  tableCount = 8,
  stockroomLink,
  stockroomPropertyId,
  stockroomPropertyName,
  cloneMenuFromOutletId,
}) {
  const trimmedName = String(name || '').trim();
  if (!trimmedName) throw Object.assign(new Error('Outlet name is required'), { status: 400 });
  if (!propertyId) throw Object.assign(new Error('Hotel property is required'), { status: 400 });
  if (!OUTLET_TYPES.includes(type)) throw Object.assign(new Error('Invalid outlet type'), { status: 400 });

  const property = db().prepare('SELECT * FROM properties WHERE id = ? AND brand_id = ?').get(propertyId, brandId);
  if (!property) throw Object.assign(new Error('Property not found'), { status: 404 });

  const duplicate = db().prepare(
    `SELECT o.id FROM outlets o
     JOIN properties p ON p.id = o.property_id
     WHERE p.brand_id = ? AND LOWER(o.name) = LOWER(?)`
  ).get(brandId, trimmedName);
  if (duplicate) throw Object.assign(new Error('An outlet with this name already exists'), { status: 409 });

  let linkedId = stockroomPropertyId || null;
  let linkedName = stockroomPropertyName || null;

  if (stockroomLink === 'new') {
    const newName = String(stockroomPropertyName || trimmedName).trim();
    const created = await createStockroomProperty(newName);
    if (!created.ok) throw Object.assign(new Error(created.error || 'Failed to create StockRoom property'), { status: 502 });
    linkedId = created.id;
    linkedName = created.name;
  } else if (stockroomLink === 'existing') {
    if (!stockroomPropertyId) {
      throw Object.assign(new Error('Select a StockRoom property to attach'), { status: 400 });
    }
    const properties = await listStockroomProperties();
    if (!properties.ok) {
      throw Object.assign(new Error(properties.error || 'Could not reach StockRoom'), { status: 502 });
    }
    const match = properties.items.find((p) => p.id === stockroomPropertyId);
    if (!match) throw Object.assign(new Error('StockRoom property not found'), { status: 404 });
    linkedId = match.id;
    linkedName = match.name;
  } else {
    throw Object.assign(new Error('Choose a StockRoom property to attach (existing or create new)'), { status: 400 });
  }

  const outletId = uuid();
  db().prepare(
    'INSERT INTO outlets (id, property_id, name, type, stockroom_property_id, stockroom_property_name) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(outletId, propertyId, trimmedName, type, linkedId, linkedName);

  const tables = Math.min(Math.max(Number(tableCount) || 8, 1), 50);
  for (let i = 1; i <= tables; i++) {
    db().prepare('INSERT INTO tables (id, outlet_id, number, capacity, status) VALUES (?, ?, ?, ?, ?)').run(
      uuid(), outletId, i, i <= 4 ? 4 : 6, 'free'
    );
  }

  let menuCopied = 0;
  if (cloneMenuFromOutletId) {
    const source = db().prepare('SELECT o.* FROM outlets o JOIN properties p ON p.id = o.property_id WHERE o.id = ? AND p.brand_id = ?').get(
      cloneMenuFromOutletId,
      brandId
    );
    if (source) menuCopied = cloneMenu(cloneMenuFromOutletId, outletId);
  }

  const outlet = db().prepare('SELECT * FROM outlets WHERE id = ?').get(outletId);
  return {
    outlet,
    propertyName: property.name,
    city: property.city,
    menuCopied,
    stockroom: linkedId ? { id: linkedId, name: linkedName } : null,
  };
}

function listOutletsForBrand(brandId) {
  return db().prepare(
    `SELECT o.*, p.name AS property_name, p.city
     FROM outlets o
     JOIN properties p ON p.id = o.property_id
     WHERE p.brand_id = ?
     ORDER BY p.city, o.name`
  ).all(brandId);
}

module.exports = {
  createOutlet,
  listOutletsForBrand,
  OUTLET_TYPES,
};
