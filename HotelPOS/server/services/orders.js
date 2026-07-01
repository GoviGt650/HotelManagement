const { getDb } = require('../db');
const { notifyOrderCompleted } = require('./stockroom');

const db = () => getDb();

const now = () => new Date().toISOString();

function getOrderItems(orderId) {
  const items = db().prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at').all(orderId);
  return items.map((item) => ({
    ...item,
    modifiers: db().prepare('SELECT * FROM order_item_modifiers WHERE order_item_id = ?').all(item.id),
  }));
}

function getOrder(orderId) {
  const order = db().prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return null;
  return { ...order, items: getOrderItems(orderId) };
}

function getActiveOrders(outletId) {
  const orders = db().prepare("SELECT * FROM orders WHERE outlet_id = ? AND status != 'closed' ORDER BY created_at DESC").all(outletId);
  return orders.map((o) => ({ ...o, items: getOrderItems(o.id) }));
}

function getTables(outletId) {
  return db().prepare('SELECT * FROM tables WHERE outlet_id = ? ORDER BY number').all(outletId);
}

function getMenu(outletId) {
  const items = db().prepare('SELECT m.*, s.quantity as stock_qty, s.low_threshold FROM menu_items m LEFT JOIN stock_items s ON s.menu_item_id = m.id WHERE m.outlet_id = ? ORDER BY category, name').all(outletId);
  return items.map((item) => ({
    ...item,
    available: item.available && (item.stock_qty === null || item.stock_qty > item.low_threshold),
    modifiers: db().prepare(
      `SELECT mod.* FROM modifiers mod
       JOIN menu_item_modifiers mim ON mim.modifier_id = mod.id
       WHERE mim.menu_item_id = ?`
    ).all(item.id),
  }));
}

function computeBill(orderId, itemIds = null) {
  const order = getOrder(orderId);
  if (!order) return null;

  let items = order.items;
  if (itemIds) {
    items = items.filter((i) => itemIds.includes(i.id));
  }

  let subtotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  const lineItems = [];

  for (const item of items) {
    const menuItem = db().prepare('SELECT * FROM menu_items WHERE id = ?').get(item.menu_item_id);
    const modTotal = item.modifiers.reduce((s, m) => s + m.price_delta, 0);
    const lineSubtotal = (item.unit_price + modTotal) * item.quantity;
    const cgst = (lineSubtotal * (menuItem?.cgst_rate || 2.5)) / 100;
    const sgst = (lineSubtotal * (menuItem?.sgst_rate || 2.5)) / 100;
    subtotal += lineSubtotal;
    cgstTotal += cgst;
    sgstTotal += sgst;
    lineItems.push({
      ...item,
      lineSubtotal,
      cgst,
      sgst,
      cgstRate: menuItem?.cgst_rate || 2.5,
      sgstRate: menuItem?.sgst_rate || 2.5,
    });
  }

  const total = subtotal + cgstTotal + sgstTotal;
  return {
    orderId,
    lineItems,
    subtotal: Math.round(subtotal * 100) / 100,
    cgst: Math.round(cgstTotal * 100) / 100,
    sgst: Math.round(sgstTotal * 100) / 100,
    total: Math.round(total * 100) / 100,
  };
}

function hasKitchenWork(order) {
  return (order.items || []).some((i) => ['sent', 'preparing'].includes(i.status));
}

function bumpOrder(orderId) {
  const order = getOrder(orderId);
  if (!order) return null;

  const bumpedItems = (order.items || []).filter((i) => ['sent', 'preparing'].includes(i.status));

  const ts = now();
  db().prepare("UPDATE order_items SET status = 'ready', updated_at = ? WHERE order_id = ? AND status IN ('sent','preparing')").run(ts, orderId);
  db().prepare('UPDATE orders SET updated_at = ?, version = version + 1 WHERE id = ?').run(ts, orderId);
  const tableStatus = updateTableStatus(order.table_id);

  if (bumpedItems.length > 0) {
    notifyOrderCompleted(order.outlet_id, orderId, bumpedItems).catch((err) => {
      console.error('[stockroom] Background sync error:', err.message);
    });
  }

  return { order: getOrder(orderId), tableStatus, tableId: order.table_id, outletId: order.outlet_id, bumpedItems };
}

