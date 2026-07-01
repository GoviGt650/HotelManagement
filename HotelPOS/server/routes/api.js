const express = require('express');
const { v4: uuid } = require('uuid');
const { getDb } = require('../db');
const { attachUser, requireAuth, requireOutletAccess } = require('../middleware/auth');

const db = () => getDb();
const {
  now,
  getOrder,
  getActiveOrders,
  getTables,
  getMenu,
  computeBill,
  updateTableStatus,
  reconcileAllTableStatuses,
  bumpOrder,
  checkStock,
  decrementStock,
  getOutletSnapshot,
  getManagerSummary,
  getSalesHistory,
  adjustOrderItemQuantity,
} = require('../services/orders');
const { ensureCanOrderItem, listStockroomProperties } = require('../services/stockroom');
const { createOutlet, listOutletsForBrand } = require('../services/outlets');
const { addMenuItem, deleteMenuItem } = require('../services/menu');

function createRoutes(broadcast) {
  const router = express.Router();
  router.use(attachUser);

  router.get('/bootstrap', (_req, res) => {
    const brand = db().prepare('SELECT * FROM brands LIMIT 1').get();
    const properties = db().prepare('SELECT * FROM properties WHERE brand_id = ?').all(brand.id);
    const outlets = [];
    for (const p of properties) {
      outlets.push(...db().prepare('SELECT * FROM outlets WHERE property_id = ?').all(p.id));
    }
    res.json({ brand, properties, outlets });
  });

  router.get('/brands/:brandId/summary', requireAuth('manager', 'admin'), (req, res) => {
    if (req.params.brandId !== req.user.brandId) return res.status(403).json({ error: 'Not authorized' });
    res.json(getManagerSummary(req.params.brandId));
  });

  router.get('/stockroom/properties', requireAuth('manager', 'admin'), async (_req, res) => {
    const result = await listStockroomProperties();
    if (result.ok && result.items?.length) {
      const outlets = db().prepare(
        'SELECT id, name, stockroom_property_name FROM outlets WHERE stockroom_property_id IS NULL'
      ).all();
      for (const o of outlets) {
        const target = (o.stockroom_property_name || o.name).toLowerCase();
        const match = result.items.find((p) => p.name.toLowerCase() === target);
        if (match) {
          db().prepare(
            'UPDATE outlets SET stockroom_property_id = ?, stockroom_property_name = ? WHERE id = ?'
          ).run(match.id, match.name, o.id);
        }
      }
    }
    res.json({
      properties: result.items || [],
      error: result.ok ? null : result.error,
      reachable: result.ok,
    });
  });

  router.get('/brands/:brandId/outlets', requireAuth('manager', 'admin'), (req, res) => {
    if (req.params.brandId !== req.user.brandId) return res.status(403).json({ error: 'Not authorized' });
    res.json(listOutletsForBrand(req.params.brandId));
  });

  router.post('/brands/:brandId/outlets', requireAuth('manager', 'admin'), async (req, res) => {
    if (req.params.brandId !== req.user.brandId) return res.status(403).json({ error: 'Not authorized' });
    try {
      const result = await createOutlet({ brandId: req.params.brandId, ...req.body });
      res.status(201).json(result);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to create outlet' });
    }
  });

  router.get('/brands/:brandId/sales-history', requireAuth('manager', 'admin'), (req, res) => {
    if (req.params.brandId !== req.user.brandId) return res.status(403).json({ error: 'Not authorized' });
    const fromDate = req.query.from || new Date().toISOString().split('T')[0];
    const toDate = req.query.to || fromDate;
    const outletId = req.query.outletId || null;
    if (fromDate > toDate) return res.status(400).json({ error: 'Start date must be before end date' });
    res.json(getSalesHistory(req.params.brandId, fromDate, toDate, outletId));
  });

  router.get('/outlets/:outletId/snapshot', requireAuth('waiter', 'kds', 'cashier', 'manager', 'admin'), requireOutletAccess, (req, res) => {
    res.json(getOutletSnapshot(req.params.outletId));
  });

  router.get('/outlets/:outletId/tables', requireAuth('waiter', 'kds', 'cashier', 'manager', 'admin'), requireOutletAccess, (req, res) => {
    res.json(getTables(req.params.outletId));
  });

  router.get('/outlets/:outletId/menu', requireAuth('waiter', 'kds', 'cashier', 'manager', 'admin'), requireOutletAccess, (req, res) => {
    res.json(getMenu(req.params.outletId));
  });

  router.post('/outlets/:outletId/menu/items', requireAuth('manager', 'admin'), requireOutletAccess, async (req, res) => {
    try {
      const result = await addMenuItem(req.params.outletId, req.user.brandId, req.body);
      res.status(201).json(result);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to add menu item' });
    }
  });

  router.delete('/outlets/:outletId/menu/items/:itemId', requireAuth('manager', 'admin'), requireOutletAccess, (req, res) => {
    try {
      const result = deleteMenuItem(req.params.outletId, req.user.brandId, req.params.itemId);
      res.json(result);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to remove menu item' });
    }
  });

  router.get('/outlets/:outletId/orders', requireAuth('waiter', 'kds', 'cashier', 'manager', 'admin'), requireOutletAccess, (req, res) => {
    res.json(getActiveOrders(req.params.outletId));
  });

  router.get('/orders/:orderId', requireAuth('waiter', 'kds', 'cashier', 'manager', 'admin'), (req, res) => {
    const order = getOrder(req.params.orderId);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  });

  router.get('/orders/:orderId/bill', requireAuth('cashier', 'manager', 'admin'), (req, res) => {
    const itemIds = req.query.items ? req.query.items.split(',') : null;
    const bill = computeBill(req.params.orderId, itemIds);
    if (!bill) return res.status(404).json({ error: 'Order not found' });
    res.json(bill);
  });

  router.post('/outlets/:outletId/tables/:tableId/open', requireAuth('waiter', 'admin'), requireOutletAccess, (req, res) => {
    const { outletId, tableId } = req.params;
    const table = db().prepare('SELECT * FROM tables WHERE id = ? AND outlet_id = ?').get(tableId, outletId);
    if (!table) return res.status(404).json({ error: 'Table not found' });

    const openOrder = db().prepare("SELECT * FROM orders WHERE table_id = ? AND status != 'closed' LIMIT 1").get(tableId);
    if (openOrder) {
      return res.status(400).json({ error: 'Table already has an open order', orderId: openOrder.id });
    }

    updateTableStatus(tableId);

    const orderId = uuid();
    const ts = now();
    db().prepare(
      'INSERT INTO orders (id, outlet_id, table_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(orderId, outletId, tableId, 'open', ts, ts);
    db().prepare("UPDATE tables SET status = 'occupied' WHERE id = ?").run(tableId);

    const order = getOrder(orderId);
    broadcast(outletId, 'order:created', order);
    broadcast(outletId, 'table:updated', { id: tableId, status: 'occupied' });
    res.json(order);
  });

  router.post('/orders/:orderId/items', requireAuth('waiter', 'admin'), async (req, res) => {
    const { menuItemId, quantity = 1, modifierIds = [], notes, clientTimestamp } = req.body;
    const order = getOrder(req.params.orderId);
    if (!order || order.status === 'closed') return res.status(400).json({ error: 'Invalid order' });

    const menuItem = db().prepare('SELECT * FROM menu_items WHERE id = ?').get(menuItemId);
    if (!menuItem) return res.status(404).json({ error: 'Menu item not found' });

    const stockGate = await ensureCanOrderItem(order.outlet_id, menuItem, quantity, checkStock);
    if (!stockGate.ok) {
      return res.status(400).json({
        error: stockGate.error,
        noStock: stockGate.noStock,
        menuItemId: stockGate.menuItemId,
        shortages: stockGate.shortages,
      });
    }

    const itemId = uuid();
    const ts = now();
    db().prepare(
      'INSERT INTO order_items (id, order_id, menu_item_id, name, quantity, unit_price, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(itemId, order.id, menuItemId, menuItem.name, quantity, menuItem.price, 'pending', notes || null, ts, ts);

    for (const modId of modifierIds) {
      const mod = db().prepare('SELECT * FROM modifiers WHERE id = ?').get(modId);
      if (mod) {
        db().prepare(
          'INSERT INTO order_item_modifiers (order_item_id, modifier_id, name, price_delta) VALUES (?, ?, ?, ?)'
        ).run(itemId, modId, mod.name, mod.price_delta);
      }
    }

    db().prepare('UPDATE orders SET updated_at = ?, version = version + 1 WHERE id = ?').run(ts, order.id);
    const updated = getOrder(order.id);
    broadcast(order.outlet_id, 'order:updated', updated);
    res.json(updated);
  });

  router.patch('/order-items/:itemId/quantity', requireAuth('waiter', 'admin'), async (req, res) => {
    const delta = Number(req.body.delta);
    if (!delta || !Number.isInteger(delta)) {
      return res.status(400).json({ error: 'delta must be a non-zero integer (+1 or -1)' });
    }

    if (delta > 0) {
      const item = db().prepare('SELECT * FROM order_items WHERE id = ?').get(req.params.itemId);
      if (!item) return res.status(404).json({ error: 'Item not found' });
      if (item.status !== 'pending') return res.status(400).json({ error: 'Cannot change items already sent to kitchen' });

      const order = getOrder(item.order_id);
      if (!order || order.status === 'closed') return res.status(400).json({ error: 'Invalid order' });

      const menuItem = db().prepare('SELECT * FROM menu_items WHERE id = ?').get(item.menu_item_id);
      const stockGate = await ensureCanOrderItem(order.outlet_id, menuItem, delta, checkStock);
      if (!stockGate.ok) {
        return res.status(400).json({
          error: stockGate.error,
          noStock: stockGate.noStock,
          menuItemId: stockGate.menuItemId,
          shortages: stockGate.shortages,
        });
      }
    }

    const result = adjustOrderItemQuantity(req.params.itemId, delta);
    if (result.error) return res.status(400).json(result);

    broadcast(result.order.outlet_id, 'order:updated', result.order);
    res.json(result.order);
  });

  router.post('/orders/:orderId/fire', requireAuth('waiter', 'admin'), (req, res) => {
    const order = getOrder(req.params.orderId);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const ts = now();
    db().prepare('UPDATE orders SET fired_at = ?, updated_at = ?, version = version + 1 WHERE id = ?').run(ts, ts, order.id);
    db().prepare("UPDATE order_items SET status = 'sent', updated_at = ? WHERE order_id = ? AND status = 'pending'").run(ts, order.id);

    for (const item of order.items) {
      decrementStock(item.menu_item_id, item.quantity);
    }

    const tableStatus = updateTableStatus(order.table_id);
    const updated = getOrder(order.id);
    broadcast(order.outlet_id, 'order:fired', updated);
    broadcast(order.outlet_id, 'table:updated', { id: order.table_id, status: tableStatus });
    res.json(updated);
  });

  router.patch('/order-items/:itemId/status', requireAuth('kds', 'admin'), (req, res) => {
    const { status } = req.body;
    const valid = ['sent', 'preparing', 'ready', 'completed'];
    if (!valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });

    const item = db().prepare('SELECT * FROM order_items WHERE id = ?').get(req.params.itemId);
    if (!item) return res.status(404).json({ error: 'Item not found' });

    const ts = now();
    const wasKitchenItem = ['sent', 'preparing'].includes(item.status);
    db().prepare('UPDATE order_items SET status = ?, updated_at = ? WHERE id = ?').run(status, ts, item.id);

    const order = getOrder(item.order_id);
    db().prepare('UPDATE orders SET updated_at = ?, version = version + 1 WHERE id = ?').run(ts, order.id);
    const tableStatus = updateTableStatus(order.table_id);

    if (wasKitchenItem && status === 'ready') {
      notifyOrderCompleted(order.outlet_id, order.id, [item]).catch((err) => {
        console.error('[stockroom] Background sync error:', err.message);
      });
    }

    const updated = getOrder(order.id);
    broadcast(order.outlet_id, 'order:updated', updated);
    broadcast(order.outlet_id, 'table:updated', { id: order.table_id, status: tableStatus });
    broadcast(order.outlet_id, 'item:status', { orderId: order.id, itemId: item.id, status });
    res.json(updated);
  });

  router.post('/orders/:orderId/bump-all', requireAuth('kds', 'admin'), (req, res) => {
    const result = bumpOrder(req.params.orderId);
    if (!result) return res.status(404).json({ error: 'Order not found' });

    broadcast(result.outletId, 'order:updated', result.order);
    broadcast(result.outletId, 'order:bumped', { orderId: result.order.id, tableId: result.tableId });
    broadcast(result.outletId, 'table:updated', { id: result.tableId, status: result.tableStatus });
    res.json(result.order);
  });

  router.post('/orders/:orderId/pay', requireAuth('cashier', 'admin'), (req, res) => {
    const { payments, discount = 0, discountApproved = false, finalize = true } = req.body;
    const order = getOrder(req.params.orderId);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (discount > 0 && !discountApproved) {
      return res.status(403).json({ error: 'Discount requires manager approval', requiresApproval: true });
    }

    const bill = computeBill(order.id);
    const ts = now();
    const totalDue = Math.round((bill.total - discount) * 100) / 100;

    for (const p of payments) {
      db().prepare(
        'INSERT INTO payments (id, order_id, outlet_id, amount, method, split_group, guest_label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(uuid(), order.id, order.outlet_id, p.amount, p.method, p.splitGroup || 1, p.guestLabel || null, ts);
    }

    const paid = db().prepare('SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE order_id = ?').get(order.id);
    const fullyPaid = paid.total >= totalDue - 0.01;

    if (fullyPaid && finalize) {
      db().prepare("UPDATE orders SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?").run(ts, ts, order.id);
      db().prepare("UPDATE tables SET status = 'free' WHERE id = ?").run(order.table_id);
      broadcast(order.outlet_id, 'order:closed', { orderId: order.id, tableId: order.table_id });
      broadcast(order.outlet_id, 'table:updated', { id: order.table_id, status: 'free' });
    }

    const allPayments = db().prepare('SELECT * FROM payments WHERE order_id = ?').all(order.id);
    const receipt = {
      orderId: order.id,
      tableId: order.table_id,
      bill,
      discount,
      payments: allPayments,
      closedAt: fullyPaid ? ts : null,
      fullyPaid,
    };

    broadcast(order.outlet_id, 'payment:completed', receipt);
    res.json(receipt);
  });

  router.post('/outlets/:outletId/approvals', requireAuth('cashier', 'waiter', 'admin'), requireOutletAccess, (req, res) => {
    const { orderId, type, amount, reason, requestedBy } = req.body;
    const id = uuid();
    const ts = now();
    db().prepare(
      'INSERT INTO approval_requests (id, outlet_id, order_id, type, amount, reason, status, requested_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, req.params.outletId, orderId, type, amount, reason, 'pending', requestedBy, ts);

    const request = db().prepare('SELECT * FROM approval_requests WHERE id = ?').get(id);
    broadcast(req.params.outletId, 'approval:requested', request);
    const brandRow = db().prepare('SELECT p.brand_id FROM outlets o JOIN properties p ON p.id = o.property_id WHERE o.id = ?').get(req.params.outletId);
    if (brandRow) broadcast(`brand:${brandRow.brand_id}`, 'approval:requested', request);
    res.json(request);
  });

  router.post('/approvals/:id/resolve', requireAuth('manager', 'admin'), (req, res) => {
    const { approved, resolvedBy } = req.body;
    const request = db().prepare('SELECT * FROM approval_requests WHERE id = ?').get(req.params.id);
    if (!request) return res.status(404).json({ error: 'Not found' });
    if (request.status !== 'pending') return res.status(400).json({ error: 'Already resolved' });

    const ts = now();
    db().prepare('UPDATE approval_requests SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?').run(
      approved ? 'approved' : 'rejected',
      resolvedBy,
      ts,
      req.params.id
    );

    const updated = db().prepare('SELECT * FROM approval_requests WHERE id = ?').get(req.params.id);
    broadcast(request.outlet_id, 'approval:resolved', updated);
    res.json(updated);
  });

  router.get('/outlets/:outletId/approvals', requireAuth('manager', 'cashier', 'admin'), requireOutletAccess, (req, res) => {
    const pending = db().prepare("SELECT * FROM approval_requests WHERE outlet_id = ? AND status = 'pending' ORDER BY created_at DESC").all(req.params.outletId);
    res.json(pending);
  });

  router.post('/outlets/:outletId/z-report', requireAuth('cashier', 'admin'), requireOutletAccess, (req, res) => {
    const outletId = req.params.outletId;
    const date = req.body.date || new Date().toISOString().split('T')[0];

    const existing = db().prepare('SELECT * FROM z_reports WHERE outlet_id = ? AND date = ?').get(outletId, date);
    if (existing) return res.json(existing);

    const stats = db().prepare(
        `SELECT COALESCE(SUM(amount), 0) as total,
         COALESCE(SUM(CASE WHEN method = 'cash' THEN amount ELSE 0 END), 0) as cash,
         COALESCE(SUM(CASE WHEN method = 'card' THEN amount ELSE 0 END), 0) as card,
         COALESCE(SUM(CASE WHEN method = 'upi' THEN amount ELSE 0 END), 0) as upi,
         COUNT(DISTINCT order_id) as order_count
         FROM payments WHERE outlet_id = ? AND date(created_at) = ?`
      ).get(outletId, date);

    const id = uuid();
    const ts = now();
    db().prepare(
      'INSERT INTO z_reports (id, outlet_id, date, total_sales, cash_total, card_total, upi_total, order_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, outletId, date, stats.total, stats.cash, stats.card, stats.upi, stats.order_count, ts);

    const report = db().prepare('SELECT * FROM z_reports WHERE id = ?').get(id);
    broadcast(outletId, 'zreport:created', report);
    res.json(report);
  });

  router.get('/outlets/:outletId/z-reports', requireAuth('cashier', 'manager', 'admin'), requireOutletAccess, (req, res) => {
    res.json(db().prepare('SELECT * FROM z_reports WHERE outlet_id = ? ORDER BY date DESC LIMIT 10').all(req.params.outletId));
  });

  router.post('/sync/batch', requireAuth('waiter', 'admin'), requireOutletAccess, async (req, res) => {
    const { outletId, operations } = req.body;
    const results = [];

    for (const op of operations) {
      try {
        if (op.type === 'add_item') {
          const order = getOrder(op.orderId);
          if (!order) throw new Error('Order not found');

          const menuItem = db().prepare('SELECT * FROM menu_items WHERE id = ?').get(op.menuItemId);
          if (!menuItem) throw new Error('Menu item not found');

          const stockGate = await ensureCanOrderItem(outletId, menuItem, op.quantity || 1, checkStock);
          if (!stockGate.ok) throw new Error(stockGate.error);

          const itemId = uuid();
          const ts = now();
          db().prepare(
            'INSERT INTO order_items (id, order_id, menu_item_id, name, quantity, unit_price, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          ).run(itemId, op.orderId, op.menuItemId, menuItem.name, op.quantity || 1, menuItem.price, 'pending', op.notes || null, op.clientTimestamp || ts, ts);

          for (const modId of op.modifierIds || []) {
            const mod = db().prepare('SELECT * FROM modifiers WHERE id = ?').get(modId);
            if (mod) {
              db().prepare(
                'INSERT INTO order_item_modifiers (order_item_id, modifier_id, name, price_delta) VALUES (?, ?, ?, ?)'
              ).run(itemId, modId, mod.name, mod.price_delta);
            }
          }
          results.push({ clientId: op.clientId, success: true, itemId });
        } else if (op.type === 'fire') {
          const order = getOrder(op.orderId);
          const ts = now();
          db().prepare('UPDATE orders SET fired_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, op.orderId);
          db().prepare("UPDATE order_items SET status = 'sent', updated_at = ? WHERE order_id = ? AND status = 'pending'").run(ts, op.orderId);
          updateTableStatus(order.table_id);
          results.push({ clientId: op.clientId, success: true });
        }
      } catch (e) {
        results.push({ clientId: op.clientId, success: false, error: e.message });
      }
    }

    broadcast(outletId, 'sync:complete', getOutletSnapshot(outletId));
    res.json({ results, snapshot: getOutletSnapshot(outletId) });
  });

  return router;
}

module.exports = createRoutes;
