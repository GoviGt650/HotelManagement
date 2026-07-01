const { v4: uuid } = require('uuid');
const { getDb } = require('../db');
const { syncMenuItemToStockroom, removeMenuItemFromStockroom } = require('./stockroom');

const db = () => getDb();

function assertOutletInBrand(outletId, brandId) {
  const row = db().prepare(
    `SELECT o.* FROM outlets o
     JOIN properties p ON p.id = o.property_id
     WHERE o.id = ? AND p.brand_id = ?`
  ).get(outletId, brandId);
  if (!row) throw Object.assign(new Error('Outlet not found'), { status: 404 });
  return row;
}

async function addMenuItem(outletId, brandId, { name, price, category, cgstRate, sgstRate, syncStockroom = true }) {
  assertOutletInBrand(outletId, brandId);

  const trimmedName = String(name || '').trim();
  if (!trimmedName) throw Object.assign(new Error('Item name is required'), { status: 400 });

  const unitPrice = Number(price);
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw Object.assign(new Error('Price must be greater than 0'), { status: 400 });
  }

  const cat = String(category || 'Mains').trim() || 'Mains';
  const cgst = Number(cgstRate ?? 2.5);
  const sgst = Number(sgstRate ?? 2.5);

  const duplicate = db().prepare(
    'SELECT id FROM menu_items WHERE outlet_id = ? AND LOWER(name) = LOWER(?)'
  ).get(outletId, trimmedName);
  if (duplicate) throw Object.assign(new Error('A menu item with this name already exists at this outlet'), { status: 409 });

  const id = uuid();
  db().prepare(
    'INSERT INTO menu_items (id, outlet_id, name, price, category, cgst_rate, sgst_rate, available) VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
  ).run(id, outletId, trimmedName, unitPrice, cat, cgst, sgst);

  const item = db().prepare('SELECT * FROM menu_items WHERE id = ?').get(id);

  let stockroom = { skipped: true };
  if (syncStockroom) {
    stockroom = await syncMenuItemToStockroom(outletId, {
      name: trimmedName,
      category: cat,
      price: unitPrice,
    });
  }

  return { item, stockroom };
}

function deleteMenuItem(outletId, brandId, itemId) {
  assertOutletInBrand(outletId, brandId);

  const item = db().prepare('SELECT * FROM menu_items WHERE id = ? AND outlet_id = ?').get(itemId, outletId);
  if (!item) throw Object.assign(new Error('Menu item not found'), { status: 404 });

  const inActiveOrder = db().prepare(
    `SELECT oi.id FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE oi.menu_item_id = ? AND oi.status NOT IN ('cancelled', 'completed')
     LIMIT 1`
  ).get(itemId);

  if (inActiveOrder) {
    db().prepare('UPDATE menu_items SET available = 0 WHERE id = ?').run(itemId);
    return { item: { ...item, available: 0 }, unavailable: true };
  }

  db().prepare('DELETE FROM menu_item_modifiers WHERE menu_item_id = ?').run(itemId);
  db().prepare('DELETE FROM stock_items WHERE menu_item_id = ?').run(itemId);
  db().prepare('DELETE FROM menu_items WHERE id = ?').run(itemId);

  removeMenuItemFromStockroom(outletId, item.name).catch(() => {});

  return { removed: true, id: itemId, name: item.name };
}

module.exports = {
  addMenuItem,
  deleteMenuItem,
};