function closeAbandonedOrders() {
  const ts = now();
  const empty = db().prepare(`
    SELECT o.id FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    WHERE o.status != 'closed'
    GROUP BY o.id
    HAVING COUNT(oi.id) = 0
  `).all();
  for (const o of empty) {
    db().prepare("UPDATE orders SET status = 'closed', closed_at = ? WHERE id = ?").run(ts, o.id);
  }
  return empty.length;
}

function closeDuplicateOpenOrders() {
  const ts = now();
  const tableIds = db().prepare("SELECT DISTINCT table_id FROM orders WHERE status != 'closed'").all();
  let closed = 0;
  for (const { table_id } of tableIds) {
    const orders = db().prepare(
      "SELECT id FROM orders WHERE table_id = ? AND status != 'closed' ORDER BY created_at DESC"
    ).all(table_id);
    for (let i = 1; i < orders.length; i++) {
      db().prepare("UPDATE orders SET status = 'closed', closed_at = ? WHERE id = ?").run(ts, orders[i].id);
      closed++;
    }
  }
  return closed;
}

function prepareServiceState() {
  const abandoned = closeAbandonedOrders();
  const duplicates = closeDuplicateOpenOrders();
  reconcileAllTableStatuses();
  return { abandoned, duplicates };
}

function resetAllService() {
  const ts = now();
  db().prepare("UPDATE orders SET status = 'closed', closed_at = ?, updated_at = ? WHERE status != 'closed'").run(ts, ts);
  db().prepare("UPDATE tables SET status = 'free'").run();
}

function reconcileAllTableStatuses() {
  const tables = db().prepare('SELECT id FROM tables').all();
  for (const t of tables) {
    updateTableStatus(t.id);
  }
}

function updateTableStatus(tableId) {
  const table = db().prepare('SELECT * FROM tables WHERE id = ?').get(tableId);
  if (!table) return;

  const openOrder = db().prepare("SELECT * FROM orders WHERE table_id = ? AND status != 'closed' ORDER BY created_at DESC LIMIT 1").get(tableId);

  let status = 'free';
  if (openOrder) {
    if (openOrder.fired_at) {
      const allDone = db().prepare("SELECT COUNT(*) as c FROM order_items WHERE order_id = ? AND status NOT IN ('ready','completed','cancelled')").get(openOrder.id);
      status = allDone.c === 0 ? 'ready' : 'kitchen';
    } else {
      status = 'occupied';
    }
  }

  db().prepare('UPDATE tables SET status = ? WHERE id = ?').run(status, tableId);
  return status;
}

function checkStock(menuItemId) {
  const stock = db().prepare('SELECT * FROM stock_items WHERE menu_item_id = ?').get(menuItemId);
  if (!stock) return { available: true };
  const available = stock.quantity > stock.low_threshold;
  if (!available) {
    db().prepare('UPDATE menu_items SET available = 0 WHERE id = ?').run(menuItemId);
  }
  return { available, stock };
}

function decrementStock(menuItemId, qty = 1) {
  const stock = db().prepare('SELECT * FROM stock_items WHERE menu_item_id = ?').get(menuItemId);
  if (stock) {
    const newQty = stock.quantity - qty;
    db().prepare('UPDATE stock_items SET quantity = ? WHERE id = ?').run(newQty, stock.id);
    if (newQty <= stock.low_threshold) {
      db().prepare('UPDATE menu_items SET available = 0 WHERE id = ?').run(menuItemId);
      return { lowStock: true, itemId: menuItemId };
    }
  }
  return { lowStock: false };
}

