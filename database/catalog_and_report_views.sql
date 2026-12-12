IF SCHEMA_ID(N'member_a') IS NULL EXEC(N'CREATE SCHEMA member_a AUTHORIZATION dbo');
GO
CREATE OR ALTER VIEW member_a.Categories AS
SELECT id AS CategoryID, name AS CategoryName, description AS Description,
       is_active AS IsActive, created_at AS CreatedAt
FROM dbo.categories;
GO
CREATE OR ALTER VIEW member_a.Brands AS
SELECT id AS BrandID, name AS BrandName, description AS Description,
       is_active AS IsActive, created_at AS CreatedAt
FROM dbo.brands;
GO
CREATE OR ALTER VIEW member_a.Products AS
SELECT id AS ProductID, name AS ProductName, category_id AS CategoryID,
       brand_id AS BrandID, suitable_age AS SuitableAge, price AS Price,
       stock_quantity AS StockQuantity, description AS Description, image_url AS ImageUrl,
       is_active AS IsActive, created_at AS CreatedAt, updated_at AS UpdatedAt
FROM dbo.products;
GO
CREATE OR ALTER VIEW member_a.Orders AS
SELECT o.id AS OrderID, COALESCE(o.completed_at, o.created_at) AS OrderDate,
       CASE WHEN o.status = 'completed' THEN N'Completed' ELSE o.status END AS Status,
       CONVERT(bigint, o.total) - COALESCE(r.Refunded, 0) AS TotalAmount
FROM dbo.orders o
OUTER APPLY (
    SELECT SUM(CONVERT(bigint, refund_amount)) AS Refunded
    FROM dbo.order_returns WHERE order_id = o.id
) r;
GO
CREATE OR ALTER VIEW member_a.OrderDetails AS
SELECT i.id AS OrderDetailID, i.order_id AS OrderID, i.product_id AS ProductID,
       i.quantity - COALESCE(r.Returned, 0) AS Quantity,
       CONVERT(bigint, i.unit_price) AS UnitPrice
FROM dbo.order_items i
OUTER APPLY (
    SELECT SUM(quantity) AS Returned FROM dbo.order_return_items WHERE order_item_id = i.id
) r
WHERE i.quantity > COALESCE(r.Returned, 0);
GO

