import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from './database';

interface CatalogIngredient {
  name: string;
  category: string;
  baseUnit: string;
  parLevel: number;
  reorderQty: number;
  price: number;
  vendor: string;
  leadDays: number;
  conversions: { unit: string; factor: number }[];
}

interface CatalogRecipeLine {
  name: string;
  qty: number;
}

interface CatalogMenuItem {
  name: string;
  category: string;
  sellingPrice: number;
  recipe: { ingredients: CatalogRecipeLine[] };
}

interface CatalogOutlet {
  ingredients?: CatalogIngredient[];
  menuItems: CatalogMenuItem[];
}

interface MenuCatalog {
  version: number;
  legacyRenames?: Record<string, string>;
  outlets: Record<string, CatalogOutlet>;
}

const FALLBACK_INGREDIENT: Omit<CatalogIngredient, 'name'> = {
  category: 'General',
  baseUnit: 'g',
  parLevel: 2000,
  reorderQty: 4000,
  price: 0.0001,
  vendor: 'General Supply',
  leadDays: 2,
  conversions: [{ unit: 'kg', factor: 1000 }],
};

const INGREDIENT_RENAMES: Record<string, string> = {
  'Black Lentils': 'Dal (Black Lentils)',
};

const OUTLET_STAFF: Record<string, { store: string; chef: string; manager: string }> = {
  'Skyline Restaurant': { store: 'Kavitha', chef: 'Ramesh', manager: 'Arjun' },
  'Rooftop Bar': { store: 'Vikram', chef: 'Anil', manager: 'Rohit' },
  'All-Day Café': { store: 'Priya', chef: 'Chef Raj', manager: 'Sunita' },
};

function loadCatalog(): MenuCatalog {
  const catalogPath = path.resolve(__dirname, '../../../../integration/menu-catalog.json');
  return JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as MenuCatalog;
}

function findPropertyId(name: string): string | null {
  const db = getDb();
  const row = db.prepare('SELECT id FROM properties WHERE name=?').get(name) as { id: string } | undefined;
  return row?.id ?? null;
}

function migrateLegacyRenames(renames: Record<string, string>): void {
  const db = getDb();
  for (const [oldName, newName] of Object.entries(renames)) {
    const oldId = findPropertyId(oldName);
    const newId = findPropertyId(newName);
    if (oldId && !newId) {
      db.prepare('UPDATE properties SET name=? WHERE id=?').run(newName, oldId);
      console.log(`[catalog] Renamed property "${oldName}" → "${newName}"`);
    }
  }
}

function migrateIngredientRenames(propertyId: string): void {
  const db = getDb();
  for (const [oldName, newName] of Object.entries(INGREDIENT_RENAMES)) {
    const oldRow = db.prepare(
      'SELECT id FROM ingredients WHERE property_id=? AND LOWER(name)=LOWER(?)'
    ).get(propertyId, oldName) as { id: string } | undefined;
    const newRow = db.prepare(
      'SELECT id FROM ingredients WHERE property_id=? AND LOWER(name)=LOWER(?)'
    ).get(propertyId, newName) as { id: string } | undefined;
    if (oldRow && !newRow) {
      db.prepare('UPDATE ingredients SET name=? WHERE id=?').run(newName, oldRow.id);
    }
  }
}

function ensureOutletProperty(outletName: string): string {
  const db = getDb();
  const existing = findPropertyId(outletName);
  if (existing) return existing;

  const id = uuidv4();
  db.prepare('INSERT INTO properties (id, name) VALUES (?, ?)').run(id, outletName);

  const staff = OUTLET_STAFF[outletName] ?? { store: 'Store', chef: 'Chef', manager: 'Manager' };
  db.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(
    uuidv4(), staff.store, 'store_keeper', id
  );
  db.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(
    uuidv4(), staff.chef, 'chef', id
  );
  db.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(
    uuidv4(), staff.manager, 'fb_manager', id
  );

  console.log(`[catalog] Created StockRoom property "${outletName}" (matches HotelPOS outlet)`);
  return id;
}

