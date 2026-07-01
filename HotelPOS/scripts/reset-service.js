const { initDb } = require('../server/db');
const { resetAllService } = require('../server/services/orders');

async function main() {
  await initDb();
  resetAllService();
  console.log('All tables reset to free. All open orders closed.');
}

main().catch(console.error);
