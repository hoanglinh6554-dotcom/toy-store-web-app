const catalog = require('../models/catalogModel');
const { validateNamedItem } = require('../utils/catalogValidators');

function isValidId(value) { const id = Number(value); return Number.isInteger(id) && id > 0; }

async function renderIndex(res, extra = {}, status = 200) {
  const [categories, brands] = await Promise.all([catalog.getCategories(), catalog.getBrands()]);
  return res.status(status).render('catalog/index', {
    title: 'Danh mục & thương hiệu', categories, brands, ...extra
  });
}

async function index(req, res, next) {
  try { await renderIndex(res); } catch (err) { next(err); }
}

async function addCategory(req, res, next) {
  try {
    const errors = validateNamedItem(req.body.name, 'Tên danh mục');
    if (errors.length) return renderIndex(res, { errors, formErrorsFor: 'category' }, 400);
    await catalog.addCategory(req.body.name, req.body.description);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

async function editCategoryForm(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Danh mục không tồn tại.' });
    const category = await catalog.getCategoryById(req.params.id);
    if (!category) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Danh mục không tồn tại.' });
    return renderIndex(res, { editCategory: category });
  } catch (err) { next(err); }
}

async function updateCategory(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Danh mục không tồn tại.' });
    const category = await catalog.getCategoryById(req.params.id);
    if (!category) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Danh mục không tồn tại.' });
    const errors = validateNamedItem(req.body.name, 'Tên danh mục');
    if (errors.length) return renderIndex(res, { errors, editCategory: { ...category, CategoryName: req.body.name, Description: req.body.description } }, 400);
    await catalog.updateCategory(req.params.id, req.body.name, req.body.description);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

async function addBrand(req, res, next) {
  try {
    const errors = validateNamedItem(req.body.name, 'Tên thương hiệu');
    if (errors.length) return renderIndex(res, { errors, formErrorsFor: 'brand' }, 400);
    await catalog.addBrand(req.body.name, req.body.description);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

async function editBrandForm(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Thương hiệu không tồn tại.' });
    const brand = await catalog.getBrandById(req.params.id);
    if (!brand) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Thương hiệu không tồn tại.' });
    return renderIndex(res, { editBrand: brand });
  } catch (err) { next(err); }
}

async function updateBrand(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Thương hiệu không tồn tại.' });
    const brand = await catalog.getBrandById(req.params.id);
    if (!brand) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Thương hiệu không tồn tại.' });
    const errors = validateNamedItem(req.body.name, 'Tên thương hiệu');
    if (errors.length) return renderIndex(res, { errors, editBrand: { ...brand, BrandName: req.body.name, Description: req.body.description } }, 400);
    await catalog.updateBrand(req.params.id, req.body.name, req.body.description);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

async function deleteCategory(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Danh mục không tồn tại.' });
    const category = await catalog.getCategoryById(req.params.id);
    if (!category) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Danh mục không tồn tại.' });
    await catalog.deleteCategory(req.params.id);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

async function deleteBrand(req, res, next) {
  try {
    if (!isValidId(req.params.id)) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Thương hiệu không tồn tại.' });
    const brand = await catalog.getBrandById(req.params.id);
    if (!brand) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Thương hiệu không tồn tại.' });
    await catalog.deleteBrand(req.params.id);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

module.exports = {
  index, addCategory, editCategoryForm, updateCategory,
  addBrand, editBrandForm, updateBrand, deleteCategory, deleteBrand
};
