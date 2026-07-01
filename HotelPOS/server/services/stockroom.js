const { getDb } = require('../db');
const config = require('../config/stockroom');

const db = () => getDb();

/** StockRoom property name — uses explicit link on outlet, else legacy config, else outlet name. */
function resolveStockroomPropertyName(outletId) {
  const row = db().prepare('SELECT name, stockroom_property_name FROM outlets WHERE id = ?').get(outletId);
  if (!row) return null;
  if (row.stockroom_property_name) return row.stockroom_property_name;
  return config.outletNames[row.name] || row.name;
}

async function listStockroomProperties() {
  if (!config.enabled) return { ok: false, error: 'StockRoom integration is disabled', items: [] };
  try {
    const res = await fetch(`${config.url}/api/properties`);
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || `StockRoom HTTP ${res.status}`, items: [] };
    return { ok: true, items: Array.isArray(data) ? data : [] };
  } catch (err) {
    return {
      ok: false,
      error: `Cannot reach StockRoom at ${config.url}. Start StockRoom backend on port 3002.`,
      items: [],
    };
  }
}

async function createStockroomProperty(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return { ok: false, error: 'Property name is required' };
  if (!config.enabled) return { ok: false, error: 'StockRoom integration is disabled' };

  try {
    const res = await fetch(`${config.url}/api/properties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: trimmed }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || `StockRoom HTTP ${res.status}` };
    return { ok: true, id: data.id, name: data.name };
  } catch (err) {
    return { ok: false, error: `Cannot reach StockRoom: ${err.message}` };
  }
}

function getOutletStockroomLink(outletId) {
  return db().prepare('SELECT stockroom_property_id, stockroom_property_name, name FROM outlets WHERE id = ?').get(outletId);
}

async function resolveStockroomPropertyId(outletId) {
  const link = getOutletStockroomLink(outletId);
  if (!link) return null;
  if (link.stockroom_property_id) return link.stockroom_property_id;

  const targetName = link.stockroom_property_name || link.name;
  if (!targetName) return null;

  const props = await listStockroomProperties();
  if (!props.ok) return null;
  const match = props.items.find((p) => p.name.toLowerCase() === targetName.toLowerCase());
  if (match?.id) {
    db().prepare('UPDATE outlets SET stockroom_property_id = ? WHERE id = ?').run(match.id, outletId);
    return match.id;
  }
  return null;
}

async function syncMenuItemToStockroom(outletId, { name, category, price }) {
  const propertyId = await resolveStockroomPropertyId(outletId);
  if (!propertyId) return { skipped: true, reason: 'no_stockroom_link' };

  try {
    const res = await fetch(`${config.url}/api/recipes/${propertyId}/menu-items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, category, sellingPrice: price }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || `StockRoom HTTP ${res.status}` };
    return { ok: true, ...data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function removeMenuItemFromStockroom(outletId, name) {
  const propertyId = await resolveStockroomPropertyId(outletId);
  if (!propertyId || !name) return { skipped: true };

  try {
    await fetch(`${config.url}/api/recipes/${propertyId}/menu-items`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  } catch {
    /* best-effort */
  }
}

function resolveItemName(name) {
  return config.menuItemAliases[name] || name;
}

async function checkIngredientStock(outletId, itemName, quantity = 1) {
  if (!config.enabled) return { available: true, skipped: true };

  const propertyName = resolveStockroomPropertyName(outletId);
  if (!propertyName) return { available: true, skipped: true };

  try {
    const res = await fetch(`${config.url}/api/pos/check-availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        propertyName,
        menuItemName: resolveItemName(itemName),
        quantity: Number(quantity) || 1,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      return {
        available: false,
        message: data.error || 'Could not verify ingredient stock',
      };
    }
    return data;
  } catch (err) {
    console.error('[stockroom] Stock check failed — is StockRoom running on', config.url, '?', err.message);
    return {
      available: false,
      message: 'Cannot verify stock — StockRoom is not running. Start StockRoom backend on port 3002.',
    };
  }
}

/**
 * POS menu stock (demo) + StockRoom recipe ingredients.
 * Returns { ok: true } or { ok: false, error, noStock?, shortages? }.
 */
async function ensureCanOrderItem(outletId, menuItem, quantity, checkPosStock) {
  const posStock = checkPosStock(menuItem.id);
  if (!posStock.available) {
    return { ok: false, error: 'Item out of stock', menuItemId: menuItem.id, noStock: true };
  }

  const ingredient = await checkIngredientStock(outletId, menuItem.name, quantity);
  if (ingredient.skipped) return { ok: true };

  if (!ingredient.available) {
    return {
      ok: false,
      error: ingredient.message || `Not enough stock for ${menuItem.name}`,
      noStock: true,
      shortages: ingredient.shortages,
      menuItemId: menuItem.id,
    };
  }

  return { ok: true };
}

async function notifyOrderCompleted(outletId, orderId, items) {
  if (!config.enabled || !items?.length) return { skipped: true };

  const propertyName = resolveStockroomPropertyName(outletId);
  if (!propertyName) {
    console.warn(`[stockroom] No outlet found for ${outletId}`);
    return { skipped: true, reason: 'no_outlet' };
  }

  const payload = {
    propertyName,
    posOrderId: orderId,
    items: items.map((item) => ({
      name: resolveItemName(item.name),
      quantity: item.quantity,
    })),
  };

  try {
    const res = await fetch(`${config.url}/api/pos/order-completed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      console.error('[stockroom] Sync failed:', data.error || res.status);
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }

    if (data.prepared?.length) {
      console.log(
        `[stockroom] ${propertyName}: deducted ingredients for ${data.prepared.length} dish(es) — order ${orderId}`
      );
    }
    if (data.skipped?.length) {
      console.warn('[stockroom] Skipped items:', data.skipped.map((s) => `${s.name}: ${s.reason}`).join(', '));
    }

    return { ok: true, ...data };
  } catch (err) {
    console.error('[stockroom] Unreachable — is StockRoom running on', config.url, '?', err.message);
    return { ok: false, error: err.message };
  }
}

module.exports = {
  notifyOrderCompleted,
  resolveStockroomPropertyName,
  checkIngredientStock,
  ensureCanOrderItem,
  listStockroomProperties,
  createStockroomProperty,
  syncMenuItemToStockroom,
  removeMenuItemFromStockroom,
};
