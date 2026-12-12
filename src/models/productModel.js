const { getPool, sql } = require('../config/catalogDb');

async function getAll(filters = {}) {
  const pool = await getPool();
  const request = pool.request();
  let where = 'WHERE p.IsActive = 1';

  if (filters.keyword) {
    where += ' AND p.ProductName LIKE @keyword';
    request.input('keyword', sql.NVarChar, `%${filters.keyword}%`);
  }
  if (filters.categoryId) {
    where += ' AND p.CategoryID = @categoryId';
    request.input('categoryId', sql.Int, Number(filters.categoryId));
  }
  if (filters.age) {
    where += ' AND p.SuitableAge LIKE @age';
    request.input('age', sql.NVarChar, `%${filters.age}%`);
  }
  if (filters.minPrice !== '' && filters.minPrice !== undefined) {
    where += ' AND p.Price >= @minPrice';
    request.input('minPrice', sql.Decimal(18, 2), Number(filters.minPrice));
  }
  if (filters.maxPrice !== '' && filters.maxPrice !== undefined) {
    where += ' AND p.Price <= @maxPrice';
    request.input('maxPrice', sql.Decimal(18, 2), Number(filters.maxPrice));
  }

  const result = await request.query(`
    SELECT p.*, c.CategoryName, b.BrandName
    FROM Products p
    JOIN Categories c ON p.CategoryID = c.CategoryID
    JOIN Brands b ON p.BrandID = b.BrandID
    ${where}
    ORDER BY p.ProductID DESC
  `);
  return result.recordset;
}

async function getById(id) {
  const pool = await getPool();
  const result = await pool.request()
    .input('id', sql.Int, Number(id))
    .query('SELECT * FROM Products WHERE ProductID = @id AND IsActive = 1');
  return result.recordset[0];
}

async function create(data) {
  const pool = await getPool();
  return pool.request()
    .input('name', sql.NVarChar(200), data.productName.trim())
    .input('categoryId', sql.Int, Number(data.categoryId))
    .input('brandId', sql.Int, Number(data.brandId))
    .input('age', sql.NVarChar(50), data.suitableAge || null)
    .input('price', sql.Decimal(18, 2), Number(data.price))
    .input('stock', sql.Int, Number(data.stockQuantity))
    .input('description', sql.NVarChar(1000), data.description || null)
    .input('imageUrl', sql.NVarChar(255), data.imageUrl || null)
    .query(`INSERT INTO Products
      (ProductName, CategoryID, BrandID, SuitableAge, Price, StockQuantity, Description, ImageUrl)
      VALUES (@name, @categoryId, @brandId, @age, @price, @stock, @description, @imageUrl)`);
}

async function update(id, data) {
  const pool = await getPool();
  return pool.request()
    .input('id', sql.Int, Number(id))
    .input('name', sql.NVarChar(200), data.productName.trim())
    .input('categoryId', sql.Int, Number(data.categoryId))
    .input('brandId', sql.Int, Number(data.brandId))
    .input('age', sql.NVarChar(50), data.suitableAge || null)
    .input('price', sql.Decimal(18, 2), Number(data.price))
    .input('stock', sql.Int, Number(data.stockQuantity))
    .input('description', sql.NVarChar(1000), data.description || null)
    .input('imageUrl', sql.NVarChar(255), data.imageUrl || null)
    .query(`UPDATE Products SET ProductName=@name, CategoryID=@categoryId, BrandID=@brandId,
      SuitableAge=@age, Price=@price, StockQuantity=@stock, Description=@description,
      ImageUrl=@imageUrl, UpdatedAt=SYSDATETIME()
      WHERE ProductID=@id AND IsActive=1`);
}

async function remove(id) {
  const pool = await getPool();
  return pool.request()
    .input('id', sql.Int, Number(id))
    .query('UPDATE Products SET IsActive=0, UpdatedAt=SYSDATETIME() WHERE ProductID=@id');
}

module.exports = { getAll, getById, create, update, remove };
