const {
  login,
  getUserFromToken,
  destroySession,
  canAccessRole,
  canAccessOutlet,
  listUsers,
  createUser,
  updateUser,
  DEPARTMENTS,
} = require('../services/auth');

function extractToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  return req.headers['x-auth-token'] || null;
}

function attachUser(req, _res, next) {
  const token = extractToken(req);
  req.token = token;
  req.user = token ? getUserFromToken(token) : null;
  next();
}

function requireAuth(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Login required' });
    if (roles.length && !roles.some((r) => canAccessRole(req.user, r))) {
      return res.status(403).json({ error: 'Not authorized for this action' });
    }
    next();
  };
}

function requireOutletAccess(req, res, next) {
  const outletId = req.params.outletId || req.body.outletId;
  if (outletId && !canAccessOutlet(req.user, outletId)) {
    return res.status(403).json({ error: 'Not authorized for this outlet' });
  }
  next();
}

function createAuthRoutes() {
  const router = require('express').Router();

  router.post('/login', (req, res) => {
    const { username, password, role } = req.body;
    const result = login(username, password);
    if (result.error) return res.status(401).json(result);
    if (role && !canAccessRole(result.user, role)) {
      destroySession(result.token);
      return res.status(403).json({ error: `Account is not authorized for ${role} access` });
    }
    res.json(result);
  });

  router.post('/logout', (req, res) => {
    if (req.token) destroySession(req.token);
    res.json({ ok: true });
  });

  router.get('/me', attachUser, (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not logged in' });
    res.json({ user: req.user });
  });

  router.get('/departments', (_req, res) => {
    res.json(DEPARTMENTS);
  });

  router.get('/users', attachUser, requireAuth('manager', 'admin'), (req, res) => {
    res.json(listUsers(req.user.brandId));
  });

  router.post('/users', attachUser, requireAuth('manager', 'admin'), (req, res) => {
    const { username, password, name, role, outletId, department } = req.body;
    if (!username || !password || !name || !role) {
      return res.status(400).json({ error: 'username, password, name, and role are required' });
    }
    const result = createUser({
      username,
      password,
      name,
      role,
      outletId,
      brandId: req.user.brandId,
      department,
    });
    if (result.error) return res.status(400).json(result);
    res.status(201).json(result);
  });

  router.patch('/users/:id', attachUser, requireAuth('manager', 'admin'), (req, res) => {
    const result = updateUser(req.params.id, req.user.brandId, req.body);
    if (result.error) return res.status(404).json(result);
    res.json(result);
  });

  return router;
}

module.exports = {
  attachUser,
  requireAuth,
  requireOutletAccess,
  extractToken,
  createAuthRoutes,
  getUserFromToken,
};