function findIngredientId(propertyId: string, name: string): string | null {
  const db = getDb();
  const row = db.prepare(
    'SELECT id FROM ingredients WHERE property_id=? AND LOWER(name)=LOWER(?)'
  ).get(propertyId, name) as { id: string } | undefined;
  return row?.id ?? null;
}

function findStoreKeeper(propertyId: string): string | null {
  const db = getDb();
  const row = db.prepare(
    "SELECT id FROM users WHERE property_id=? AND role='store_keeper' LIMIT 1"
  ).get(propertyId) as { id: string } | undefined;
  return row?.id ?? null;
}

function ensureIngredient(propertyId: string, spec: CatalogIngredient, storeKeeperId: string): string {
  const db = getDb();
  const existing = findIngredientId(propertyId, spec.name);
  if (existing) return existing;

  const id = uuidv4();
  db.prepare(`
    INSERT INTO ingredients (id,property_id,name,category,base_unit,par_level_base_units,reorder_quantity_base_units,vendor_name,vendor_lead_time_days,vendor_price_per_base_unit)
    VALUES (?,?,?,?,?,?,?,?,?,?)
  `).run(
    id, propertyId, spec.name, spec.category, spec.baseUnit,
    spec.parLevel, spec.reorderQty, spec.vendor, spec.leadDays, spec.price
  );

  for (const c of spec.conversions) {
    db.prepare('INSERT INTO unit_conversions (id,ingredient_id,from_unit,factor) VALUES (?,?,?,?)').run(
      uuidv4(), id, c.unit, c.factor
    );
  }

  const openingQty = Math.max(spec.parLevel * 2, spec.reorderQty);
  db.prepare(`
    INSERT INTO stock_transactions (id,property_id,ingredient_id,transaction_type,quantity_base_units,reference_type,notes,recorded_by)
    VALUES (?,?,?,'receive',?,?,?,?)
  `).run(uuidv4(), propertyId, id, openingQty, 'manual', `Catalog sync opening stock — ${spec.name}`, storeKeeperId);

  return id;
}

function ensureRecipe(
  propertyId: string,
  menuName: string,
  category: string,
  lines: CatalogRecipeLine[],
  ingredientIds: Map<string, string>
): string {
  const db = getDb();
  const existingRecipe = db.prepare(
    'SELECT id FROM recipes WHERE property_id=? AND LOWER(name)=LOWER(?)'
  ).get(propertyId, menuName) as { id: string } | undefined;

  const recipeId = existingRecipe?.id ?? uuidv4();
  if (!existingRecipe) {
    db.prepare('INSERT INTO recipes (id,property_id,name,category) VALUES (?,?,?,?)').run(
      recipeId, propertyId, menuName, category
    );
  }

  const existingLines = db.prepare(
    'SELECT ingredient_id, quantity_base_units FROM recipe_ingredients WHERE recipe_id=?'
  ).all(recipeId) as { ingredient_id: string; quantity_base_units: number }[];

  const desired = lines.map((line) => {
    const ingredientId = ingredientIds.get(line.name.toLowerCase());
    if (!ingredientId) throw new Error(`Missing ingredient "${line.name}" for recipe "${menuName}"`);
    return { ingredientId, qty: line.qty };
  });

  const same =
    existingLines.length === desired.length &&
    desired.every((d) =>
      existingLines.some(
        (e) => e.ingredient_id === d.ingredientId && e.quantity_base_units === d.qty
      )
    );

  if (!same) {
    db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id=?').run(recipeId);
    for (const d of desired) {
      db.prepare(
        'INSERT INTO recipe_ingredients (id,recipe_id,ingredient_id,quantity_base_units) VALUES (?,?,?,?)'
      ).run(uuidv4(), recipeId, d.ingredientId, d.qty);
    }
  }

  return recipeId;
}

