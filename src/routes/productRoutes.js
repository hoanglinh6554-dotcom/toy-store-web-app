const express = require('express');
const router = express.Router();
const controller = require('../controllers/productController');
const upload = require('../middleware/upload');

router.get('/', controller.index);
router.get('/new', controller.createForm);
router.post('/', upload.single('image'), controller.create);
router.get('/:id/edit', controller.editForm);
router.put('/:id', upload.single('image'), controller.update);
router.delete('/:id', controller.remove);

module.exports = router;
