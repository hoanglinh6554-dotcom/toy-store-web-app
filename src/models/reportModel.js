const { getPool, sql } = require('../config/catalogDb');
function dateInputs(request, from, to) { request.input('fromDate', sql.Date, from || null); request.input('toDate', sql.Date, to || null); return request; }
async function getSummary(from, to, threshold) {
  const pool = await getPool();
  const result = await dateInputs(pool.request(), from, to).input('threshold', sql.Int, threshold).query(`
    SELECT (SELECT COUNT(*) FROM Products WHERE IsActive=1) AS ProductCount,
      (SELECT COUNT(*) FROM Products WHERE IsActive=1 AND StockQuantity <= @threshold) AS LowStockCount,
      (SELECT COALESCE(SUM(TotalAmount),0) FROM Orders WHERE Status=N'Completed' AND (@fromDate IS NULL OR OrderDate >= @fromDate) AND (@toDate IS NULL OR OrderDate < DATEADD(DAY,1,@toDate))) AS TotalRevenue,
      (SELECT COUNT(*) FROM Orders WHERE Status=N'Completed' AND (@fromDate IS NULL OR OrderDate >= @fromDate) AND (@toDate IS NULL OR OrderDate < DATEADD(DAY,1,@toDate))) AS CompletedOrderCount`);
  return result.recordset[0];
}
async function revenueByDay(from, to) {
  const pool = await getPool();
  const result = await dateInputs(pool.request(), from, to).query(`SELECT CONVERT(date,OrderDate) AS ReportDate,SUM(TotalAmount) AS Revenue,COUNT(*) AS OrderCount FROM Orders WHERE Status=N'Completed' AND (@fromDate IS NULL OR OrderDate >= @fromDate) AND (@toDate IS NULL OR OrderDate < DATEADD(DAY,1,@toDate)) GROUP BY CONVERT(date,OrderDate) ORDER BY ReportDate DESC`);
  return result.recordset;
}
async function revenueByMonth(from, to) {
  const pool = await getPool();
  const result = await dateInputs(pool.request(), from, to).query(`SELECT YEAR(OrderDate) AS ReportYear,MONTH(OrderDate) AS ReportMonth,SUM(TotalAmount) AS Revenue,COUNT(*) AS OrderCount FROM Orders WHERE Status=N'Completed' AND (@fromDate IS NULL OR OrderDate >= @fromDate) AND (@toDate IS NULL OR OrderDate < DATEADD(DAY,1,@toDate)) GROUP BY YEAR(OrderDate),MONTH(OrderDate) ORDER BY ReportYear DESC,ReportMonth DESC`);
  return result.recordset;
}
async function bestSellers(from, to) {
  const pool = await getPool();
  const result = await dateInputs(pool.request(), from, to).query(`SELECT TOP 10 p.ProductID,p.ProductName,SUM(od.Quantity) AS SoldQuantity,SUM(od.Quantity*od.UnitPrice) AS Revenue FROM OrderDetails od JOIN Orders o ON o.OrderID=od.OrderID JOIN Products p ON p.ProductID=od.ProductID WHERE o.Status=N'Completed' AND (@fromDate IS NULL OR o.OrderDate >= @fromDate) AND (@toDate IS NULL OR o.OrderDate < DATEADD(DAY,1,@toDate)) GROUP BY p.ProductID,p.ProductName ORDER BY SoldQuantity DESC,Revenue DESC`);
  return result.recordset;
}
async function lowStock(threshold) {
  const pool = await getPool();
  const result = await pool.request().input('threshold',sql.Int,threshold).query(`SELECT ProductID,ProductName,StockQuantity FROM Products WHERE IsActive=1 AND StockQuantity <= @threshold ORDER BY StockQuantity ASC,ProductName ASC`);
  return result.recordset;
}
async function revenueCsv(from, to) {
  const pool = await getPool();
  const result = await dateInputs(pool.request(), from, to).query(`SELECT CONVERT(varchar(10),CONVERT(date,OrderDate),23) AS ReportDate,COUNT(*) AS CompletedOrders,SUM(TotalAmount) AS Revenue FROM Orders WHERE Status=N'Completed' AND (@fromDate IS NULL OR OrderDate >= @fromDate) AND (@toDate IS NULL OR OrderDate < DATEADD(DAY,1,@toDate)) GROUP BY CONVERT(date,OrderDate) ORDER BY ReportDate DESC`);
  return result.recordset;
}
module.exports = { getSummary,revenueByDay,revenueByMonth,bestSellers,lowStock,revenueCsv };