function reconcileOutletTables(outletId) {
  const tables = db().prepare('SELECT id FROM tables WHERE outlet_id = ?').all(outletId);
  for (const t of tables) {
    updateTableStatus(t.id);
  }
}

function getOutletSnapshot(outletId) {
  reconcileOutletTables(outletId);
  return {
    tables: getTables(outletId),
    orders: getActiveOrders(outletId),
    menu: getMenu(outletId),
    modifiers: db().prepare('SELECT * FROM modifiers').all(),
  };
}

function getManagerSummary(brandId) {
  const properties = db().prepare('SELECT * FROM properties WHERE brand_id = ?').all(brandId);
  const outlets = [];

  for (const prop of properties) {
    const propOutlets = db().prepare('SELECT * FROM outlets WHERE property_id = ?').all(prop.id);
    for (const outlet of propOutlets) {
      const today = new Date().toISOString().split('T')[0];
      const todayOrders = db().prepare("SELECT COUNT(*) as count, COALESCE(SUM(p.amount), 0) as revenue FROM orders o LEFT JOIN payments p ON p.order_id = o.id WHERE o.outlet_id = ? AND date(o.created_at) = ?").get(outlet.id, today);

      const activeTables = db().prepare("SELECT COUNT(*) as c FROM tables WHERE outlet_id = ? AND status != 'free'").get(outlet.id);

      const pendingKitchen = db().prepare("SELECT COUNT(*) as c FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.outlet_id = ? AND oi.status IN ('sent','preparing')").get(outlet.id);

      const topItems = db().prepare(
        `SELECT oi.name, SUM(oi.quantity) as qty FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE o.outlet_id = ? AND date(o.created_at) = ?
         GROUP BY oi.name ORDER BY qty DESC LIMIT 5`
      ).all(outlet.id, today);

      const lastZ = db().prepare('SELECT * FROM z_reports WHERE outlet_id = ? ORDER BY date DESC LIMIT 1').get(outlet.id);

      outlets.push({
        ...outlet,
        propertyName: prop.name,
        city: prop.city,
        stockroomPropertyName: outlet.stockroom_property_name || outlet.name,
        todayOrders: todayOrders.count,
        todayRevenue: todayOrders.revenue,
        activeTables: activeTables.c,
        pendingKitchen: pendingKitchen.c,
        topItems,
        lastZReport: lastZ,
      });
    }
  }

  return { properties, outlets };
}

