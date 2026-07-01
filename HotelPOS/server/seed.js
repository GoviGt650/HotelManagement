const { v4: uuid } = require('uuid');
const { getDb } = require('./db');
const { hashPassword, DEPARTMENTS } = require('./services/auth');

const now = () => new Date().toISOString();

function seedUsers(brandId, hydRest, hydBar, blrCafe) {
  const db = getDb();
  const users = [
    { username: 'aarav', password: 'waiter123', name: 'Aarav Sharma', role: 'waiter', outlet_id: hydRest, department: DEPARTMENTS.waiter },
    { username: 'priya', password: 'kds123', name: 'Priya Nair', role: 'kds', outlet_id: hydRest, department: DEPARTMENTS.kds },
    { username: 'deepak', password: 'cashier123', name: 'Deepak Verma', role: 'cashier', outlet_id: hydRest, department: DEPARTMENTS.cashier },
    { username: 'sunita', password: 'manager123', name: 'Sunita Rao', role: 'manager', outlet_id: null, department: DEPARTMENTS.manager },
    { username: 'admin', password: 'admin123', name: 'System Admin', role: 'admin', outlet_id: null, department: DEPARTMENTS.admin },
    { username: 'kiran', password: 'waiter123', name: 'Kiran Patel', role: 'waiter', outlet_id: blrCafe, department: DEPARTMENTS.waiter },
    { username: 'chef_ravi', password: 'kds123', name: 'Ravi Kumar', role: 'kds', outlet_id: blrCafe, department: DEPARTMENTS.kds },
  ];

  for (const u of users) {
    db.prepare(
      'INSERT INTO users (id, username, password_hash, name, role, outlet_id, brand_id, department, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
    ).run(uuid(), u.username, hashPassword(u.password), u.name, u.role, u.outlet_id, brandId, u.department, now());
  }
}

function seedUsersFromDb() {
  const db = getDb();
  const brand = db.prepare('SELECT * FROM brands LIMIT 1').get();
  if (!brand) return;
  const hydRest = db.prepare("SELECT o.id FROM outlets o JOIN properties p ON p.id = o.property_id WHERE o.name = 'Skyline Restaurant' LIMIT 1").get();
  const blrCafe = db.prepare("SELECT o.id FROM outlets o JOIN properties p ON p.id = o.property_id WHERE o.name LIKE 'All-Day%' LIMIT 1").get();
  if (hydRest && blrCafe) {
    seedUsers(brand.id, hydRest.id, null, blrCafe.id);
    console.log('Default users seeded. Login: aarav/waiter123, priya/kds123, deepak/cashier123, sunita/manager123');
  }
}

