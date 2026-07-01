const { initDb } = require('./db');
const { seed } = require('./seed');

async function main() {
  await initDb();
  seed();
}

main().catch(console.error);
