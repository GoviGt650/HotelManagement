# Hotel Management System

**Prerequisites:** Node.js 18+ and npm

## First-time setup

Run from the project root (`HotelManagement`):

```powershell
# 1. Install StockRoom (backend + frontend)
cd StockRoom
npm run install:all
cd ..

# 2. Install root orchestrator
npm install

# 3. Install HotelPOS (server + client)
cd HotelPOS
npm install
cd client
npm install
cd ..\..

# 4. Start both apps (HotelPOS + StockRoom, unified UI on port 5173)
npm run dev
```

Open **http://127.0.0.1:5173** (HotelPOS) and **http://127.0.0.1:5173/stockroom/** (StockRoom).

For full documentation, credentials, and troubleshooting see [PROJECT_DOCUMENTATION.md](./PROJECT_DOCUMENTATION.md).
