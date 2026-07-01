import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

const DB_PATH = path.join(__dirname, '../../stockroom.db');

export interface DbStatement {
  run(...params: unknown[]): void;
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
}

export interface DbHandle {
  prepare(sql: string): DbStatement;
  exec(sql: string): void;
  transaction<T>(fn: () => T): () => T;
  pragma(_sql: string): void;
}

let rawDb: SqlJsDatabase | null = null;
let wrapped: DbHandle | null = null;
let inTransaction = false;

function persist(): void {
  if (!rawDb) return;
  const data = rawDb.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function wrapDb(database: SqlJsDatabase): DbHandle {
  return {
    prepare(sql: string): DbStatement {
      return {
        run(...params: unknown[]) {
          database.run(sql, params as (string | number | null)[]);
          if (!inTransaction) persist();
        },
        get(...params: unknown[]) {
          const stmt = database.prepare(sql);
          stmt.bind(params as (string | number | null)[]);
          if (stmt.step()) {
            const row = stmt.getAsObject();
            stmt.free();
            return row;
          }
          stmt.free();
          return undefined;
        },
        all(...params: unknown[]) {
          const stmt = database.prepare(sql);
          stmt.bind(params as (string | number | null)[]);
          const rows: Record<string, unknown>[] = [];
          while (stmt.step()) rows.push(stmt.getAsObject());
          stmt.free();
          return rows;
        },
      };
    },
    exec(sql: string) {
      database.run(sql);
      if (!inTransaction) persist();
    },
    transaction<T>(fn: () => T): () => T {
      return () => {
        inTransaction = true;
        database.run('BEGIN TRANSACTION');
        try {
          const result = fn();
          database.run('COMMIT');
          return result;
        } catch (err) {
          try {
            database.run('ROLLBACK');
          } catch {
            /* transaction may already be closed */
          }
          throw err;
        } finally {
          inTransaction = false;
          persist();
        }
      };
    },
    pragma() {},
  };
}

export async function initDb(): Promise<DbHandle> {
  if (wrapped) return wrapped;

  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    rawDb = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    rawDb = new SQL.Database();
  }

  wrapped = wrapDb(rawDb);
  return wrapped;
}

export function getDb(): DbHandle {
  if (!wrapped) throw new Error('Database not initialized. Call initDb() first.');
  return wrapped;
}

export function initSchema(): void {
  const database = getDb();

  database.exec(`
    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('store_keeper','chef','fb_manager','purchase_manager')),
      property_id TEXT REFERENCES properties(id),
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ingredients (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      base_unit TEXT NOT NULL,
      par_level_base_units REAL NOT NULL DEFAULT 0,
      reorder_quantity_base_units REAL NOT NULL DEFAULT 0,
      vendor_name TEXT,
      vendor_lead_time_days INTEGER,
      vendor_price_per_base_unit REAL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS unit_conversions (
      id TEXT PRIMARY KEY,
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
      from_unit TEXT NOT NULL,
      factor REAL NOT NULL,
      UNIQUE(ingredient_id, from_unit)
    );

    CREATE TABLE IF NOT EXISTS stock_transactions (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
      transaction_type TEXT NOT NULL CHECK(transaction_type IN ('receive','issue','consume','waste','adjust')),
      quantity_base_units REAL NOT NULL,
      reference_id TEXT,
      reference_type TEXT,
      notes TEXT,
      recorded_by TEXT NOT NULL REFERENCES users(id),
      recorded_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_requests (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
      requested_quantity_base_units REAL NOT NULL,
      approved_quantity_base_units REAL,
      display_unit TEXT NOT NULL DEFAULT 'kg',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','adjusted','rejected','ordered')),
      raised_by TEXT NOT NULL REFERENCES users(id),
      approved_by TEXT REFERENCES users(id),
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','partial','complete')),
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id TEXT PRIMARY KEY,
      po_id TEXT NOT NULL REFERENCES purchase_orders(id),
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
      request_id TEXT REFERENCES purchase_requests(id),
      quantity_ordered_base_units REAL NOT NULL,
      quantity_received_base_units REAL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','partial','complete','short','damaged'))
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recipe_ingredients (
      id TEXT PRIMARY KEY,
      recipe_id TEXT NOT NULL REFERENCES recipes(id),
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
      quantity_base_units REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      name TEXT NOT NULL,
      recipe_id TEXT REFERENCES recipes(id),
      category TEXT NOT NULL,
      selling_price REAL
    );

    CREATE TABLE IF NOT EXISTS service_logs (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      menu_item_id TEXT NOT NULL REFERENCES menu_items(id),
      quantity_prepared INTEGER NOT NULL,
      logged_by TEXT NOT NULL REFERENCES users(id),
      logged_at TEXT DEFAULT (datetime('now')),
      source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','pos_event'))
    );

    CREATE TABLE IF NOT EXISTS wastage_logs (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
      quantity_base_units REAL NOT NULL,
      reason TEXT,
      logged_by TEXT NOT NULL REFERENCES users(id),
      logged_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id),
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
      alert_type TEXT NOT NULL CHECK(alert_type IN ('low_stock','breach_par','critical')),
      message TEXT NOT NULL,
      days_until_stockout REAL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','acknowledged','resolved')),
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
}

export function seedData(): void {
  const database = getDb();
  const count = (database.prepare('SELECT COUNT(*) as c FROM properties').get() as { c: number }).c;
  if (count > 0) return;

  const insert = database.transaction(() => {
    // Properties — names match HotelPOS outlets exactly
    const p1 = uuidv4(), p2 = uuidv4(), p3 = uuidv4();
    database.prepare('INSERT INTO properties (id,name) VALUES (?,?)').run(p1, 'Skyline Restaurant');
    database.prepare('INSERT INTO properties (id,name) VALUES (?,?)').run(p2, 'Rooftop Bar');
    database.prepare('INSERT INTO properties (id,name) VALUES (?,?)').run(p3, 'All-Day Café');

    // Users
    const u1 = uuidv4(), u2 = uuidv4(), u3 = uuidv4(), u4 = uuidv4();
    const u5 = uuidv4(), u6 = uuidv4(), u7 = uuidv4();
    const u8 = uuidv4(), u9 = uuidv4(), u10 = uuidv4();
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u1,'Kavitha','store_keeper',p1);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u2,'Ramesh','chef',p1);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u3,'Arjun','fb_manager',p1);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u4,'Meena','purchase_manager',null);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u8,'Vikram','store_keeper',p2);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u9,'Anil','chef',p2);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u10,'Rohit','fb_manager',p2);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u5,'Priya','store_keeper',p3);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u6,'Chef Raj','chef',p3);
    database.prepare('INSERT INTO users (id,name,role,property_id) VALUES (?,?,?,?)').run(u7,'Sunita','fb_manager',p3);

    console.log('[seed] Properties + users created. Menu/stock loaded from HotelPOS catalog on sync.');
    console.log(`[seed] Outlets: Skyline Restaurant, Rooftop Bar, All-Day Café`);
  });

  insert();
}
