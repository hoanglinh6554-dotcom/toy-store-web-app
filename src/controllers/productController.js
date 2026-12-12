const products = require('../models/productModel');
const catalog = require('../models/catalogModel');
const { validateProduct } = require('../utils/catalogValidators');

function normalizeProduct(product = {}) {
  return {
    productName: product.ProductName ?? product.productName ?? '',
    categoryId: product.CategoryID ?? product.categoryId ?? '',
    brandId: product.BrandID ?? product.brandId ?? '',
    suitableAge: product.SuitableAge ?? product.suitableAge ?? '',
    price: product.Price ?? product.price ?? '',
    stockQuantity: product.StockQuantity ?? product.stockQuantity ?? '',
    description: product.Description ?? product.description ?? '',
    imageUrl: product.ImageUrl ?? product.imageUrl ?? null
  };
}

async function index(req, res, next) {
  try {
    const filters = {
      keyword: req.query.keyword || '', categoryId: req.query.categoryId || '',
      age: req.query.age || '', minPrice: req.query.minPrice || '', maxPrice: req.query.maxPrice || ''
    };
    const [items, categories] = await Promise.all([products.getAll(filters), catalog.getCategories()]);
    res.render('products/index', { title: 'Quản lý sản phẩm', products: items, categories, filters });
  } catch (err) { next(err); }
}

async function createForm(req, res, next) {
  try {
    const [categories, brands] = await Promise.all([catalog.getCategories(), catalog.getBrands()]);
    res.render('products/form', { title: 'Thêm sản phẩm', product: normalizeProduct(), categories, brands, formAction: req.baseUrl });
  } catch (err) { next(err); }
}

async function create(req, res, next) {
  try {
    const data = { ...req.body, imageUrl: req.file ? `/uploads/${req.file.filename}` : null };
    const errors = validateProduct(data);
    if (errors.length) {
      const [categories, brands] = await Promise.all([catalog.getCategories(), catalog.getBrands()]);
      return res.status(400).render('products/form', { title: 'Thêm sản phẩm', product: normalizeProduct(data), categories, brands, errors, formAction: req.baseUrl });
    }
    await products.create(data);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

async function editForm(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Sản phẩm không tồn tại.' });
    const [product, categories, brands] = await Promise.all([products.getById(id), catalog.getCategories(), catalog.getBrands()]);
    if (!product) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Sản phẩm không tồn tại.' });
    res.render('products/form', { title: 'Sửa sản phẩm', product: normalizeProduct(product), categories, brands, formAction: `${req.baseUrl}/${product.ProductID}?_method=PUT` });
  } catch (err) { next(err); }
}

async function update(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Sản phẩm không tồn tại.' });
    const current = await products.getById(id);
    if (!current) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Sản phẩm không tồn tại.' });
    const data = { ...req.body, imageUrl: req.file ? `/uploads/${req.file.filename}` : (current.ImageUrl || null) };
    const errors = validateProduct(data);
    if (errors.length) {
      const [categories, brands] = await Promise.all([catalog.getCategories(), catalog.getBrands()]);
      return res.status(400).render('products/form', { title: 'Sửa sản phẩm', product: normalizeProduct(data), categories, brands, errors, formAction: `${req.baseUrl}/${id}?_method=PUT` });
    }
    await products.update(id, data);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

async function remove(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Sản phẩm không tồn tại.' });
    const current = await products.getById(id);
    if (!current) return res.status(404).render('error', { title: 'Không tìm thấy', message: 'Sản phẩm không tồn tại.' });
    await products.remove(id);
    res.redirect(req.baseUrl);
  } catch (err) { next(err); }
}

module.exports = { index, createForm, create, editForm, update, remove };
