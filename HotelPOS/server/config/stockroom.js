const path = require('path');

/**
 * StockRoom sync uses the same name as the HotelPOS outlet (1:1).
 * Menu ↔ recipe ↔ stock catalog: integration/menu-catalog.json
 */
const catalog = require(path.join(__dirname, '../../../integration/menu-catalog.json'));

module.exports = {
  url: process.env.STOCKROOM_URL || 'http://127.0.0.1:3002',
  enabled: process.env.STOCKROOM_ENABLED !== 'false',
  outletNames: {},
  menuItemAliases: catalog.aliases || {},
};
