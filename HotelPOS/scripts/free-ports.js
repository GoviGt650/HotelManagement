/** HotelPOS — free ports 3001 (API) and 5173 (frontend) */
process.argv = [process.argv[0], __filename, '3001', '5173'];
require('../../scripts/free-ports.js');
