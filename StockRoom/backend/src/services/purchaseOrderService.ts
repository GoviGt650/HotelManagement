import { getDb } from '../db/database';
import { recordTransaction, toBaseUnits } from './stockLedger';
import { refreshAlerts } from './alertService';
import { v4 as uuidv4 } from 'uuid';

export interface DirectOrderItem {
  ingredientId: string;
  quantity: number;
  unit: string;
}

export function resolvePurchaseManager(propertyId: string): string {
  const db = getDb();
  const buyer = db.prepare("SELECT id FROM users WHERE role='purchase_manager' LIMIT 1").get() as
    | { id: string }
    | undefined;
  if (buyer) return buyer.id;

  const storeKeeper = db.prepare(
    "SELECT id FROM users WHERE property_id=? AND role='store_keeper' LIMIT 1"
  ).get(propertyId) as { id: string } | undefined;
  if (storeKeeper) return storeKeeper.id;

  throw new Error('No purchase manager or store keeper found');
}

export function receivePurchaseOrder(
  poId: string,
  propertyId: string,
  recordedBy: string,
  notes?: string
): { received: { ingredientId: string; quantityBase: number; transactionId: string }[] } {
  const db = getDb();

  return db.transaction(() => {
    const po = db.prepare('SELECT id, property_id FROM purchase_orders WHERE id=?').get(poId) as
      | { id: string; property_id: string }
      | undefined;
    if (!po) throw new Error('Purchase order not found');
    if (po.property_id !== propertyId) throw new Error('Purchase order does not belong to this outlet');

    const poItems = db.prepare(
      'SELECT id, ingredient_id, quantity_ordered_base_units, quantity_received_base_units FROM purchase_order_items WHERE po_id=?'
    ).all(poId) as {
      id: string;
      ingredient_id: string;
      quantity_ordered_base_units: number;
      quantity_received_base_units: number;
    }[];

    if (!poItems.length) throw new Error('Purchase order has no items');

    const received: { ingredientId: string; quantityBase: number; transactionId: string }[] = [];

    for (const item of poItems) {
      const already = item.quantity_received_base_units ?? 0;
      const qtyToReceive = item.quantity_ordered_base_units - already;
      if (qtyToReceive <= 0) continue;

      const txId = recordTransaction(propertyId, item.ingredient_id, 'receive', qtyToReceive, recordedBy, {
        referenceId: poId,
        referenceType: 'purchase_order',
        notes: notes ?? 'Purchase order received into stock',
      });

      db.prepare(`
        UPDATE purchase_order_items
        SET quantity_received_base_units = ?, status = 'complete'
        WHERE id = ?
      `).run(item.quantity_ordered_base_units, item.id);

      received.push({ ingredientId: item.ingredient_id, quantityBase: qtyToReceive, transactionId: txId });
    }

    if (!received.length) throw new Error('All items on this order were already received');

    db.prepare("UPDATE purchase_orders SET status='complete' WHERE id=?").run(poId);

    return { received };
  })();
}

export function createPurchaseOrder(input: {
  propertyId: string;
  requestIds?: string[];
  items?: DirectOrderItem[];
  receiveImmediately?: boolean;
  vendorName?: string;
  notes?: string;
  createdBy?: string;
}): {
  purchaseOrderId: string;
  itemCount: number;
  received?: { ingredientId: string; quantityBase: number; transactionId: string }[];
} {
  const db = getDb();
  const {
    propertyId,
    requestIds = [],
    items = [],
    receiveImmediately = true,
    vendorName,
    notes,
  } = input;

  if (!propertyId) throw new Error('propertyId is required');
  if (!requestIds.length && !items.length) {
    throw new Error('Add at least one ingredient or select an approved request');
  }

  const createdBy = input.createdBy ?? resolvePurchaseManager(propertyId);
  const orderNotes = [vendorName ? `Vendor: ${vendorName}` : null, notes].filter(Boolean).join(' · ') || null;

  const poId = db.transaction(() => {
    const id = uuidv4();
    db.prepare('INSERT INTO purchase_orders (id,property_id,status,created_by) VALUES (?,?,?,?)')
      .run(id, propertyId, 'pending', createdBy);

    let added = 0;

    for (const requestId of requestIds) {
      const pr = db.prepare('SELECT * FROM purchase_requests WHERE id=? AND property_id=?').get(
        requestId,
        propertyId
      ) as {
        id: string;
        ingredient_id: string;
        status: string;
        approved_quantity_base_units: number | null;
        requested_quantity_base_units: number;
      } | undefined;

      if (!pr || !['approved', 'adjusted'].includes(pr.status)) continue;

      const qty = pr.approved_quantity_base_units ?? pr.requested_quantity_base_units;
      db.prepare(`
        INSERT INTO purchase_order_items (id,po_id,ingredient_id,request_id,quantity_ordered_base_units,status)
        VALUES (?,?,?,?,?,'pending')
      `).run(uuidv4(), id, pr.ingredient_id, requestId, qty);

      db.prepare(`UPDATE purchase_requests SET status='ordered', updated_at=datetime('now') WHERE id=?`).run(requestId);
      added++;
    }

    for (const item of items) {
      if (!item.ingredientId || !item.quantity || item.quantity <= 0) continue;

      const ing = db.prepare('SELECT id FROM ingredients WHERE id=? AND property_id=?').get(
        item.ingredientId,
        propertyId
      );
      if (!ing) throw new Error(`Ingredient not found for this outlet: ${item.ingredientId}`);

      const qtyBase = toBaseUnits(item.ingredientId, item.quantity, item.unit);
      db.prepare(`
        INSERT INTO purchase_order_items (id,po_id,ingredient_id,quantity_ordered_base_units,status)
        VALUES (?,?,?,?, 'pending')
      `).run(uuidv4(), id, item.ingredientId, qtyBase);

      added++;
    }

    if (added === 0) throw new Error('No valid items to order');

    return id;
  })();

  const itemCount = (
    db.prepare('SELECT COUNT(*) AS c FROM purchase_order_items WHERE po_id=?').get(poId) as { c: number }
  ).c;

  let received;
  if (receiveImmediately) {
    received = receivePurchaseOrder(poId, propertyId, createdBy, orderNotes ?? undefined).received;
    refreshAlerts(propertyId);
  }

  return { purchaseOrderId: poId, itemCount, received };
}
