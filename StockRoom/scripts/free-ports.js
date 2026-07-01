/** StockRoom — free ports 3002 (API) and 5174 (frontend) */
process.argv = [process.argv[0], __filename, '3002', '5174'];
require('../../scripts/free-ports.js');
