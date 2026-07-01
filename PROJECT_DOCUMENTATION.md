# Hotel Management System — Complete Project Documentation

> **Purpose:** This document explains all integration and enhancement work done on the combined **HotelPOS** + **StockRoom** system. It is split by project owner, includes a unified technical overview, and ends with **interview questions and answers** you can use to explain the work in interviews.

---

## Table of contents

1. [Project ownership](#1-project-ownership)
2. [What we built (executive summary)](#2-what-we-built-executive-summary)
3. [Tech stack](#3-tech-stack)
4. [Combined system architecture](#4-combined-system-architecture)
5. [HotelPOS — your project (work done)](#5-hotelpos--your-project-work-done)
6. [StockRoom — your friend's project (work done)](#6-stockroom--your-friends-project-work-done)
7. [Shared integration layer](#7-shared-integration-layer)
8. [End-to-end data flows](#8-end-to-end-data-flows)
9. [Menu, recipes, and outlets reference](#9-menu-recipes-and-outlets-reference)
10. [Key APIs](#10-key-apis)
11. [How to run and demo](#11-how-to-run-and-demo)
12. [Important files reference](#12-important-files-reference)
13. [Troubleshooting](#13-troubleshooting)
14. [Interview questions and answers](#14-interview-questions-and-answers)
15. [Future improvements (talking points)](#15-future-improvements-talking-points)

---

## 1. Project ownership

| Project | Owner | Role in the system |
|---------|-------|-------------------|
| **HotelPOS** | **You** | Front-of-house restaurant POS — waiter ordering, kitchen display (KDS), cashier billing, manager view |
| **StockRoom** | **Your friend** | Back-of-house inventory — raw ingredients, recipes, store keeper, chef, F&B manager, purchase console |
| **Integration** | **Both (joint)** | Connects kitchen order completion in HotelPOS to ingredient deduction in StockRoom |

Both apps are **separate microservices** (different frontend + backend ports) that communicate over HTTP and WebSocket.

---

## 2. What we built (executive summary)

We integrated two independently developed applications into one **hotel operations workflow**:

1. **POS → Stock sync:** When the kitchen marks an order as complete (KDS bump) in HotelPOS, StockRoom automatically deducts recipe ingredients from raw stock.
2. **Unified catalog:** A shared `integration/menu-catalog.json` defines outlets, menu items, recipes, and ingredients so both apps stay aligned.
3. **Outlet name alignment:** HotelPOS outlets and StockRoom properties use **identical names** (e.g. `Skyline Restaurant`) — no confusing legacy names like "Grand Hotel Mumbai".
4. **Clean, POS-driven analytics:** Removed fake demo consumption data from StockRoom. Dashboards now show **real** top dishes and top consumed ingredients only from HotelPOS kitchen bumps.
5. **Purchase console fix:** New Order flow lets the purchase manager add ingredients manually, place orders, and **immediately update stock** (receive on place).
6. **Pre-order stock check:** Before a waiter adds an item, HotelPOS calls StockRoom `check-availability` to verify recipe ingredients are in stock.
7. **Manager outlet & menu management:** Create new outlets from Manager → Outlets, link to an existing or new StockRoom property, copy menus, and add/remove menu items (synced to StockRoom).
8. **Unified dev experience:** One command from project root starts both backends and both frontends on a single UI port (`5173`).
9. **DevOps polish:** Fixed port conflicts, Windows compatibility (sql.js instead of native SQLite), startup scripts, and live UI refresh via WebSocket.

**One-line pitch for interviews:**

> *"We built a microservices integration where completing a kitchen order in our POS triggers a webhook to the inventory service, which looks up the dish recipe and deducts raw ingredients from a ledger-based stock system — with real-time UI updates across both apps."*

---

## 3. Tech stack

### HotelPOS (your project)

| Layer | Technology |
|-------|------------|
| Frontend | React, Vite, Socket.IO client |
| Backend | Node.js, Express |
| Database | SQLite via **sql.js** (in-memory/file, no native build) |
| Real-time | Socket.IO (table/order updates) |
| Offline | IndexedDB (waiter offline queue) |
| Ports | Unified UI `5173` (via Vite proxy), Backend `3001` |

### StockRoom (friend's project)

| Layer | Technology |
|-------|------------|
| Frontend | React, TypeScript, Vite, TanStack Query, Tailwind, Socket.IO client |
| Backend | Node.js, Express, TypeScript |
| Database | SQLite via **sql.js** |
| Real-time | Socket.IO (`stock_updated`, `purchase_request_updated`) |
| Ports | Unified UI `5173/stockroom/` (proxied), standalone `5174`, Backend `3002` |

### Unified development (recommended)

| Command | From | What starts |
|---------|------|-------------|
| `npm run dev` | Project root | HotelPOS API `:3001`, StockRoom API `:3002`, HotelPOS UI `:5173`, StockRoom UI proxied at `/stockroom/` |

Vite proxy in `HotelPOS/client/vite.config.js` forwards `/api` → `:3001`, `/stockroom-api` → `:3002`, `/stockroom` → StockRoom frontend.

### Integration

| Component | Technology |
|-----------|------------|
| Sync trigger | HTTP POST (`fetch`) from HotelPOS → StockRoom |
| Catalog source of truth | `integration/menu-catalog.json` (v3) |
| Live refresh | Socket.IO broadcast from StockRoom backend |

---

## 4. Combined system architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         HOTEL MANAGEMENT SYSTEM                          │
├──────────────────────────────┬──────────────────────────────────────────┤
│         HotelPOS (You)       │         StockRoom (Friend)               │
│  ┌──────────┐  ┌──────────┐  │  ┌──────────┐  ┌──────────┐              │
│  │ Waiter   │  │   KDS    │  │  │  Store   │  │  Chef    │              │
│  │ Cashier  │  │ Manager  │  │  │ Manager  │  │ Purchase │              │
│  └────┬─────┘  └────┬─────┘  │  └────┬─────┘  └────┬─────┘              │
│       │             │        │       │             │                     │
│       └──────┬──────┘        │       └──────┬──────┘                     │
│              │               │              │                            │
│       ┌──────▼──────┐        │       ┌──────▼──────┐                     │
│       │ Express API │        │       │ Express API │                     │
│       │  :3001      │        │       │  :3002      │                     │
│       └──────┬──────┘        │       └──────┬──────┘                     │
│              │               │              │                            │
│       ┌──────▼──────┐        │       ┌──────▼──────┐                     │
│       │  SQLite   │        │       │  SQLite   │                         │
│       │ (orders,  │        │       │ (stock    │                         │
│       │  menu)    │        │       │  ledger,  │                         │
│       └───────────┘        │       │  recipes) │                         │
│              │               │       └───────────┘                     │
│              │  Kitchen bump │              ▲                            │
│              └───────────────┼── HTTP POST ─┘                            │
│                              │   /api/pos/order-completed                │
└──────────────────────────────┴──────────────────────────────────────────┘

                    integration/menu-catalog.json
                    (shared outlets, recipes, ingredients)
```

### Design principles used

- **Loose coupling:** HotelPOS does not import StockRoom code. Communication is via REST API only.
- **Fail-safe sync:** Stock sync runs in the background; a StockRoom outage does not block POS order flow.
- **Ledger-based inventory:** Stock quantity is never stored as a single column — it is **derived from transaction sum** (receive, consume, waste, issue, adjust).
- **Name-based mapping:** Dishes are matched by **menu item name** (case-insensitive) between POS and StockRoom.
- **Event-driven UI:** StockRoom frontends subscribe to `stock_updated` WebSocket events for live refresh.

---

## 5. HotelPOS — your project (work done)

### 5.1 Core POS features (existing — your base project)

HotelPOS is a multi-surface restaurant POS:

| Surface | Users | Capabilities |
|---------|-------|--------------|
| **Waiter** | `aarav` | Select outlet, pick table, add menu items, fire to kitchen |
| **KDS (Kitchen)** | `priya` | View tickets, mark preparing/ready, bump complete |
| **Cashier** | `deepak` | Bill, payments, discounts |
| **Manager** | `sunita` | Reports, approvals, **Outlets** tab (create outlets, link StockRoom, manage menu), staff |
| **Admin** | `admin` | Full access |

**Default seeded outlets:**

- Skyline Restaurant
- Rooftop Bar
- All-Day Café

Additional outlets can be created at runtime via **Manager → Outlets** (see §5.4).

### 5.2 Integration work added to HotelPOS

#### A. StockRoom client service

**File:** `HotelPOS/server/services/stockroom.js`

When the kitchen completes items, HotelPOS calls StockRoom:

```javascript
POST http://localhost:3002/api/pos/order-completed
{
  "propertyName": "Skyline Restaurant",   // same as outlet name
  "posOrderId": "<order-uuid>",
  "items": [
    { "name": "Butter Chicken", "quantity": 2 }
  ]
}
```

Key functions:
- `resolveStockroomPropertyName(outletId)` — uses `outlets.stockroom_property_name` if set, else outlet name (1:1 legacy mapping)
- `checkIngredientStock()` / `ensureCanOrderItem()` — **pre-order** stock check via `POST /api/pos/check-availability`
- `listStockroomProperties()` / `createStockroomProperty()` — used by Manager outlet UI
- `syncMenuItemToStockroom()` — registers new menu items in StockRoom when added from Manager
- `notifyOrderCompleted(outletId, orderId, items)` — **post-kitchen** deduction via `POST /api/pos/order-completed`

#### B. Integration config

**File:** `HotelPOS/server/config/stockroom.js`

- `STOCKROOM_URL` — default `http://127.0.0.1:3002`
- `STOCKROOM_ENABLED` — set `false` to disable sync
- Loads `integration/menu-catalog.json` for menu item aliases (if any)

#### C. Pre-order stock gate (before item is added)

**Files:** `HotelPOS/server/routes/api.js`, `HotelPOS/server/services/stockroom.js`

When waiter adds an item (`POST /api/orders/:id/items`) or offline sync replays an add:

1. Check POS demo stock (`stock_items` table) if linked
2. Call StockRoom `POST /api/pos/check-availability` with property name + dish name + quantity
3. StockRoom loads recipe ingredients and compares to ledger balance
4. If short → return `409`-style error to waiter with shortage message
5. If StockRoom unreachable → block order (fail closed in dev)

**Note:** Offline waiter queue skips live check until reconnect sync.

#### D. Trigger points (kitchen bump — stock deduction)

**File:** `HotelPOS/server/services/orders.js` — `bumpOrder()`

When KDS bumps all items on a ticket (`POST /orders/:orderId/bump-all`), all items with status `sent` or `preparing` are marked `ready` and sent to StockRoom.

**File:** `HotelPOS/server/routes/api.js` — individual item bump

When a single order item is patched to `ready` (`PATCH /order-items/:itemId/status`), that one item triggers sync.

**Important:** Kitchen bump sync is **non-blocking** — uses `.catch()` so StockRoom failures don't crash POS.

#### E. Manager — outlet & menu management

**UI:** `HotelPOS/client/src/components/OutletManagement.jsx` (Manager → **Outlets** tab)

| Feature | Description |
|---------|-------------|
| Create outlet | Name, type, hotel property, table count, optional menu copy from existing outlet |
| Link StockRoom | Attach to **existing** StockRoom property (dropdown) or **create new** property via API |
| List outlets | Shows StockRoom link per outlet |
| Add menu item | Name, price, category, CGST/SGST — syncs dish name to linked StockRoom property |
| Remove menu item | Deletes or marks unavailable if in active orders |

**DB:** `outlets` table columns `stockroom_property_id`, `stockroom_property_name` (migration in `db.js`).

**APIs:**
- `GET /api/stockroom/properties` — list StockRoom properties (with ID backfill from names)
- `GET/POST /api/brands/:brandId/outlets` — list/create outlets
- `POST/DELETE /api/outlets/:outletId/menu/items` — menu CRUD

**Services:** `HotelPOS/server/services/outlets.js`, `HotelPOS/server/services/menu.js`

#### F. Billing — CGST / SGST

**File:** `HotelPOS/server/services/orders.js` — `computeBill()`

Each menu item stores `cgst_rate` and `sgst_rate` (default 2.5% each = 5% GST on food; bar items may use 9% + 9% = 18%).

```
lineSubtotal = (unit_price + modifiers) × quantity
CGST = lineSubtotal × cgst_rate / 100
SGST = lineSubtotal × sgst_rate / 100
Total = subtotal + CGST + SGST
```

#### G. KDS ticket aging

**File:** `HotelPOS/client/src/pages/KDS.jsx`

| Time since fired | UI |
|------------------|-----|
| 5+ min | Timer turns orange |
| 10+ min | Timer turns red; card yellow border |
| 15+ min | Card red border + pulse animation |

#### H. DevOps / stability (HotelPOS side)

- Port cleanup (`scripts/free-ports.js` at root and per-app) — frees 3001, 3002, 5173, 5174, 5175
- Vite proxy: `/api`, `/socket.io`, `/stockroom-api`, `/stockroom`
- `npm run reset` — reset stuck tables/orders
- `npm run seed` — re-seed demo data

### 5.3 What you can say you own (HotelPOS)

- Full POS workflow: waiter → kitchen → cashier
- Order lifecycle, KDS bump logic, CGST/SGST billing
- **Outbound StockRoom integration** — pre-order check + post-kitchen deduction
- **Manager outlet & menu management** with StockRoom linking
- Waiter offline queue (IndexedDB)
- Real-time table/order Socket.IO broadcasts on POS side

---

## 6. StockRoom — your friend's project (work done)

### 6.1 Core StockRoom features (existing — friend's base project)

StockRoom manages **raw ingredient inventory** (not finished menu items):

| Surface | URL | Role |
|---------|-----|------|
| Store keeper | `/store` | Receive deliveries, issue to kitchen, wastage, stock counts |
| Chef | `/chef` | View stock, raise purchase requests |
| F&B Manager | `/manager` | Dashboard, approvals, reconciliation |
| Purchase | `/purchase` | Chain stock view, approved requests, orders, new order |

**Stock model:**
- Ingredients with base units (g, ml, piece)
- Unit conversions (kg → g, litre → ml)
- Par levels and reorder quantities
- Recipes linked to menu items
- Transaction ledger (`receive`, `consume`, `issue`, `waste`, `adjust`)

### 6.2 Integration work added to StockRoom

#### A. POS webhook endpoint

**File:** `StockRoom/backend/src/routes/pos.ts`

- `POST /api/pos/check-availability` — **pre-order** ingredient check (called by HotelPOS before adding item)
- `POST /api/pos/order-completed` — main HotelPOS integration endpoint (kitchen bump deduction)
- `POST /api/pos/dish-prepared` — single-dish test/manual endpoint

**File:** `StockRoom/backend/src/routes/properties.ts`

- `GET /api/properties` — list properties (outlets)
- `POST /api/properties` — create property + default store/chef/manager users (used when Manager creates new StockRoom link)

**File:** `StockRoom/backend/src/routes/recipes.ts`

- `POST /api/recipes/:propertyId/menu-items` — register POS menu item (no recipe yet)
- `DELETE /api/recipes/:propertyId/menu-items` — remove untracked menu item by name

**File:** `StockRoom/backend/src/services/posIntegration.ts`

Flow for each dish in the order:
1. Resolve property by name
2. Find menu item by name in StockRoom
3. Load recipe ingredients
4. Create `service_log` with `source = 'pos_event'`
5. Record `consume` transactions on stock ledger (negative quantity)
6. Refresh low-stock alerts
7. Emit `stock_updated` via WebSocket

#### B. Menu catalog sync on startup

**File:** `StockRoom/backend/src/db/syncMenuCatalog.ts`

On every backend start:
1. Read `integration/menu-catalog.json`
2. Create/rename properties to match outlet names
3. Ensure all ingredients exist per outlet
4. Create recipes and menu items
5. Seed opening stock for new ingredients
6. Rename legacy items (e.g. `Black Lentils` → `Dal (Black Lentils)`)

**Startup sequence** (`StockRoom/backend/src/index.ts`):
```
initDb() → initSchema() → seedData() → cleanDemoData() → syncMenuCatalog()
```

#### C. Demo data cleanup

**File:** `StockRoom/backend/src/db/cleanDemoData.ts`

Removes fake seeded data so analytics reflect **real POS activity only**:
- Fake end-of-service consumption
- Fake wastage notes
- Manual service logs
- Menu items not in the shared catalog

#### D. POS-focused dashboard and UI

**Files:**
- `StockRoom/backend/src/routes/dashboard.ts` — POS-only queries for `topDishes`, `topConsumed`, `recentPosActivity`
- `StockRoom/frontend/src/pages/ManagerDashboard.tsx` — KPIs from POS events
- `StockRoom/frontend/src/pages/StoreApp.tsx`, `ChefView.tsx` — POS activity feed
- `StockRoom/frontend/src/components/PosActivityFeed.tsx` — shared activity component
- `StockRoom/frontend/src/pages/Home.tsx` — explains HotelPOS sync to users

#### E. Purchase console — New Order fix

**Problem:** New Order only worked with pre-approved chef requests; manual orders did not update stock.

**Solution:**

**Backend** — `StockRoom/backend/src/services/purchaseOrderService.ts`:
- `createPurchaseOrder()` accepts direct `items[]` OR `requestIds[]`
- `receiveImmediately: true` (default) calls `receivePurchaseOrder()` → records `receive` transactions → stock increases
- `POST /api/purchase-orders/:id/receive` for pending orders

**Frontend** — `StockRoom/frontend/src/pages/PurchaseConsole.tsx`:
- Outlet dropdown filter (Skyline / Rooftop / All-Day Café)
- Ingredient picker with current stock display
- "Add low-stock items" helper
- **Place order & update stock** button
- Orders tab shows `complete` / "Stock received"
- WebSocket + query invalidation refreshes Chain Stock

#### F. Outlet alignment

Renamed StockRoom properties to match HotelPOS exactly:

| Before (legacy) | After |
|-----------------|-------|
| Grand Hotel Mumbai | Skyline Restaurant |
| Bay View Hotel Goa | All-Day Café |
| (various) | Rooftop Bar |

#### G. DevOps / stability (StockRoom side)

- Switched to **sql.js** — works on Windows without C++ build tools
- Port cleanup (`StockRoom/scripts/free-ports.js`) — frees 3002 and 5174
- Fixed ManagerDashboard crash (API response shape mismatches)
- WebSocket mutating paths include `/api/purchase-orders` and `/api/pos`

### 6.3 What your friend owns (StockRoom)

- Ingredient ledger, recipes, par levels, alerts
- Store/Chef/Manager/Purchase UI surfaces
- **Inbound POS webhook** and recipe-based deduction
- Purchase request → purchase order workflow
- Dashboard analytics and reconciliation

---

## 7. Shared integration layer

### 7.1 Source of truth: `integration/menu-catalog.json`

Version **3** — defines per outlet:

- `ingredients[]` — name, category, baseUnit, parLevel, reorderQty, vendor, unit conversions
- `menuItems[]` — name, category, sellingPrice, recipe with ingredient quantities (in base units)

Both projects reference this file:
- **HotelPOS:** `HotelPOS/server/config/stockroom.js` (aliases)
- **StockRoom:** `syncMenuCatalog.ts` on startup

### 7.2 Outlet mapping (1:1 by name)

| HotelPOS outlet | StockRoom property |
|-----------------|-------------------|
| Skyline Restaurant | Skyline Restaurant |
| Rooftop Bar | Rooftop Bar |
| All-Day Café | All-Day Café |

No ID mapping table required for seeded outlets — **names must match**. For new outlets, Manager UI stores explicit `stockroom_property_id` + `stockroom_property_name` on the HotelPOS `outlets` row.

### 7.3 Runtime outlet creation (Manager UI)

```
Manager → Outlets → Create outlet
  → HotelPOS: INSERT outlets, tables, optional menu clone
  → StockRoom: link existing property OR POST /api/properties (new)
  → outlets.stockroom_property_id stored for integration
```

New dishes added via Manager → Menu items are POSTed to StockRoom as menu items **without recipe** until defined in catalog or Chef UI — stock check is skipped for those dishes until a recipe exists.

### 7.4 Dish matching rules

A dish syncs from POS → StockRoom when:

1. StockRoom has a menu item with the **same name** (case-insensitive)
2. That menu item has a **linked recipe**
3. All recipe ingredients exist in that property's inventory

If any check fails, the item appears in `skipped[]` in the API response (POS logs a warning, order still succeeds).

---

## 8. End-to-end data flows

### Flow 1: Waiter adds item → pre-order stock check

```
1. Waiter adds "Butter Chicken" × 1 (POST /api/orders/:id/items)
2. HotelPOS ensureCanOrderItem():
     - POS stock_items check (demo)
     - POST StockRoom /api/pos/check-availability
         propertyName: linked StockRoom property
         menuItemName: "Butter Chicken"
         quantity: 1
3. StockRoom checkDishAvailability():
     - menu_items → recipe_id → recipe_ingredients
     - Compare required qty vs ledger balance
4. If OK → save order_item; else 409 error to waiter
5. If StockRoom down → order blocked with error message
```

### Flow 2: Kitchen order → stock deduction (main integration)

```
1. Waiter (HotelPOS) adds "Butter Chicken" × 2 → Fire to kitchen
2. KDS marks ticket → BUMP COMPLETE
3. HotelPOS bumpOrder() collects items with status sent/preparing
4. notifyOrderCompleted() POSTs to StockRoom:
     propertyName: "Skyline Restaurant"
     items: [{ name: "Butter Chicken", quantity: 2 }]
5. StockRoom processPosOrderCompleted():
     - Finds menu item "Butter Chicken"
     - Loads recipe (chicken 250g, tomato 100g, cream 50ml, ...)
     - Multiplies by quantity (×2)
     - Inserts service_log (source: pos_event)
     - Records consume transactions on ledger
6. WebSocket emits stock_updated
7. Store/Chef/Manager/Purchase UIs refresh automatically
```

### Flow 3: Purchase order → stock increase (restock)

```
1. Purchase manager opens /purchase → New Order
2. Selects outlet (e.g. Skyline Restaurant)
3. Picks "Dal (Black Lentils)", qty 5 kg
4. Clicks "Place order & update stock"
5. POST /api/purchase-orders { propertyId, items[], receiveImmediately: true }
6. createPurchaseOrder() creates PO + receivePurchaseOrder()
7. recordTransaction('receive', +5000g) on ledger
8. Chain Stock shows increased Dal quantity
9. PO status = complete
```

### Flow 4: Full inventory loop

```
Purchase (receive) → Stock increases
       ↓
Kitchen bump (consume) → Stock decreases
       ↓
Low stock alert → Chef raises purchase request
       ↓
Manager approves → Purchase manager orders → Stock increases again
```

---

## 9. Menu, recipes, and outlets reference

### Skyline Restaurant (18 ingredients, 6 menu items)

| Menu item | Key ingredients used |
|-----------|---------------------|
| Butter Chicken | Chicken Breast, Tomato, Fresh Cream, Garam Masala, Butter, Onion |
| Dal Makhani | Dal (Black Lentils), Onion, Tomato, Butter, Fresh Cream |
| Paneer Tikka | Paneer, Yogurt, Garam Masala, Cooking Oil, Onion |
| Garlic Naan | All-Purpose Flour, Butter, Garlic, Milk, Salt |
| Mango Lassi | Milk, Yogurt, Mango Pulp, Sugar |
| Masala Chai | Milk, Tea Leaves, Cardamom, Sugar |

### Rooftop Bar (10 ingredients, 4 menu items)

| Menu item | Key ingredients |
|-----------|----------------|
| Classic Mojito | Fresh Mint, Lime Juice, White Rum, Soda Water, Sugar Syrup |
| Whiskey Sour | Whiskey, Lime Juice, Sugar Syrup, Eggs |
| Bar Snacks Platter | Mixed Nuts |
| Virgin Colada | Coconut Cream, Pineapple Juice, Sugar Syrup |

### All-Day Café (ingredients + 4 menu items)

| Menu item | Examples |
|-----------|----------|
| Avocado Toast | Avocado, Bread Loaf, ... |
| Cappuccino | Coffee beans, Milk, ... |
| Club Sandwich | Bread, chicken, ... |
| Blueberry Muffin | Flour, blueberries, ... |

*(Full recipe quantities are in `integration/menu-catalog.json`.)*

---

## 10. Key APIs

### HotelPOS (port 3001)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/api/orders/:orderId/items` | Add item — runs **pre-order** StockRoom check |
| POST | `/api/orders/:orderId/bump-all` | KDS bump — triggers StockRoom deduction |
| PATCH | `/api/order-items/:itemId/status` | Single item ready — triggers sync |
| GET | `/api/stockroom/properties` | List StockRoom properties (Manager) |
| GET | `/api/brands/:brandId/outlets` | List outlets |
| POST | `/api/brands/:brandId/outlets` | Create outlet + StockRoom link |
| POST | `/api/outlets/:outletId/menu/items` | Add menu item (+ StockRoom sync) |
| DELETE | `/api/outlets/:outletId/menu/items/:itemId` | Remove menu item |
| POST | `/api/sync/batch` | Offline waiter replay |

### StockRoom (port 3002)

| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/api/pos/check-availability` | **Pre-order** ingredient availability check |
| POST | `/api/pos/order-completed` | **Kitchen bump** — deduct stock for completed dishes |
| POST | `/api/pos/dish-prepared` | Single dish deduction (testing) |
| GET | `/api/properties` | List outlet properties |
| POST | `/api/properties` | Create new property (Manager outlet flow) |
| POST | `/api/recipes/:propertyId/menu-items` | Register menu item from HotelPOS Manager |
| GET | `/api/stock/:propertyId` | Current stock balances |
| GET | `/api/purchase-orders/chain` | All outlets' stock for purchase console |
| POST | `/api/purchase-orders` | Create order (+ optional immediate receive) |
| POST | `/api/purchase-orders/:id/receive` | Receive pending PO into stock |
| GET | `/api/dashboard/:propertyId` | Manager KPIs (POS-driven) |

### Example: Pre-order check payload

```json
POST /api/pos/check-availability
{
  "propertyName": "Skyline Restaurant",
  "menuItemName": "Butter Chicken",
  "quantity": 1
}
```

### Example: POS webhook payload

```json
POST /api/pos/order-completed
{
  "propertyName": "Skyline Restaurant",
  "posOrderId": "abc-123",
  "items": [
    { "name": "Butter Chicken", "quantity": 1 },
    { "name": "Garlic Naan", "quantity": 2 }
  ]
}
```

### Example: Purchase order payload

```json
POST /api/purchase-orders
{
  "propertyId": "<uuid>",
  "items": [
    { "ingredientId": "<uuid>", "quantity": 5, "unit": "kg" }
  ],
  "receiveImmediately": true,
  "vendorName": "Metro Cash & Carry"
}
```

---

## 11. How to run and demo

### First-time setup

See [README.md](./README.md) for install commands. Summary:

```powershell
cd StockRoom && npm run install:all && cd ..
npm install
cd HotelPOS && npm install && cd client && npm install && cd ..\..
npm run dev
```

### Start (after setup)

```powershell
cd HotelManagement
npm run dev
```

| What | URL |
|------|-----|
| HotelPOS | http://127.0.0.1:5173/ |
| StockRoom | http://127.0.0.1:5173/stockroom/ |
| HotelPOS API | http://localhost:3001/api |
| StockRoom API | http://localhost:3002/api |

**Standalone (optional):** `npm run dev:hotelpos` or `npm run dev:stockroom` from root; StockRoom standalone UI on `:5174`.

### Demo script (5 minutes — great for interviews)

1. Open StockRoom Store → **Skyline Restaurant** → note Chicken Breast quantity.
2. HotelPOS **Waiter** → Skyline → table → add **Butter Chicken** (blocked if out of stock).
3. **KDS** → **Bump Complete** → StockRoom chicken decreases.
4. **Manager → Outlets** → show StockRoom link; optionally add a menu item.
5. Purchase → New Order → Dal 5 kg → Place order → stock increases.

### Login credentials

**HotelPOS:**

| Role | Username | Password |
|------|----------|----------|
| Waiter | aarav | waiter123 |
| Kitchen | priya | kds123 |
| Cashier | deepak | cashier123 |
| Manager | sunita | manager123 |
| Admin | admin | admin123 |

**StockRoom:** No login — pick outlet in sidebar dropdown on each surface.

### Environment variables

| Variable | Default | App | Description |
|----------|---------|-----|-------------|
| `STOCKROOM_URL` | `http://127.0.0.1:3002` | HotelPOS | StockRoom API base |
| `STOCKROOM_ENABLED` | `true` | HotelPOS | Set `false` to disable sync |
| `PORT` | 3001 / 3002 | Both | Backend port override |

---

## 12. Important files reference

### HotelPOS (your project)

| File | Purpose |
|------|---------|
| `HotelPOS/server/services/stockroom.js` | Pre-order check, post-kitchen sync, property list/create |
| `HotelPOS/server/services/outlets.js` | Create outlet, clone menu, StockRoom link |
| `HotelPOS/server/services/menu.js` | Add/remove menu items |
| `HotelPOS/server/config/stockroom.js` | URL, enabled flag, catalog aliases |
| `HotelPOS/server/services/orders.js` | `computeBill()`, `bumpOrder()`, CGST/SGST |
| `HotelPOS/server/routes/api.js` | REST routes, stock gate on add item |
| `HotelPOS/server/db.js` | Schema + `stockroom_property_*` migration |
| `HotelPOS/client/src/components/OutletManagement.jsx` | Manager Outlets + menu UI |
| `HotelPOS/client/src/lib/offline.js` | Waiter IndexedDB offline queue |
| `HotelPOS/client/vite.config.js` | Dev proxy to POS + StockRoom APIs |
| `scripts/free-ports.js` | Root port cleanup (3001, 3002, 5173–5175) |

### StockRoom (friend's project)

| File | Purpose |
|------|---------|
| `StockRoom/backend/src/routes/pos.ts` | check-availability + order-completed webhooks |
| `StockRoom/backend/src/routes/properties.ts` | List/create properties |
| `StockRoom/backend/src/routes/recipes.ts` | Menu item register from HotelPOS Manager |
| `StockRoom/backend/src/services/posIntegration.ts` | Recipe deduction logic |
| `StockRoom/backend/src/services/stockLedger.ts` | Ledger, unit conversion, balances |
| `StockRoom/backend/src/services/purchaseOrderService.ts` | Create/receive PO, stock update |
| `StockRoom/backend/src/db/syncMenuCatalog.ts` | Catalog sync on startup |
| `StockRoom/backend/src/db/cleanDemoData.ts` | Remove fake demo data |
| `StockRoom/backend/src/routes/dashboard.ts` | POS-only analytics |
| `StockRoom/backend/src/routes/purchaseOrders.ts` | Purchase API |
| `StockRoom/frontend/src/pages/PurchaseConsole.tsx` | Purchase UI + New Order |
| `StockRoom/frontend/src/components/PosActivityFeed.tsx` | Live POS activity |

### Shared

| File | Purpose |
|------|---------|
| `integration/menu-catalog.json` | Outlets, ingredients, recipes, menu items |
| `scripts/free-ports.js` | Root port cleanup utility |
| `README.md` | First-time setup commands |
| `PROJECT_DOCUMENTATION.md` | Full project + interview guide |

---

## 13. Troubleshooting

| Problem | Solution |
|---------|----------|
| Port already in use | Run `npm run free-ports` or `node scripts/free-ports.js` from project root |
| StockRoom dropdown empty in Manager | Ensure StockRoom backend on 3002; click **Refresh StockRoom list**; or use **Create new** property |
| Stock not updating after bump | Ensure StockRoom backend is on 3002; check HotelPOS terminal for `[stockroom]` logs |
| Order blocked when adding item | StockRoom pre-check failed — check ingredient levels or start StockRoom |
| Dish skipped in sync | Menu item name must match catalog; recipe must exist in StockRoom |
| New menu item no stock check | No recipe in StockRoom yet — add recipe or use catalog sync |
| New Order not working | Restart StockRoom backend; pick outlet first; ensure ingredient + qty filled |
| Wrong outlet data | Select the **same outlet name** in both apps; check Manager Outlets StockRoom link |
| Disable integration temporarily | `STOCKROOM_ENABLED=false` before starting HotelPOS |

---

## 14. Interview questions and answers

### Project overview

**Q: Tell me about this project.**

**A:** We built an integrated hotel management system with two microservices. I developed **HotelPOS** — a full restaurant point-of-sale with waiter, kitchen display, and cashier flows. My teammate built **StockRoom** — a raw ingredient inventory system with recipes, purchase orders, and multi-role dashboards. I integrated them so when the kitchen completes an order in POS, StockRoom automatically deducts recipe ingredients from stock in real time.

---

**Q: Why two separate applications instead of one monolith?**

**A:** They were developed as separate projects by different team members, which mirrors real organizations where POS and inventory are different systems from different vendors. We integrated them via a REST webhook, which is how enterprise systems typically connect — loose coupling, independent deployment, and each service owns its domain.

---

**Q: What was your specific contribution vs your friend's?**

**A:** I own HotelPOS — the ordering workflow, KDS bump logic, and the outbound integration client that notifies StockRoom on kitchen completion. My friend owns StockRoom — the stock ledger, recipes, purchase workflow, and the inbound POS webhook that processes deductions. Together we defined the shared menu catalog and aligned outlet naming so both systems speak the same language.

---

### Architecture and design

**Q: How does the POS-to-stock sync work technically?**

**A:** There are two integration points. **Before ordering:** when a waiter adds an item, HotelPOS calls StockRoom `POST /api/pos/check-availability` to verify recipe ingredients are in stock. **After kitchen:** when the kitchen bumps an order, `notifyOrderCompleted()` POSTs to `/api/pos/order-completed` with outlet name and dish quantities. StockRoom loads recipes, records `consume` transactions on the ledger, and emits `stock_updated` over WebSocket.

---

**Q: How do ingredients for a dish get into StockRoom?**

**A:** The source of truth is `integration/menu-catalog.json` — each outlet defines raw ingredients and each menu item has a `recipe.ingredients[]` list with quantities in base units (g/ml). On StockRoom startup, `syncMenuCatalog()` writes to `ingredients`, `recipes`, `recipe_ingredients`, and `menu_items` tables. Dishes added from HotelPOS Manager are registered in StockRoom by name only until a recipe is added.

---

**Q: Can you create new outlets at runtime?**

**A:** Yes — Manager → Outlets tab. You set outlet details, choose an existing StockRoom property or create a new one, optionally copy a menu, and the link is stored in `outlets.stockroom_property_id`. New outlets beyond the three seeded ones (Skyline, Rooftop, All-Day Café) don't require re-running seed.

---

**Q: Why use a ledger instead of updating a stock quantity column?**

**A:** A transaction ledger gives us a full audit trail — every receive, consume, waste, and adjustment is recorded with who did it, when, and why. Stock balance is computed as `SUM(transactions)`, so we never lose history and can reconcile physical counts against the ledger. This is standard inventory accounting practice.

---

**Q: What happens if StockRoom is down when the kitchen bumps an order?**

**A:** The sync is fire-and-forget with error handling. HotelPOS completes the bump regardless; the fetch to StockRoom runs asynchronously with `.catch()`. The POS terminal logs `[stockroom] Unreachable` but the restaurant keeps operating. In production we'd add a retry queue or dead-letter log.

---

**Q: How do you match dishes between two different databases?**

**A:** We use a shared `integration/menu-catalog.json` as the source of truth. StockRoom syncs it on startup to create menu items and recipes. HotelPOS sends dish **names** in the webhook; StockRoom does a case-insensitive lookup. Outlet/property names are also matched 1:1 (e.g. "Skyline Restaurant" in both apps).

---

**Q: Why WebSocket in addition to HTTP?**

**A:** HTTP handles the POS → StockRoom command. WebSocket pushes `stock_updated` to all connected StockRoom frontends so store keepers and managers see changes instantly without polling. HotelPOS uses its own Socket.IO for table and order updates on the POS side.

---

### Technical depth

**Q: What database do you use and why sql.js?**

**A:** Both apps use SQLite via sql.js — a JavaScript port of SQLite that runs without native C++ compilation. This was important for Windows development where `better-sqlite3` often fails to build. For a demo/academic project, SQLite is sufficient; production might use PostgreSQL with proper connection pooling.

---

**Q: Explain unit conversions in StockRoom.**

**A:** Ingredients store quantities in a **base unit** (grams, millilitres, or pieces). Users enter orders in display units like kg or litres. The `toBaseUnits()` function looks up conversion factors (e.g. 1 kg = 1000 g) in a `unit_conversions` table. All ledger transactions are stored in base units for consistency.

---

**Q: How does the purchase order flow update stock?**

**A:** We fixed the purchase console so managers can add ingredients directly without needing a pre-approved chef request. `createPurchaseOrder()` creates a PO and, when `receiveImmediately` is true, calls `receivePurchaseOrder()` which records positive `receive` transactions on the ledger. Stock increases immediately and the PO status becomes `complete`.

---

**Q: How do you prevent fake data from skewing analytics?**

**A:** StockRoom originally seeded demo consumption and wastage. We added `cleanDemoData()` that runs on startup to delete fake transactions and manual service logs. Dashboard queries filter for `source = 'pos_event'` so top dishes and top consumed ingredients reflect only real HotelPOS kitchen bumps.

---

**Q: What is the menu catalog sync?**

**A:** On StockRoom startup, `syncMenuCatalog()` reads `integration/menu-catalog.json` and ensures each outlet has the correct ingredients, recipes, and menu items. New ingredients get opening stock. Legacy names are renamed. This keeps StockRoom aligned with HotelPOS menu without manual DB edits.

---

### Challenges and solutions

**Q: What was the hardest problem you solved?**

**A:** Aligning two independently built apps with different naming conventions. StockRoom had properties like "Grand Hotel Mumbai" while HotelPOS used "Skyline Restaurant". Dishes and ingredients didn't match, so sync silently skipped items. We introduced a shared catalog, renamed properties to 1:1 outlet names, and added clear logging for skipped items so failures are visible.

---

**Q: Tell me about a bug you fixed.**

**A:** The Purchase Console "New Order" feature was broken — it only worked with approved chef requests, and placing an order didn't update stock. The frontend had a typo referencing an undefined variable (`propRequests`), crashing the component. We rewrote the create-order flow to accept direct ingredient lines, added `purchaseOrderService.ts` on the backend to receive stock immediately, and wired WebSocket refresh so Chain Stock updates after placing an order.

---

**Q: How did you handle port conflicts running two full-stack apps?**

**A:** Each app uses fixed ports (POS: 5173/3001, StockRoom: 5174/3002). We added `predev` hooks that run a `free-ports.js` script to kill stale processes on those ports before starting. This prevents the common "port already in use" error during development.

---

### System design (senior-level)

**Q: How would you scale this for a hotel chain with 50 properties?**

**A:**
- Replace SQLite with PostgreSQL; add Redis for WebSocket pub/sub across server instances
- Use a message queue (RabbitMQ/SQS) for POS events instead of synchronous HTTP — guarantees delivery and retry
- Central catalog service with versioning; property-specific overrides
- API gateway with authentication between POS and inventory services
- Idempotency keys on `posOrderId` to prevent duplicate deductions on retry

---

**Q: How would you add authentication between POS and StockRoom?**

**A:** Issue a service-to-service API key or JWT from a shared auth service. HotelPOS would include `Authorization: Bearer <token>` on webhook calls. StockRoom would validate the token middleware-side. For user-facing StockRoom surfaces, add proper login instead of open URLs.

---

**Q: How do you ensure idempotency if the same bump is sent twice?**

**A:** Currently we don't deduplicate — a duplicate bump would deduct twice. Production fix: store `posOrderId + menuItemName + quantity` in a processed-events table and skip if already handled. Alternatively, use idempotency keys in the request header.

---

### Behavioral / teamwork

**Q: How did you collaborate with your teammate on integration?**

**A:** We agreed on a contract first — the webhook payload shape, outlet naming, and shared catalog format — before writing code. I built the HotelPOS client against that contract; my teammate built the StockRoom endpoint. We tested end-to-end with a demo script (order Butter Chicken → verify chicken stock drops) and iterated when items were skipped due to name mismatches.

---

**Q: If you had more time, what would you improve?**

**A:**
1. Retry queue for failed StockRoom syncs from HotelPOS
2. Idempotency on POS webhooks
3. Auth on StockRoom surfaces and service-to-service calls
4. End-to-end tests (Playwright + API tests)
5. Recipe editor in StockRoom Chef UI for Manager-added dishes (partially covered by catalog JSON)

---

## 15. Future improvements (talking points)

Use these if asked "what's next":

| Area | Improvement |
|------|-------------|
| Reliability | Retry queue, idempotency keys, health checks |
| Security | JWT auth, API keys, role-based access on StockRoom |
| Observability | Structured logging, correlation IDs across POS → StockRoom |
| Testing | Integration tests for check-availability + order-completed |
| Catalog | ~~Admin UI for outlets/menu~~ (basic Manager UI done; full recipe editor pending) |
| Offline | Stock check when offline queue syncs (currently skips until online) |
| Deployment | Docker Compose for one-command startup |
| Multi-tenant | Property isolation, chain-level reporting |

---

## Quick reference card (print this)

```
┌─────────────────────────────────────────────────────────┐
│  UNIFIED UI: http://127.0.0.1:5173                      │
│  HotelPOS API :3001    StockRoom API :3002              │
├─────────────────────────────────────────────────────────┤
│  Waiter → add item → check-availability (StockRoom)   │
│  KDS → Bump → order-completed → Deduct recipe           │
│  Manager → Outlets → link StockRoom + menu              │
│  Purchase → Restock                                     │
├─────────────────────────────────────────────────────────┤
│  Catalog: integration/menu-catalog.json                 │
│  Match by: stockroom_property + dish name               │
│  Stock = SUM(ledger transactions)                       │
└─────────────────────────────────────────────────────────┘
```

---

*Document for interview preparation and project handoff. Last updated: June 2026.*
