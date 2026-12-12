const { getPool, sql } = require('../config/catalogDb');

async function getCategories() {
  const pool = await getPool();
  const result = await pool.request().query('SELECT * FROM Categories WHERE IsActive=1 ORDER BY CategoryName');
  return result.recordset;
}

async function getBrands() {
  const pool = await getPool();
  const result = await pool.request().query('SELECT * FROM Brands WHERE IsActive=1 ORDER BY BrandName');
  return result.recordset;
}

async function getCategoryById(id) {
  const pool = await getPool();
  const result = await pool.request().input('id', sql.Int, Number(id))
    .query('SELECT * FROM Categories WHERE CategoryID=@id AND IsActive=1');
  return result.recordset[0];
}

async function getBrandById(id) {
  const pool = await getPool();
  const result = await pool.request().input('id', sql.Int, Number(id))
    .query('SELECT * FROM Brands WHERE BrandID=@id AND IsActive=1');
  return result.recordset[0];
}

async function addCategory(name, description) {
  const pool = await getPool();
  return pool.request()
    .input('name', sql.NVarChar(100), name.trim())
    .input('description', sql.NVarChar(500), description?.trim() || null)
    .query('INSERT INTO Categories (CategoryName, Description) VALUES (@name, @description)');
}

async function updateCategory(id, name, description) {
  const pool = await getPool();
  return pool.request()
    .input('id', sql.Int, Number(id))
    .input('name', sql.NVarChar(100), name.trim())
    .input('description', sql.NVarChar(500), description?.trim() || null)
    .query('UPDATE Categories SET CategoryName=@name, Description=@description WHERE CategoryID=@id AND IsActive=1');
}

async function addBrand(name, description) {
  const pool = await getPool();
  return pool.request()
    .input('name', sql.NVarChar(100), name.trim())
    .input('description', sql.NVarChar(500), description?.trim() || null)
    .query('INSERT INTO Brands (BrandName, Description) VALUES (@name, @description)');
}

async function updateBrand(id, name, description) {
  const pool = await getPool();
  return pool.request()
    .input('id', sql.Int, Number(id))
    .input('name', sql.NVarChar(100), name.trim())
    .input('description', sql.NVarChar(500), description?.trim() || null)
    .query('UPDATE Brands SET BrandName=@name, Description=@description WHERE BrandID=@id AND IsActive=1');
}

async function deleteCategory(id) {
  const pool = await getPool();
  return pool.request().input('id', sql.Int, Number(id))
    .query('UPDATE Categories SET IsActive=0 WHERE CategoryID=@id AND IsActive=1');
}

async function deleteBrand(id) {
  const pool = await getPool();
  return pool.request().input('id', sql.Int, Number(id))
    .query('UPDATE Brands SET IsActive=0 WHERE BrandID=@id AND IsActive=1');
}

module.exports = {
  getCategories, getBrands, getCategoryById, getBrandById,
  addCategory, updateCategory, addBrand, updateBrand,
  deleteCategory, deleteBrand
};