function getSalesHistory(brandId, fromDate, toDate, outletId = null) {
  const outletFilter = outletId ? ' AND o.outlet_id = ?' : '';
  const baseParams = outletId ? [brandId, fromDate, toDate, outletId] : [brandId, fromDate, toDate];

  const totals = db().prepare(
    `SELECT
       COALESCE(SUM(p.amount), 0) as totalRevenue,
       COUNT(DISTINCT p.order_id) as paidOrders,
       COUNT(DISTINCT p.id) as paymentCount
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN outlets ot ON ot.id = o.outlet_id
     JOIN properties pr ON pr.id = ot.property_id
     WHERE pr.brand_id = ? AND date(p.created_at) >= ? AND date(p.created_at) <= ?${outletFilter}`
  ).get(...baseParams);

  const byMethod = db().prepare(
    `SELECT p.method, COALESCE(SUM(p.amount), 0) as total, COUNT(*) as count
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN outlets ot ON ot.id = o.outlet_id
     JOIN properties pr ON pr.id = ot.property_id
     WHERE pr.brand_id = ? AND date(p.created_at) >= ? AND date(p.created_at) <= ?${outletFilter}
     GROUP BY p.method`
  ).all(...baseParams);

  const topProducts = db().prepare(
    `SELECT oi.name, oi.menu_item_id, SUM(oi.quantity) as quantity,
            SUM(oi.quantity * oi.unit_price) as revenue
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     JOIN outlets ot ON ot.id = o.outlet_id
     JOIN properties pr ON pr.id = ot.property_id
     WHERE pr.brand_id = ? AND date(o.created_at) >= ? AND date(o.created_at) <= ?${outletFilter}
     GROUP BY oi.menu_item_id, oi.name
     ORDER BY quantity DESC, revenue DESC
     LIMIT 15`
  ).all(...baseParams);

  const byOutlet = db().prepare(
    `SELECT ot.id, ot.name, pr.name as propertyName, pr.city,
            COALESCE(SUM(p.amount), 0) as revenue,
            COUNT(DISTINCT p.order_id) as orders
     FROM outlets ot
     JOIN properties pr ON pr.id = ot.property_id
     LEFT JOIN orders o ON o.outlet_id = ot.id
     LEFT JOIN payments p ON p.order_id = o.id AND date(p.created_at) >= ? AND date(p.created_at) <= ?
     WHERE pr.brand_id = ?${outletId ? ' AND ot.id = ?' : ''}
     GROUP BY ot.id
     ORDER BY revenue DESC`
  ).all(outletId ? [fromDate, toDate, brandId, outletId] : [fromDate, toDate, brandId]);

  const dailyBreakdown = db().prepare(
    `SELECT date(p.created_at) as date,
            COALESCE(SUM(p.amount), 0) as revenue,
            COUNT(DISTINCT p.order_id) as orders
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN outlets ot ON ot.id = o.outlet_id
     JOIN properties pr ON pr.id = ot.property_id
     WHERE pr.brand_id = ? AND date(p.created_at) >= ? AND date(p.created_at) <= ?${outletFilter}
     GROUP BY date(p.created_at)
     ORDER BY date ASC`
  ).all(...baseParams);

  return {
    fromDate,
    toDate,
    outletId,
    totals: {
      revenue: totals.totalRevenue,
      paidOrders: totals.paidOrders,
      paymentCount: totals.paymentCount,
    },
    byMethod,
    topProducts,
    byOutlet,
    dailyBreakdown,
  };
}

function adjustOrderItemQuantity(itemId, delta) {
  const item = db().prepare('SELECT * FROM order_items WHERE id = ?').get(itemId);
  if (!item) return { error: 'Item not found' };
  if (item.status !== 'pending') return { error: 'Cannot change items already sent to kitchen' };

  const order = getOrder(item.order_id);
  if (!order || order.status === 'closed') return { error: 'Invalid order' };

  const ts = now();

  if (delta > 0) {
    const stockCheck = checkStock(item.menu_item_id);
    if (!stockCheck.available) return { error: 'Item out of stock', menuItemId: item.menu_item_id };
    db().prepare('UPDATE order_items SET quantity = quantity + ?, updated_at = ? WHERE id = ?').run(delta, ts, itemId);
  } else if (delta < 0) {
    const newQty = item.quantity + delta;
    if (newQty <= 0) {
      db().prepare('DELETE FROM order_item_modifiers WHERE order_item_id = ?').run(itemId);
      db().prepare('DELETE FROM order_items WHERE id = ?').run(itemId);
    } else {
      db().prepare('UPDATE order_items SET quantity = ?, updated_at = ? WHERE id = ?').run(newQty, ts, itemId);
    }
  }

  db().prepare('UPDATE orders SET updated_at = ?, version = version + 1 WHERE id = ?').run(ts, item.order_id);
  return { order: getOrder(item.order_id), removed: item.quantity + delta <= 0 };
}

module.exports = {
  now,
  getOrder,
  getOrderItems,
  getActiveOrders,
  getTables,
  getMenu,
  computeBill,
  updateTableStatus,
  reconcileAllTableStatuses,
  reconcileOutletTables,
  prepareServiceState,
  resetAllService,
  hasKitchenWork,
  bumpOrder,
  checkStock,
  decrementStock,
  getOutletSnapshot,
  getManagerSummary,
  getSalesHistory,
  adjustOrderItemQuantity,
};
