const express = require('express');
const router = express.Router();
const controller = require('../controllers/reportController');

router.get('/', controller.index);
router.get('/revenue.csv', controller.exportRevenue);

module.exports = router;
