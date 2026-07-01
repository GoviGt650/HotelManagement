import { getDb } from '../db/database';
import { recordTransaction, getStockBalance } from './stockLedger';
import { refreshAlerts } from './alertService';
import { v4 as uuidv4 } from 'uuid';

export interface IngredientShortage {
  ingredientId: string;
  name: string;
  requiredBase: number;
  availableBase: number;
  baseUnit: string;
}

export interface DishAvailabilityResult {
  available: boolean;
  menuItemName: string;
  quantity: number;
  message?: string;
  shortages?: IngredientShortage[];
  skipped?: boolean;
  skipReason?: string;
}

function formatQty(qty: number, baseUnit: string): string {
  if (baseUnit === 'g') return qty >= 1000 ? `${(qty / 1000).toFixed(2)} kg` : `${Math.round(qty)} g`;
  if (baseUnit === 'ml') return qty >= 1000 ? `${(qty / 1000).toFixed(2)} L` : `${Math.round(qty)} ml`;
  return `${qty} ${baseUnit}`;
}

export function checkDishAvailability(
  propertyId: string,
  menuItemName: string,
  quantity: number
): DishAvailabilityResult {
  if (!menuItemName?.trim()) {
    return { available: false, menuItemName: menuItemName || '', quantity, message: 'Menu item name is required' };
  }
  if (!quantity || quantity <= 0) {
    return { available: false, menuItemName, quantity, message: 'Quantity must be at least 1' };
  }

  const menuItem = findMenuItemByName(propertyId, menuItemName);
  if (!menuItem) {
    return {
      available: true,
      menuItemName,
      quantity,
      skipped: true,
      skipReason: 'Menu item not tracked in StockRoom',
    };
  }
  if (!menuItem.recipe_id) {
    return {
      available: true,
      menuItemName: menuItem.name,
      quantity,
      skipped: true,
      skipReason: 'No recipe linked in StockRoom',
    };
  }

  const db = getDb();
  const recipeIngredients = db.prepare(`
    SELECT ri.ingredient_id, ri.quantity_base_units, i.name, i.base_unit
    FROM recipe_ingredients ri
    JOIN ingredients i ON i.id = ri.ingredient_id
    WHERE ri.recipe_id=?
  `).all(menuItem.recipe_id) as {
    ingredient_id: string;
    quantity_base_units: number;
    name: string;
    base_unit: string;
  }[];

  const balances = new Map(getStockBalance(propertyId).map((b) => [b.ingredientId, b]));
  const shortages: IngredientShortage[] = [];

  for (const ri of recipeIngredients) {
    const requiredBase = ri.quantity_base_units * quantity;
    const balance = balances.get(ri.ingredient_id);
    const availableBase = balance?.quantityBaseUnits ?? 0;
    if (availableBase < requiredBase) {
      shortages.push({
        ingredientId: ri.ingredient_id,
        name: ri.name,
        requiredBase,
        availableBase,
        baseUnit: ri.base_unit,
      });
    }
  }

  if (shortages.length > 0) {
    const detail = shortages
      .map((s) => `${s.name} (need ${formatQty(s.requiredBase, s.baseUnit)}, have ${formatQty(s.availableBase, s.baseUnit)})`)
      .join('; ');
    return {
      available: false,
      menuItemName: menuItem.name,
      quantity,
      message: `Not enough stock for ${menuItem.name}: ${detail}`,
      shortages,
    };
  }

  return { available: true, menuItemName: menuItem.name, quantity };
}

export function resolvePropertyId(propertyName: string): string | null {
  const db = getDb();
  const row = db.prepare('SELECT id FROM properties WHERE LOWER(name)=LOWER(?)').get(propertyName) as
    | { id: string }
    | undefined;
  return row?.id ?? null;
}

export interface DishDeduction {
  ingredientId: string;
  name: string;
  deductedBase: number;
  transactionId: string;
}

export interface DishPreparedResult {
  serviceLogId: string;
  menuItemId: string;
  menuItemName: string;
  deductions: DishDeduction[];
}

