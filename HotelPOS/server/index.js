const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const { initDb, getDb } = require('./db');
const { seed, seedUsersFromDb } = require('./seed');
const createRoutes = require('./routes/api');
const { createAuthRoutes } = require('./middleware/auth');
const { getUserFromToken, canAccessRole, canAccessOutlet } = require('./services/auth');
const { getOutletSnapshot, prepareServiceState, bumpOrder } = require('./services/orders');

const PORT = process.env.PORT || 3001;

async function start() {
  const db = await initDb();
  const brandCount = db.prepare('SELECT COUNT(*) as c FROM brands').get();
  if (brandCount.c === 0) seed();

  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get();
  if (userCount.c === 0) seedUsersFromDb();

  const prep = prepareServiceState();
  console.log(`Service state ready (closed ${prep.abandoned} empty + ${prep.duplicates} duplicate orders).`);

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: '*', methods: ['GET', 'POST', 'PATCH'] },
    pingInterval: 5000,
    pingTimeout: 3000,
  });

  app.use(cors());
  app.use(express.json());

  function broadcast(room, event, data) {
    io.to(room).emit(event, { ...data, _ts: Date.now() });
  }

  app.use('/api/auth', createAuthRoutes());
  app.use('/api', createRoutes(broadcast));

  const clientDist = path.join(__dirname, '..', 'client', 'dist');
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    const indexPath = path.join(clientDist, 'index.html');
    const fs = require('fs');
    if (fs.existsSync(indexPath)) {
      res.sendFile(indexPath);
    } else {
      next();
    }
  });

  io.on('connection', (socket) => {
    socket.on('join', ({ outletId, brandId, role, token }) => {
      const user = token ? getUserFromToken(token) : null;
      if (!user) {
        socket.emit('auth:error', { error: 'Login required' });
        return;
      }
      if (role && !canAccessRole(user, role)) {
        socket.emit('auth:error', { error: 'Not authorized for this view' });
        return;
      }
      if (outletId && !canAccessOutlet(user, outletId)) {
        socket.emit('auth:error', { error: 'Not authorized for this outlet' });
        return;
      }

      socket.data.user = user;
      if (outletId) {
        socket.join(outletId);
        socket.data.outletId = outletId;
        socket.data.role = role;
        socket.emit('snapshot', getOutletSnapshot(outletId));
      }
      if (brandId || user.brandId) {
        const bId = brandId || user.brandId;
        socket.join(`brand:${bId}`);
        socket.data.brandId = bId;
      }
    });

    socket.on('kds:bump', ({ orderId }) => {
      const user = socket.data.user;
      if (!user || !canAccessRole(user, 'kds')) return;

      const outletId = socket.data.outletId;
      if (!outletId || !orderId) return;

      const result = bumpOrder(orderId);
      if (!result) return;

      broadcast(outletId, 'order:updated', result.order);
      broadcast(outletId, 'order:bumped', { orderId: result.order.id, tableId: result.tableId });
      broadcast(outletId, 'table:updated', { id: result.tableId, status: result.tableStatus });
    });

    socket.on('disconnect', () => {});
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is in use. Run: npm run predev   then: npm run dev`);
      process.exit(1);
    }
    throw err;
  });

  server.listen(PORT, () => {
    console.log(`HotelPOS server running on http://localhost:${PORT}`);
  });
}

start().catch(console.error);
