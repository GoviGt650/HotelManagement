# HotelPOS · EatGood Build-a-thon

A connected hotel restaurant POS with four real-time surfaces sharing one source of truth.

## Quick Start

```bash
npm install
cd client && npm install && cd ..
npm run dev
```

- **App home:** http://localhost:5173
- **API + WebSocket:** http://localhost:3001

**Restart the server** after pulling changes (`Ctrl+C` then `npm run dev` again).

If all tables show occupied with no active service, run `npm run reset` then restart.

## Login (each surface requires its role)

| Surface | Username | Password | Department |
|---------|----------|----------|------------|
| Waiter | `aarav` | `waiter123` | Floor Service |
| KDS | `priya` | `kds123` | Kitchen |
| Cashier | `deepak` | `cashier123` | Cashier |
| Manager | `sunita` | `manager123` | Management |
| Admin (all views) | `admin` | `admin123` | Administration |

Managers add staff under **Manager → Staff** tab (department + outlet assignment).

## Demo Flow (under 2 minutes)

1. **Waiter** (`/waiter`) — Select outlet → tap a free table → add items with modifiers → **Fire → Kitchen**
2. **KDS** (`/kds`) — Same outlet → ticket appears instantly → ages visually → **BUMP COMPLETE** (or press Space)
3. **Cashier** (`/cashier`) — Select table → split bill → pay (Cash/Card/UPI) → receipt prints
4. **Manager** (`/manager`) — Live summary across Hyderabad + Bengaluru outlets

## Architecture

| Layer | Choice | Why |
|-------|--------|-----|
| Transport | **WebSocket (Socket.io)** | Sub-second push to all clients in an outlet room; snapshot on reconnect |
| Source of truth | **SQLite server DB** | Single writer; clients are views; offline ops queue and sync on reconnect |
| Tenancy | **Brand → Property → Outlet** | API scoped by `outletId`; manager reads across brand via `brandId` room |
| Offline | **IndexedDB queue** | Waiter queues add/fire ops; batch sync endpoint reconciles on reconnect |

## Surfaces

- **Waiter** — Floor plan, 2-tap order flow, item-level kitchen status, offline queue
- **KDS** — Ticket queue with age coloring, touch-free bump (Space key + large button)
- **Cashier** — Split bills, CGST+SGST, mock payments, Z-report
- **Manager** — Multi-outlet live stats, top items, Z-report reconciliation, discount approval gate

## Stretch

Butter Chicken at Skyline Restaurant has low stock (5 units, threshold 10) — it shows as **Out of stock** on the waiter menu.

See **[DOCUMENTATION.md](./DOCUMENTATION.md)** for full architecture, flow, and file reference.

- Real-time: orders propagate via Socket.io outlet rooms (`<1s`)
- Conflict resolution: server wins; offline batch sync merges queued ops
- Permissions: discounts blocked until manager approves on `/manager`
