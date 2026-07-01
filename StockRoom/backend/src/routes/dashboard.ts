import { Router, Request, Response } from 'express';
import { getDb } from '../db/database';
import { getStockBalance } from '../services/stockLedger';
import { getActiveAlerts, refreshAlerts } from '../services/alertService';

const router = Router();

function formatQty(qty: number, baseUnit: string): string {
  if (baseUnit === 'g') return qty >= 1000 ? `${(qty / 1000).toFixed(2)} kg` : `${Math.round(qty)} g`;
  if (baseUnit === 'ml') return qty >= 1000 ? `${(qty / 1000).toFixed(2)} L` : `${Math.round(qty)} ml`;
  return `${qty} ${baseUnit}`;
}

// GET /api/dashboard/:propertyId — manager dashboard data
router.get('/:propertyId', (req: Request, res: Response) => {
  const db = getDb();
  const { propertyId } = req.params;
  const { period = '7' } = req.query;
  const days = parseInt(period as string, 10) || 7;

  try {
    refreshAlerts(propertyId);
    const alerts = getActiveAlerts(propertyId);
    const stockBalances = getStockBalance(propertyId);

    // POS-only: ingredients consumed when kitchen bumps orders in HotelPOS
    const topConsumed = db.prepare(`
      SELECT i.id AS ingredientId, i.name, i.category, i.base_unit AS baseUnit,
        SUM(ABS(t.quantity_base_units)) AS totalUsedBase,
        SUM(ABS(t.quantity_base_units) * COALESCE(i.vendor_price_per_base_unit, 0)) AS totalCost
      FROM stock_transactions t
      JOIN service_logs sl ON sl.id = t.reference_id AND t.reference_type = 'service_log'
      JOIN ingredients i ON i.id = t.ingredient_id
      WHERE t.property_id=? AND sl.source='pos_event' AND t.transaction_type='consume'
        AND t.recorded_at >= datetime('now', '-' || ? || ' days')
      GROUP BY i.id
      ORDER BY totalUsedBase DESC
      LIMIT 8
    `).all(propertyId, days) as {
      ingredientId: string; name: string; category: string; baseUnit: string;
      totalUsedBase: number; totalCost: number;
    }[];

    // POS-only: dishes prepared via HotelPOS kitchen bump
    const topDishes = db.prepare(`
      SELECT m.id AS menuItemId, m.name, m.category,
        SUM(sl.quantity_prepared) AS totalQty,
        SUM(sl.quantity_prepared * COALESCE(m.selling_price, 0)) AS totalRevenue
      FROM service_logs sl
      JOIN menu_items m ON m.id = sl.menu_item_id
      WHERE sl.property_id=? AND sl.source='pos_event'
        AND sl.logged_at >= datetime('now', '-' || ? || ' days')
      GROUP BY m.id
      ORDER BY totalQty DESC
      LIMIT 8
    `).all(propertyId, days) as {
      menuItemId: string; name: string; category: string; totalQty: number; totalRevenue: number;
    }[];

    const recentPosActivity = db.prepare(`
      SELECT sl.id, sl.quantity_prepared AS quantity, sl.logged_at AS loggedAt,
             m.name AS dishName, m.category, u.name AS loggedByName
      FROM service_logs sl
      JOIN menu_items m ON m.id = sl.menu_item_id
      JOIN users u ON u.id = sl.logged_by
      WHERE sl.property_id=? AND sl.source='pos_event'
      ORDER BY sl.logged_at DESC
      LIMIT 15
    `).all(propertyId) as {
      id: string; quantity: number; loggedAt: string;
      dishName: string; category: string; loggedByName: string;
    }[];

    const posOrderCount = (db.prepare(`
      SELECT COUNT(*) AS c FROM service_logs
      WHERE property_id=? AND source='pos_event'
        AND logged_at >= datetime('now', '-' || ? || ' days')
    `).get(propertyId, days) as { c: number }).c;

    const posRevenue = topDishes.reduce((s, d) => s + d.totalRevenue, 0);
    const posIngredientCost = topConsumed.reduce((s, i) => s + i.totalCost, 0);
    const foodCostPct = posRevenue > 0 ? (posIngredientCost / posRevenue) * 100 : 0;

    // Wastage recorded manually (not demo)
    const wastage = db.prepare(`
      SELECT i.name, i.base_unit,
        SUM(ABS(t.quantity_base_units)) AS totalWastedBase,
        SUM(ABS(t.quantity_base_units) * COALESCE(i.vendor_price_per_base_unit, 0)) AS totalCost
      FROM stock_transactions t
      JOIN ingredients i ON i.id = t.ingredient_id
      WHERE t.property_id=? AND t.transaction_type='waste'
        AND t.recorded_at >= datetime('now', '-' || ? || ' days')
      GROUP BY i.id
      ORDER BY totalCost DESC
      LIMIT 8
    `).all(propertyId, days);

    const pendingApprovals = db.prepare(`
      SELECT pr.id, i.name AS ingredientName, pr.requested_quantity_base_units, i.base_unit,
             u.name AS raisedByName, pr.created_at, pr.notes
      FROM purchase_requests pr
      JOIN ingredients i ON i.id = pr.ingredient_id
      JOIN users u ON u.id = pr.raised_by
      WHERE pr.property_id=? AND pr.status='pending'
      ORDER BY pr.created_at ASC
    `).all(propertyId);

    const stockSummary = {
      total: stockBalances.length,
      ok: stockBalances.filter(b => b.status === 'ok').length,
      low: stockBalances.filter(b => b.status === 'low').length,
      critical: stockBalances.filter(b => b.status === 'critical').length,
      breach: stockBalances.filter(b => b.status === 'breach').length,
    };

    const wastageCost = (wastage as { totalCost: number }[]).reduce((s, w) => s + (w.totalCost ?? 0), 0);

    const stockItems = stockBalances.map(b => ({
      ingredientId: b.ingredientId,
      name: b.name,
      category: b.category,
      status: b.status,
      displayQuantity: formatQty(b.quantityBaseUnits, b.baseUnit),
      quantityBaseUnits: b.quantityBaseUnits,
      parLevelBaseUnits: b.parLevelBaseUnits,
    }));

    const menuItems = db.prepare(`
      SELECT m.id, m.name, m.category, m.selling_price, r.name AS recipeName
      FROM menu_items m
      LEFT JOIN recipes r ON r.id = m.recipe_id
      WHERE m.property_id=?
      ORDER BY m.category, m.name
    `).all(propertyId);

    res.json({
      propertyId,
      period: days,
      foodCostPct: Math.round(foodCostPct * 10) / 10,
      posOrderCount,
      posRevenue: Math.round(posRevenue * 100) / 100,
      posIngredientCost: Math.round(posIngredientCost * 100) / 100,
      topConsumed: topConsumed.map(r => ({
        ...r,
        totalQty: r.totalUsedBase,
        displayQty: formatQty(r.totalUsedBase, r.baseUnit),
      })),
      topDishes,
      recentPosActivity,
      wastage,
      wastageCost: Math.round(wastageCost * 100) / 100,
      alerts,
      pendingApprovals,
      pendingApprovalsCount: pendingApprovals.length,
      stockSummary,
      stockItems,
      menuItems,
    });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

export default router;
