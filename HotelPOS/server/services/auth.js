const crypto = require('crypto');
const { v4: uuid } = require('uuid');
const { getDb } = require('../db');

const db = () => getDb();
const sessions = new Map();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const DEPARTMENTS = {
  waiter: 'Floor Service',
  kds: 'Kitchen',
  cashier: 'Cashier',
  manager: 'Management',
  admin: 'Administration',
};

const ROLE_ROUTES = {
  waiter: '/waiter',
  kds: '/kds',
  cashier: '/cashier',
  manager: '/manager',
  admin: '/manager',
};

function hashPassword(password) {
  return crypto.createHash('sha256').update(`${password}:hotelpos`).digest('hex');
}

function createToken() {
  return crypto.randomBytes(32).toString('hex');
}

function getUserById(id) {
  const row = db().prepare('SELECT id, username, name, role, outlet_id, brand_id, department, active FROM users WHERE id = ?').get(id);
  return row || null;
}

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    outletId: user.outlet_id,
    brandId: user.brand_id,
    department: user.department,
    active: !!user.active,
  };
}

function createSession(user) {
  const token = createToken();
  sessions.set(token, {
    userId: user.id,
    role: user.role,
    outletId: user.outlet_id,
    brandId: user.brand_id,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}

function getSession(token) {
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session;
}

function destroySession(token) {
  sessions.delete(token);
}

function login(username, password) {
  const user = db().prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(username);
  if (!user || user.password_hash !== hashPassword(password)) {
    return { error: 'Invalid username or password' };
  }
  const token = createSession(user);
  return { token, user: sanitizeUser(user) };
}

function getUserFromToken(token) {
  const session = getSession(token);
  if (!session) return null;
  const user = getUserById(session.userId);
  if (!user || !user.active) {
    destroySession(token);
    return null;
  }
  return sanitizeUser(user);
}

function canAccessRole(user, requiredRole) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role === requiredRole) return true;
  if (requiredRole === 'manager' && user.role === 'manager') return true;
  return false;
}

function canAccessOutlet(user, outletId) {
  if (!user || !outletId) return false;
  if (user.role === 'admin' || user.role === 'manager') {
    const row = db().prepare(
      'SELECT o.id FROM outlets o JOIN properties p ON p.id = o.property_id WHERE o.id = ? AND p.brand_id = ?'
    ).get(outletId, user.brandId);
    return !!row;
  }
  return user.outletId === outletId;
}

function listUsers(brandId) {
  return db()
    .prepare('SELECT id, username, name, role, outlet_id, brand_id, department, active, created_at FROM users WHERE brand_id = ? ORDER BY department, name')
    .all(brandId)
    .map(sanitizeUser);
}

function createUser({ username, password, name, role, outletId, brandId, department }) {
  const existing = db().prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) return { error: 'Username already exists' };

  const id = uuid();
  const dept = department || DEPARTMENTS[role] || role;
  db().prepare(
    'INSERT INTO users (id, username, password_hash, name, role, outlet_id, brand_id, department, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
  ).run(id, username, hashPassword(password), name, role, outletId || null, brandId, dept, new Date().toISOString());

  return { user: sanitizeUser(getUserById(id)) };
}

function updateUser(id, brandId, updates) {
  const user = db().prepare('SELECT * FROM users WHERE id = ? AND brand_id = ?').get(id, brandId);
  if (!user) return { error: 'User not found' };

  if (updates.active !== undefined) {
    db().prepare('UPDATE users SET active = ? WHERE id = ?').run(updates.active ? 1 : 0, id);
  }
  if (updates.role) {
    db().prepare('UPDATE users SET role = ?, department = ? WHERE id = ?').run(
      updates.role,
      updates.department || DEPARTMENTS[updates.role] || updates.role,
      id
    );
  }
  if (updates.outletId !== undefined) {
    db().prepare('UPDATE users SET outlet_id = ? WHERE id = ?').run(updates.outletId || null, id);
  }
  if (updates.password) {
    db().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(updates.password), id);
  }
  if (updates.name) {
    db().prepare('UPDATE users SET name = ? WHERE id = ?').run(updates.name, id);
  }

  return { user: sanitizeUser(getUserById(id)) };
}

module.exports = {
  hashPassword,
  DEPARTMENTS,
  ROLE_ROUTES,
  login,
  getUserFromToken,
  getSession,
  destroySession,
  canAccessRole,
  canAccessOutlet,
  listUsers,
  createUser,
  updateUser,
  sanitizeUser,
};
