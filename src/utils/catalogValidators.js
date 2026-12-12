function validateProduct(data) {
  const errors = [];
  const name = typeof data.productName === 'string' ? data.productName.trim() : '';
  if (!name) errors.push('Tên sản phẩm không được để trống.');
  else if (name.length > 200) errors.push('Tên sản phẩm không được vượt quá 200 ký tự.');

  const categoryId = Number(data.categoryId);
  if (!Number.isInteger(categoryId) || categoryId <= 0) errors.push('Vui lòng chọn danh mục hợp lệ.');
  const brandId = Number(data.brandId);
  if (!Number.isInteger(brandId) || brandId <= 0) errors.push('Vui lòng chọn thương hiệu hợp lệ.');

  if (data.price === '' || data.price === undefined || !Number.isFinite(Number(data.price)) || Number(data.price) < 0) {
    errors.push('Giá phải là số lớn hơn hoặc bằng 0.');
  }
  if (data.stockQuantity === '' || data.stockQuantity === undefined || !Number.isInteger(Number(data.stockQuantity)) || Number(data.stockQuantity) < 0) {
    errors.push('Số lượng tồn kho phải là số nguyên không âm.');
  }
  if (data.suitableAge && String(data.suitableAge).length > 50) errors.push('Độ tuổi phù hợp không được vượt quá 50 ký tự.');
  if (data.description && String(data.description).length > 1000) errors.push('Mô tả không được vượt quá 1000 ký tự.');
  return errors;
}

function validateNamedItem(name, label) {
  if (typeof name !== 'string' || !name.trim()) return [`${label} không được để trống.`];
  if (name.trim().length > 100) return [`${label} không được vượt quá 100 ký tự.`];
  return [];
}

module.exports = { validateProduct, validateNamedItem };
