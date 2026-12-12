const express = require('express');
const router = express.Router();
const controller = require('../controllers/catalogController');

router.get('/', controller.index);
router.post('/categories', controller.addCategory);
router.get('/categories/:id/edit', controller.editCategoryForm);
router.put('/categories/:id', controller.updateCategory);
router.post('/brands', controller.addBrand);
router.get('/brands/:id/edit', controller.editBrandForm);
router.put('/brands/:id', controller.updateBrand);
router.delete('/categories/:id', controller.deleteCategory);
router.delete('/brands/:id', controller.deleteBrand);

module.exports = router;
