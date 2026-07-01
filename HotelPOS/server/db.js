const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'hotelpos.db');

let db = null;
let SQL = null;

function persist() {
  if (!db) return;
  const data = db.export();
  fs.writeFileSync(dbPath, Buffer.from(data));
}

function wrapDb(database) {
  return {
    prepare(sql) {
      return {
        run(...params) {
          database.run(sql, params);
          persist();
        },
        get(...params) {
          const stmt = database.prepare(sql);
          stmt.bind(params);
          if (stmt.step()) {
            const row = stmt.getAsObject();
            stmt.free();
            return row;
          }
          stmt.free();
          return undefined;
        },
        all(...params) {
          const stmt = database.prepare(sql);
          stmt.bind(params);
          const rows = [];
          while (stmt.step()) rows.push(stmt.getAsObject());
          stmt.free();
          return rows;
        },
      };
    },
    exec(sql) {
      database.run(sql);
      persist();
    },
    pragma() {},
  };
}

let wrapped = null;

async function initDb() {
  SQL = await initSqlJs();
  if (fs.existsSync(dbPath)) {
    db = new SQL.Database(fs.readFileSync(dbPath));
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS brands (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      brand_id TEXT NOT NULL,
      name TEXT NOT NULL,
      city TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outlets (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tables (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'free',
      UNIQUE(outlet_id, number)
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL,
      name TEXT NOT NULL,
      price REAL NOT NULL,
      category TEXT NOT NULL,
      cgst_rate REAL NOT NULL DEFAULT 2.5,
      sgst_rate REAL NOT NULL DEFAULT 2.5,
      available INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS modifiers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      price_delta REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS menu_item_modifiers (
      menu_item_id TEXT NOT NULL,
      modifier_id TEXT NOT NULL,
      PRIMARY KEY (menu_item_id, modifier_id)
    );

    CREATE TABLE IF NOT EXISTS stock_items (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL,
      name TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 100,
      low_threshold REAL NOT NULL DEFAULT 10,
      menu_item_id TEXT
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL,
      table_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      fired_at TEXT,
      closed_at TEXT,
      version INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      menu_item_id TEXT NOT NULL,
      name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_item_modifiers (
      order_item_id TEXT NOT NULL,
      modifier_id TEXT NOT NULL,
      name TEXT NOT NULL,
      price_delta REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (order_item_id, modifier_id)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      outlet_id TEXT NOT NULL,
      amount REAL NOT NULL,
      method TEXT NOT NULL,
      split_group INTEGER,
      guest_label TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL,
      order_id TEXT,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_by TEXT NOT NULL,
      resolved_by TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS z_reports (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL,
      date TEXT NOT NULL,
      total_sales REAL NOT NULL,
      cash_total REAL NOT NULL,
      card_total REAL NOT NULL,
      upi_total REAL NOT NULL,
      order_count INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(outlet_id, date)
    );

    CREATE TABLE IF NOT EXISTS sync_log (
      id TEXT PRIMARY KEY,
      outlet_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload TEXT NOT NULL,
      client_timestamp TEXT NOT NULL,
      server_timestamp TEXT NOT NULL,
      version INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      outlet_id TEXT,
      brand_id TEXT NOT NULL,
      department TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
  `);

  migrateSchema(db);
  persist();
  wrapped = wrapDb(db);
  return wrapped;
}

function migrateSchema(database) {
  const cols = [];
  const stmt = database.prepare('PRAGMA table_info(outlets)');
  while (stmt.step()) cols.push(stmt.getAsObject().name);
  stmt.free();
  if (!cols.includes('stockroom_property_id')) {
    database.run('ALTER TABLE outlets ADD COLUMN stockroom_property_id TEXT');
  }
  if (!cols.includes('stockroom_property_name')) {
    database.run('ALTER TABLE outlets ADD COLUMN stockroom_property_name TEXT');
  }
}

function getDb() {
  if (!wrapped) throw new Error('Database not initialized. Call initDb() first.');
  return wrapped;
}

module.exports = { initDb, getDb };