function seed() {
  const db = getDb();
  db.exec('DELETE FROM users;');
  db.exec('DELETE FROM z_reports; DELETE FROM approval_requests; DELETE FROM payments;');
  db.exec('DELETE FROM order_item_modifiers; DELETE FROM order_items; DELETE FROM orders;');
  db.exec('DELETE FROM sync_log; DELETE FROM stock_items; DELETE FROM menu_item_modifiers;');
  db.exec('DELETE FROM menu_items; DELETE FROM modifiers; DELETE FROM tables;');
  db.exec('DELETE FROM outlets; DELETE FROM properties; DELETE FROM brands;');

  const brandId = uuid();
  db.prepare('INSERT INTO brands (id, name) VALUES (?, ?)').run(brandId, 'EatGood Hotels');

  const hydProp = uuid();
  const blrProp = uuid();
  db.prepare('INSERT INTO properties (id, brand_id, name, city) VALUES (?, ?, ?, ?)').run(hydProp, brandId, 'EatGood Hyderabad', 'Hyderabad');
  db.prepare('INSERT INTO properties (id, brand_id, name, city) VALUES (?, ?, ?, ?)').run(blrProp, brandId, 'EatGood Bengaluru', 'Bengaluru');

  const hydRest = uuid();
  const hydBar = uuid();
  const blrCafe = uuid();
  db.prepare('INSERT INTO outlets (id, property_id, name, type, stockroom_property_id, stockroom_property_name) VALUES (?, ?, ?, ?, ?, ?)').run(hydRest, hydProp, 'Skyline Restaurant', 'restaurant', null, 'Skyline Restaurant');
  db.prepare('INSERT INTO outlets (id, property_id, name, type, stockroom_property_id, stockroom_property_name) VALUES (?, ?, ?, ?, ?, ?)').run(hydBar, hydProp, 'Rooftop Bar', 'bar', null, 'Rooftop Bar');
  db.prepare('INSERT INTO outlets (id, property_id, name, type, stockroom_property_id, stockroom_property_name) VALUES (?, ?, ?, ?, ?, ?)').run(blrCafe, blrProp, 'All-Day Café', 'cafe', null, 'All-Day Café');

  const outlets = [hydRest, hydBar, blrCafe];
  for (const outletId of outlets) {
    for (let i = 1; i <= 8; i++) {
      db.prepare('INSERT INTO tables (id, outlet_id, number, capacity, status) VALUES (?, ?, ?, ?, ?)').run(
        uuid(), outletId, i, i <= 4 ? 4 : 6, 'free'
      );
    }
  }

  const mods = [
    { id: uuid(), name: 'Extra sauce', price: 0 },
    { id: uuid(), name: 'No cheese', price: 0 },
    { id: uuid(), name: 'Extra spicy', price: 0 },
    { id: uuid(), name: 'Gluten free', price: 50 },
  ];
  for (const m of mods) {
    db.prepare('INSERT INTO modifiers (id, name, price_delta) VALUES (?, ?, ?)').run(m.id, m.name, m.price);
  }

  const menus = {
    [hydRest]: [
      { name: 'Butter Chicken', price: 420, category: 'Mains', cgst: 2.5, sgst: 2.5 },
      { name: 'Dal Makhani', price: 280, category: 'Mains', cgst: 2.5, sgst: 2.5 },
      { name: 'Paneer Tikka', price: 320, category: 'Starters', cgst: 2.5, sgst: 2.5 },
      { name: 'Garlic Naan', price: 60, category: 'Breads', cgst: 2.5, sgst: 2.5 },
      { name: 'Mango Lassi', price: 120, category: 'Beverages', cgst: 9, sgst: 9 },
      { name: 'Masala Chai', price: 80, category: 'Beverages', cgst: 2.5, sgst: 2.5 },
    ],
    [hydBar]: [
      { name: 'Classic Mojito', price: 450, category: 'Cocktails', cgst: 9, sgst: 9 },
      { name: 'Whiskey Sour', price: 550, category: 'Cocktails', cgst: 9, sgst: 9 },
      { name: 'Bar Snacks Platter', price: 380, category: 'Snacks', cgst: 2.5, sgst: 2.5 },
      { name: 'Virgin Colada', price: 280, category: 'Mocktails', cgst: 9, sgst: 9 },
    ],
    [blrCafe]: [
      { name: 'Avocado Toast', price: 320, category: 'Breakfast', cgst: 2.5, sgst: 2.5 },
      { name: 'Cappuccino', price: 180, category: 'Coffee', cgst: 2.5, sgst: 2.5 },
      { name: 'Club Sandwich', price: 350, category: 'Mains', cgst: 2.5, sgst: 2.5 },
      { name: 'Blueberry Muffin', price: 150, category: 'Bakery', cgst: 2.5, sgst: 2.5 },
    ],
  };

  const menuItemIds = {};
  for (const [outletId, items] of Object.entries(menus)) {
    menuItemIds[outletId] = [];
    for (const item of items) {
      const id = uuid();
      menuItemIds[outletId].push(id);
      db.prepare(
        'INSERT INTO menu_items (id, outlet_id, name, price, category, cgst_rate, sgst_rate) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, outletId, item.name, item.price, item.category, item.cgst, item.sgst);

      for (const mod of mods.slice(0, 3)) {
        db.prepare('INSERT INTO menu_item_modifiers (menu_item_id, modifier_id) VALUES (?, ?)').run(id, mod.id);
      }
    }
  }

  const butterChickenId = menuItemIds[hydRest][0];
  db.prepare(
    'INSERT INTO stock_items (id, outlet_id, name, quantity, low_threshold, menu_item_id) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(uuid(), hydRest, 'Butter Chicken Stock', 5, 10, butterChickenId);

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yDate = yesterday.toISOString().split('T')[0];
  db.prepare(
    'INSERT INTO z_reports (id, outlet_id, date, total_sales, cash_total, card_total, upi_total, order_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(uuid(), hydRest, yDate, 45200, 12000, 22000, 11200, 38, now());
  db.prepare(
    'INSERT INTO z_reports (id, outlet_id, date, total_sales, cash_total, card_total, upi_total, order_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(uuid(), blrCafe, yDate, 28100, 8000, 12100, 8000, 24, now());

  seedUsers(brandId, hydRest, hydBar, blrCafe);

  console.log('Seed complete.');
  console.log('Brand:', brandId);
  console.log('Outlets:', { hydRest, hydBar, blrCafe });
  console.log('Demo logins: aarav/waiter123 · priya/kds123 · deepak/cashier123 · sunita/manager123 · admin/admin123');
}

if (require.main === module) seed();
module.exports = { seed, seedUsersFromDb };
