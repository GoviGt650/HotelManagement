import fs from 'fs';
import path from 'path';
import { getDb } from './database';

interface MenuCatalog {
  outlets: Record<string, { menuItems: { name: string }[] }>;
}

function loadCatalogNames(): Map<string, Set<string>> {
  const catalogPath = path.resolve(__dirname, '../../../../integration/menu-catalog.json');
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as MenuCatalog;
  const map = new Map<string, Set<string>>();
  for (const [outlet, spec] of Object.entries(catalog.outlets)) {
    map.set(outlet.toLowerCase(), new Set(spec.menuItems.map((m) => m.name.toLowerCase())));
  }
  return map;
}

/** Removes seeded demo noise so only HotelPOS-linked data remains. Idempotent. */
export function cleanDemoData(): void {
  const db = getDb();

  db.transaction(() => {
    db.prepare(`
      DELETE FROM stock_transactions
      WHERE transaction_type = 'consume' AND notes = 'End of service consumption'
    `).run();

    db.prepare(`
      DELETE FROM stock_transactions
      WHERE transaction_type = 'waste' AND notes IN ('Spoiled - overripe', 'Expired - past use-by date')
    `).run();

    db.prepare(`DELETE FROM service_logs WHERE source = 'manual'`).run();

    db.prepare(`
      DELETE FROM purchase_requests
      WHERE notes IN ('Running low - need before weekend service', 'Almost out - urgent')
    `).run();

    const catalogByOutlet = loadCatalogNames();
    const properties = db.prepare('SELECT id, name FROM properties').all() as { id: string; name: string }[];

    for (const prop of properties) {
      const allowed = catalogByOutlet.get(prop.name.toLowerCase());
      if (!allowed) continue;

      const items = db.prepare(
        'SELECT id, name, recipe_id FROM menu_items WHERE property_id=?'
      ).all(prop.id) as { id: string; name: string; recipe_id: string | null }[];

      for (const item of items) {
        if (allowed.has(item.name.toLowerCase())) continue;

        db.prepare('DELETE FROM service_logs WHERE menu_item_id=?').run(item.id);
        db.prepare('DELETE FROM menu_items WHERE id=?').run(item.id);
        if (item.recipe_id) {
          db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id=?').run(item.recipe_id);
          db.prepare('DELETE FROM recipes WHERE id=?').run(item.recipe_id);
        }
      }
    }
  })();

  console.log('[clean] Demo seed noise removed — stock reflects HotelPOS orders only.');
}