function ensureMenuItem(propertyId: string, item: CatalogMenuItem, recipeId: string): void {
  const db = getDb();
  const existing = db.prepare(
    'SELECT id, recipe_id FROM menu_items WHERE property_id=? AND LOWER(name)=LOWER(?)'
  ).get(propertyId, item.name) as { id: string; recipe_id: string | null } | undefined;

  if (!existing) {
    db.prepare(
      'INSERT INTO menu_items (id,property_id,name,recipe_id,category,selling_price) VALUES (?,?,?,?,?,?)'
    ).run(uuidv4(), propertyId, item.name, recipeId, item.category, item.sellingPrice);
    return;
  }

  if (existing.recipe_id !== recipeId) {
    db.prepare('UPDATE menu_items SET recipe_id=?, category=?, selling_price=? WHERE id=?').run(
      recipeId, item.category, item.sellingPrice, existing.id
    );
  }
}

function moveMisplacedMenuItems(fromPropertyId: string, toPropertyId: string, names: string[]): void {
  const db = getDb();
  for (const name of names) {
    const item = db.prepare(
      'SELECT id FROM menu_items WHERE property_id=? AND LOWER(name)=LOWER(?)'
    ).get(fromPropertyId, name) as { id: string } | undefined;
    const alreadyAtTarget = db.prepare(
      'SELECT id FROM menu_items WHERE property_id=? AND LOWER(name)=LOWER(?)'
    ).get(toPropertyId, name);
    if (item && !alreadyAtTarget) {
      db.prepare('UPDATE menu_items SET property_id=? WHERE id=?').run(toPropertyId, item.id);
      const recipe = db.prepare(
        'SELECT recipe_id FROM menu_items WHERE id=?'
      ).get(item.id) as { recipe_id: string | null };
      if (recipe?.recipe_id) {
        db.prepare('UPDATE recipes SET property_id=? WHERE id=?').run(toPropertyId, recipe.recipe_id);
      }
    }
  }
}

export function syncMenuCatalog(): void {
  const catalog = loadCatalog();
  const db = getDb();

  db.transaction(() => {
    if (catalog.legacyRenames) {
      migrateLegacyRenames(catalog.legacyRenames);
    }

    const barItems = catalog.outlets['Rooftop Bar']?.menuItems.map((m) => m.name) ?? [];
    const skylineId = findPropertyId('Skyline Restaurant');
    const rooftopId = ensureOutletProperty('Rooftop Bar');
    if (skylineId && rooftopId && barItems.length) {
      moveMisplacedMenuItems(skylineId, rooftopId, barItems);
    }

    for (const [outletName, outletSpec] of Object.entries(catalog.outlets)) {
      const propertyId = ensureOutletProperty(outletName);
      const storeKeeperId = findStoreKeeper(propertyId);
      if (!storeKeeperId) {
        console.warn(`[catalog] No store keeper for ${outletName}`);
        continue;
      }

      migrateIngredientRenames(propertyId);

      const ingredientIds = new Map<string, string>();
      const specByName = new Map<string, CatalogIngredient>();
      for (const spec of outletSpec.ingredients ?? []) {
        specByName.set(spec.name.toLowerCase(), spec);
      }

      // Collect every ingredient referenced by menu recipes
      const requiredNames = new Set<string>();
      for (const spec of outletSpec.ingredients ?? []) requiredNames.add(spec.name);
      for (const item of outletSpec.menuItems) {
        for (const line of item.recipe.ingredients) requiredNames.add(line.name);
      }

      for (const name of requiredNames) {
        const spec = specByName.get(name.toLowerCase()) ?? { name, ...FALLBACK_INGREDIENT };
        const id = ensureIngredient(propertyId, spec, storeKeeperId);
        ingredientIds.set(name.toLowerCase(), id);
      }

      for (const item of outletSpec.menuItems) {
        const recipeId = ensureRecipe(
          propertyId,
          item.name,
          item.category,
          item.recipe.ingredients,
          ingredientIds
        );
        ensureMenuItem(propertyId, item, recipeId);
      }
    }
  })();

  console.log(
    `[catalog] Menu catalog v${catalog.version} synced — StockRoom outlets match HotelPOS outlet names.`
  );
}
