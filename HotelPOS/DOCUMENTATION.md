# HotelPOS — Complete Documentation

EatGood build-a-thon · Multi-surface hotel restaurant POS with real-time sync across Waiter, Kitchen, Cashier, and Manager views.

---

## Table of Contents

1. [Overview](#overview)
2. [Tech Stack](#tech-stack)
3. [Architecture](#architecture)
4. [Service Flow (End to End)](#service-flow-end-to-end)
5. [Table & Order State Machine](#table--order-state-machine)
6. [Real-Time Sync](#real-time-sync)
7. [Authentication & Roles](#authentication--roles)
8. [Project Structure](#project-structure)
9. [Key Files Reference](#key-files-reference)
10. [API Overview](#api-overview)
11. [Running the Project](#running-the-project)
12. [Demo Accounts](#demo-accounts)

---

## Overview

HotelPOS connects **four professional surfaces** to one shared backend:

| Surface | User | Device | Purpose |
|---------|------|--------|---------|
| **Waiter** | Floor staff | Mobile | Open tables, take orders, fire to kitchen |
| **KDS** | Kitchen | Large screen | Ticket queue, age tracking, bump complete |
| **Cashier** | Billing | Tablet/desktop | Split bills, CGST/SGST, payments, Z-report |
| **Manager** | Chain F&B | Phone/web | Multi-outlet dashboard, approvals, staff management |

**Core principle:** One source of truth (SQLite on server). All clients are views that subscribe to live updates via WebSocket.

---

## Tech Stack

| Layer | Technology | Why |
|-------|------------|-----|
| **Frontend** | React 18 + Vite | Fast dev, component model for 4 surfaces |
| **Routing** | React Router 7 | Separate routes per surface |
| **Backend** | Node.js + Express | REST API for mutations |
| **Real-time** | Socket.io | Sub-second push to outlet-scoped rooms |
| **Database** | sql.js (SQLite WASM) | No native build tools; file-persisted |
| **Offline (Waiter)** | IndexedDB | Queue ops when Wi-Fi drops; batch sync on reconnect |
| **Auth** | Session tokens (in-memory + localStorage) | Role-gated access per surface |

---

## Architecture

```
┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐
│   Waiter    │  │     KDS     │  │   Cashier   │  │   Manager   │
│  (React)    │  │  (React)    │  │  (React)    │  │  (React)    │
└──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘
       │                │                │                │
       └────────────────┴────────┬───────┴────────────────┘
                                 │
                    REST /api  +  WebSocket (Socket.io)
                                 │
                    ┌────────────▼────────────┐
                    │   Express Server        │
                    │   server/index.js       │
                    ├─────────────────────────┤
                    │  routes/api.js          │
                    │  middleware/auth.js     │
                    │  services/orders.js     │
                    │  services/auth.js       │
                    └────────────┬────────────┘
                                 │
                    ┌────────────▼────────────┐
                    │  SQLite (hotelpos.db)   │
                    └─────────────────────────┘
```

### Multi-tenancy

```
Brand (EatGood Hotels)
 └── Property (Hyderabad, Bengaluru)
      └── Outlet (Skyline Restaurant, Rooftop Bar, All-Day Café)
           └── Tables, Menu, Orders, Staff
```

- **Waiter / KDS / Cashier** → scoped to one `outlet_id`
- **Manager / Admin** → read across all outlets in `brand_id`

---

## Service Flow (End to End)

### 1. Waiter opens a table
1. Waiter logs in → outlet auto-assigned for staff
2. Taps a **free** table on floor plan
3. Server creates `orders` row, sets table → `occupied`
4. WebSocket broadcasts `order:created` + `table:updated`

### 2. Waiter adds items & fires
1. Select menu item → optional modifiers → **Add to order**
2. Items stored as `order_items` with status `pending`
3. **Fire → Kitchen** sets items to `sent`, order gets `fired_at`, table → `kitchen`
4. Broadcast: `order:fired`

### 3. Kitchen (KDS) prepares & bumps
1. KDS shows only tickets with items in `sent` or `preparing`
2. Chef clicks **BUMP COMPLETE** (or Space key)
3. Items → `ready`, table → `ready`, ticket **removed from KDS**
4. Broadcast: `order:bumped`, `table:updated`, `order:updated`
5. Waiter sees items as **Ready** on floor plan

### 4. Cashier bills & pays
1. Cashier selects open table from list
2. Bill computed with **CGST + SGST** per item rate
3. Optional split bill (2–4 way), payment method (Cash/Card/UPI)
4. On full payment: order → `closed`, table → `free`
5. Receipt displayed; broadcast `order:closed`

### Manager monitors
1. Live revenue, active tables, kitchen backlog per outlet
2. **Sales tab** — custom date range, top products, outlet breakdown, daily revenue
3. Approves discount/refund requests from cashier
4. Adds staff under **Staff** tab (department + outlet)

---

## Table & Order State Machine

### Table statuses

| Status | Meaning |
|--------|---------|
| `free` | No open order — waiter can seat new guests |
| `occupied` | Order open, not yet sent to kitchen |
| `kitchen` | Order fired; kitchen working on items |
| `ready` | Kitchen bumped; food ready for service |

Table status is **derived** from the open order via `updateTableStatus()` in `server/services/orders.js`. Every snapshot load reconciles tables with actual open orders.

### Order item statuses

| Status | Visible on KDS | Visible to Waiter |
|--------|----------------|-------------------|
| `pending` | No | Not sent |
| `sent` | Yes | In kitchen |
| `preparing` | Yes | Preparing |
| `ready` | No (bumped) | Ready |
| `completed` | No | Served |

---

## Real-Time Sync

**Transport:** Socket.io WebSocket (fallback: polling)

**Rooms:**
- `{outletId}` — waiter, KDS, cashier for same outlet
- `brand:{brandId}` — manager approvals

**Key events:**

| Event | When |
|-------|------|
| `order:created` | Table opened |
| `order:fired` | Sent to kitchen |
| `order:updated` | Items added or status changed |
| `order:bumped` | Kitchen completed ticket |
| `order:closed` | Payment complete |
| `table:updated` | Floor plan status changed |
| `approval:requested` | Discount needs manager |
| `sync:complete` | Offline batch synced |

**Offline (Waiter):** Operations queued in IndexedDB (`client/src/lib/offline.js`), flushed via `POST /api/sync/batch` on reconnect.

---

## Authentication & Roles

| Role | Access |
|------|--------|
| `waiter` | Open tables, add items, fire orders |
| `kds` | View kitchen queue, bump tickets |
| `cashier` | Billing, split, pay, Z-report |
| `manager` | Chain dashboard, approvals, staff CRUD |
| `admin` | All of the above |

Login: `POST /api/auth/login` with `{ username, password, role }`.

---

## Project Structure

```
hotelpos/
├── package.json
├── DOCUMENTATION.md          ← this file
├── scripts/free-ports.js
├── server/
│   ├── index.js              # Express + Socket.io entry
│   ├── db.js                 # SQLite schema
│   ├── seed.js               # Demo data
│   ├── middleware/auth.js
│   ├── routes/api.js
│   └── services/
│       ├── orders.js
│       └── auth.js
└── client/src/
    ├── App.jsx
    ├── pages/                # Waiter, KDS, Cashier, Manager
    ├── hooks/useSocket.js
    ├── lib/api.js
    └── context/AuthContext.jsx
```

---

## Key Files Reference

| File | Responsibility |
|------|----------------|
| `server/services/orders.js` | Orders, bills, table status, bump, reconcile |
| `server/routes/api.js` | REST endpoints + role guards |
| `client/src/pages/Waiter.jsx` | Floor plan, menu, offline queue |
| `client/src/pages/KDS.jsx` | Kitchen tickets; removes on bump |
| `client/src/pages/Cashier.jsx` | Billing, CGST/SGST, split pay |
| `client/src/pages/Manager.jsx` | Chain view, staff, approvals |

---

## Running the Project

```bash
npm run dev
```

- App: http://localhost:5173
- API: http://localhost:3001

To clear stale test orders and reset all tables to **free**:

```bash
npm run reset
```

Then restart `npm run dev`.

---

## Demo Accounts

| Surface | Username | Password |
|---------|----------|----------|
| Waiter | `aarav` | `waiter123` |
| KDS | `priya` | `kds123` |
| Cashier | `deepak` | `cashier123` |
| Manager | `sunita` | `manager123` |
| Admin | `admin` | `admin123` |