export function logDishPrepared(
  propertyId: string,
  menuItemId: string,
  quantityPrepared: number,
  loggedBy: string,
  source: 'manual' | 'pos_event' = 'manual'
): DishPreparedResult {
  const db = getDb();

  return db.transaction(() => {
    const menuItem = db.prepare(
      'SELECT id, name, recipe_id FROM menu_items WHERE id=? AND property_id=?'
    ).get(menuItemId, propertyId) as { id: string; name: string; recipe_id: string | null } | undefined;

    if (!menuItem) throw new Error(`Menu item not found: ${menuItemId}`);
    if (!menuItem.recipe_id) throw new Error(`Menu item "${menuItem.name}" has no recipe linked`);

    const recipeIngredients = db.prepare(`
      SELECT ri.ingredient_id, ri.quantity_base_units, i.name
      FROM recipe_ingredients ri
      JOIN ingredients i ON i.id = ri.ingredient_id
      WHERE ri.recipe_id=?
    `).all(menuItem.recipe_id) as { ingredient_id: string; quantity_base_units: number; name: string }[];

    const logId = uuidv4();
    db.prepare(`
      INSERT INTO service_logs (id,property_id,menu_item_id,quantity_prepared,logged_by,source)
      VALUES (?,?,?,?,?,?)
    `).run(logId, propertyId, menuItemId, quantityPrepared, loggedBy, source);

    const deductions: DishDeduction[] = [];
    for (const ri of recipeIngredients) {
      const totalDeduction = ri.quantity_base_units * quantityPrepared;
      const txId = recordTransaction(propertyId, ri.ingredient_id, 'consume', -totalDeduction, loggedBy, {
        referenceId: logId,
        referenceType: 'service_log',
        notes: `Recipe consumption for ${quantityPrepared} portions of ${menuItem.name}`,
      });
      deductions.push({
        ingredientId: ri.ingredient_id,
        name: ri.name,
        deductedBase: totalDeduction,
        transactionId: txId,
      });
    }

    return {
      serviceLogId: logId,
      menuItemId: menuItem.id,
      menuItemName: menuItem.name,
      deductions,
    };
  })();
}

export function findMenuItemByName(propertyId: string, name: string) {
  const db = getDb();
  return db.prepare(
    'SELECT id, name, recipe_id FROM menu_items WHERE property_id=? AND LOWER(name)=LOWER(?)'
  ).get(propertyId, name.trim()) as { id: string; name: string; recipe_id: string | null } | undefined;
}

export function findChefForProperty(propertyId: string) {
  const db = getDb();
  return db.prepare("SELECT id FROM users WHERE property_id=? AND role='chef' LIMIT 1").get(propertyId) as
    | { id: string }
    | undefined;
}

export interface PosOrderItem {
  name: string;
  quantity: number;
}

export interface PosOrderCompletedResult {
  posOrderId?: string;
  propertyId: string;
  prepared: DishPreparedResult[];
  skipped: { name: string; reason: string }[];
}

export function processPosOrderCompleted(
  propertyId: string,
  items: PosOrderItem[],
  posOrderId?: string
): PosOrderCompletedResult {
  const chef = findChefForProperty(propertyId);
  if (!chef) throw new Error('No chef found for property');

  const prepared: DishPreparedResult[] = [];
  const skipped: { name: string; reason: string }[] = [];

  for (const item of items) {
    if (!item.name || !item.quantity || item.quantity <= 0) {
      skipped.push({ name: item.name || '(unknown)', reason: 'Invalid quantity' });
      continue;
    }

    const menuItem = findMenuItemByName(propertyId, item.name);
    if (!menuItem) {
      skipped.push({ name: item.name, reason: 'No matching menu item in StockRoom' });
      continue;
    }
    if (!menuItem.recipe_id) {
      skipped.push({ name: item.name, reason: 'Menu item has no recipe' });
      continue;
    }

    try {
      const result = logDishPrepared(propertyId, menuItem.id, item.quantity, chef.id, 'pos_event');
      prepared.push(result);
    } catch (e) {
      skipped.push({ name: item.name, reason: String(e) });
    }
  }

  if (prepared.length > 0) {
    refreshAlerts(propertyId);
  }

  return { posOrderId, propertyId, prepared, skipped };
}
