-- Run against an explicitly selected online database after the C-compatible baseline.
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF COL_LENGTH('dbo.products', 'id') IS NULL
       OR COL_LENGTH('dbo.products', 'stock_quantity') IS NULL
       OR COL_LENGTH('dbo.products', 'updated_at') IS NULL
       OR COL_LENGTH('dbo.products', 'name') IS NULL
       OR COL_LENGTH('dbo.products', 'is_active') IS NULL
       OR COL_LENGTH('dbo.users', 'role') IS NULL
       OR COL_LENGTH('dbo.orders', 'user_id') IS NULL
       OR COL_LENGTH('dbo.orders', 'shipping_fee') IS NULL
       OR COL_LENGTH('dbo.order_items', 'unit_price') IS NULL
       OR COL_LENGTH('dbo.order_returns', 'refund_amount') IS NULL
       OR COL_LENGTH('dbo.order_return_items', 'order_item_id') IS NULL
        THROW 50010, 'Member B online requires the C-compatible baseline.', 1;
    IF OBJECT_ID('dbo.MemberBOnlineSchema', 'U') IS NULL
    BEGIN
        IF OBJECT_ID('dbo.Suppliers', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.Customers', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.Promotions', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.PurchaseReceipts', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.PurchaseReceiptDetails', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.LoyaltyTransactions', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.CustomerOnlineLinks', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.OnlineOrderBenefits', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.OnlineOrderBenefitLines', 'U') IS NOT NULL
           OR OBJECT_ID('dbo.OnlineLoyaltyEvents', 'U') IS NOT NULL
            THROW 50011, 'Existing Member B tables require manual schema reconciliation.', 1;

        CREATE TABLE dbo.Suppliers (
            SupplierID INT IDENTITY PRIMARY KEY, SupplierName NVARCHAR(150) NOT NULL,
            Phone NVARCHAR(30), Email NVARCHAR(254), Address NVARCHAR(500),
            IsActive BIT NOT NULL DEFAULT 1, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
        );
        CREATE TABLE dbo.PurchaseReceipts (
            PurchaseReceiptID INT IDENTITY PRIMARY KEY,
            SupplierID INT NOT NULL REFERENCES dbo.Suppliers(SupplierID),
            ReceiptDate DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), Note NVARCHAR(500)
        );
        CREATE TABLE dbo.PurchaseReceiptDetails (
            PurchaseReceiptDetailID INT IDENTITY PRIMARY KEY,
            PurchaseReceiptID INT NOT NULL REFERENCES dbo.PurchaseReceipts(PurchaseReceiptID),
            ProductID INT NOT NULL REFERENCES dbo.products(id),
            Quantity INT NOT NULL CHECK (Quantity > 0),
            UnitCost DECIMAL(18,2) NOT NULL CHECK (UnitCost >= 0),
            UNIQUE (PurchaseReceiptID, ProductID)
        );
        CREATE TABLE dbo.Customers (
            CustomerID INT IDENTITY PRIMARY KEY,
            CustomerName NVARCHAR(150) NOT NULL, Phone NVARCHAR(30) NOT NULL UNIQUE,
            Email NVARCHAR(254), Address NVARCHAR(500),
            LoyaltyPoints INT NOT NULL DEFAULT 0 CHECK (LoyaltyPoints >= 0),
            IsActive BIT NOT NULL DEFAULT 1, CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
        );
        CREATE TABLE dbo.Promotions (
            PromotionID INT IDENTITY PRIMARY KEY, Code NVARCHAR(50) NOT NULL UNIQUE,
            DiscountType VARCHAR(10) NOT NULL CHECK (DiscountType IN ('Percent', 'Fixed')),
            DiscountValue DECIMAL(18,2) NOT NULL,
            StartDate DATETIME2 NOT NULL, EndDate DATETIME2 NOT NULL,
            IsActive BIT NOT NULL DEFAULT 1,
            CHECK (EndDate > StartDate),
            CHECK (DiscountValue > 0 AND (DiscountType <> 'Percent' OR DiscountValue <= 100))
        );
        CREATE TABLE dbo.CustomerOnlineLinks (
            UserID INT PRIMARY KEY REFERENCES dbo.users(id),
            CustomerID INT NOT NULL UNIQUE REFERENCES dbo.Customers(CustomerID),
            CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
        );
        CREATE TABLE dbo.OnlineOrderBenefits (
            OrderID INT PRIMARY KEY REFERENCES dbo.orders(id),
            CustomerID INT NULL REFERENCES dbo.Customers(CustomerID),
            PromotionID INT NULL REFERENCES dbo.Promotions(PromotionID),
            PromotionCode NVARCHAR(50) NULL,
            Subtotal INT NOT NULL CHECK (Subtotal >= 0),
            ShippingFee INT NOT NULL CHECK (ShippingFee >= 0),
            PromotionDiscount INT NOT NULL CHECK (PromotionDiscount >= 0),
            RedeemPoints INT NOT NULL CHECK (RedeemPoints >= 0),
            EarnBase INT NOT NULL CHECK (EarnBase >= 0)
        );
        CREATE TABLE dbo.OnlineOrderBenefitLines (
            OrderID INT NOT NULL REFERENCES dbo.OnlineOrderBenefits(OrderID),
            OrderItemID INT NOT NULL UNIQUE REFERENCES dbo.order_items(id),
            Quantity INT NOT NULL CHECK (Quantity > 0),
            PaidAmount INT NOT NULL CHECK (PaidAmount >= 0),
            RedeemedPoints INT NOT NULL CHECK (RedeemedPoints >= 0),
            PRIMARY KEY (OrderID, OrderItemID)
        );
        CREATE TABLE dbo.OnlineLoyaltyEvents (
            OrderID INT NOT NULL REFERENCES dbo.OnlineOrderBenefits(OrderID),
            EventType VARCHAR(10) NOT NULL CHECK (EventType IN ('Redeem', 'Earn', 'Cancel', 'Return')),
            EventID INT NOT NULL,
            ReturnID INT NULL REFERENCES dbo.order_returns(id),
            Points INT NOT NULL DEFAULT 0 CHECK (Points >= 0),
            RestoredPoints INT NOT NULL DEFAULT 0 CHECK (RestoredPoints >= 0),
            ReversedEarnedPoints INT NOT NULL DEFAULT 0 CHECK (ReversedEarnedPoints >= 0),
            CashRefundLimit INT NOT NULL DEFAULT 0 CHECK (CashRefundLimit >= 0),
            CreatedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
            PRIMARY KEY (OrderID, EventType, EventID),
            CHECK ((EventType = 'Return' AND ReturnID IS NOT NULL AND EventID = ReturnID)
                OR (EventType <> 'Return' AND ReturnID IS NULL AND EventID = 0))
        );
        CREATE TABLE dbo.MemberBOnlineSchema (VersionNumber INT PRIMARY KEY);
        INSERT INTO dbo.MemberBOnlineSchema (VersionNumber) VALUES (1);
    END;
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.MemberBOnlineSchema WHERE VersionNumber = 1)
        THROW 50012, 'Unsupported Member B online schema marker.', 1;
    -- Check the existing installation as well as a freshly created schema.
    IF EXISTS (
        SELECT 1
        FROM (VALUES
            (N'Suppliers', N'SupplierID:int,SupplierName:nvarchar,Phone:nvarchar,Email:nvarchar,Address:nvarchar,IsActive:bit,CreatedAt:datetime2'),
            (N'PurchaseReceipts', N'PurchaseReceiptID:int,SupplierID:int,ReceiptDate:datetime2,Note:nvarchar'),
            (N'PurchaseReceiptDetails', N'PurchaseReceiptDetailID:int,PurchaseReceiptID:int,ProductID:int,Quantity:int,UnitCost:decimal'),
            (N'Customers', N'CustomerID:int,CustomerName:nvarchar,Phone:nvarchar,Email:nvarchar,Address:nvarchar,LoyaltyPoints:int,IsActive:bit,CreatedAt:datetime2'),
            (N'Promotions', N'PromotionID:int,Code:nvarchar,DiscountType:varchar,DiscountValue:decimal,StartDate:datetime2,EndDate:datetime2,IsActive:bit'),
            (N'CustomerOnlineLinks', N'UserID:int,CustomerID:int,CreatedAt:datetime2'),
            (N'OnlineOrderBenefits', N'OrderID:int,CustomerID:int,PromotionID:int,PromotionCode:nvarchar,Subtotal:int,ShippingFee:int,PromotionDiscount:int,RedeemPoints:int,EarnBase:int'),
            (N'OnlineOrderBenefitLines', N'OrderID:int,OrderItemID:int,Quantity:int,PaidAmount:int,RedeemedPoints:int'),
            (N'OnlineLoyaltyEvents', N'OrderID:int,EventType:varchar,EventID:int,ReturnID:int,Points:int,RestoredPoints:int,ReversedEarnedPoints:int,CashRefundLimit:int,CreatedAt:datetime2'),
            (N'MemberBOnlineSchema', N'VersionNumber:int')
        ) expected(TableName, ColumnList)
        CROSS APPLY STRING_SPLIT(expected.ColumnList, ',') spec
        WHERE NOT EXISTS (
            SELECT 1 FROM sys.columns c
            WHERE c.object_id=OBJECT_ID(N'dbo.'+expected.TableName, 'U')
              AND c.name=LEFT(spec.value, CHARINDEX(':', spec.value)-1)
              AND TYPE_NAME(c.system_type_id)=SUBSTRING(spec.value, CHARINDEX(':', spec.value)+1, 128)
        )
    )
        THROW 50013, 'Member B online tables or required column types do not match version 1.', 1;

    IF EXISTS (
        SELECT 1
        FROM (VALUES
            (N'Suppliers', N'SupplierID'),
            (N'PurchaseReceipts', N'PurchaseReceiptID'),
            (N'PurchaseReceiptDetails', N'PurchaseReceiptDetailID'),
            (N'PurchaseReceiptDetails', N'PurchaseReceiptID,ProductID'),
            (N'Customers', N'CustomerID'),
            (N'Customers', N'Phone'),
            (N'Promotions', N'PromotionID'),
            (N'Promotions', N'Code'),
            (N'CustomerOnlineLinks', N'UserID'),
            (N'CustomerOnlineLinks', N'CustomerID'),
            (N'OnlineOrderBenefits', N'OrderID'),
            (N'OnlineOrderBenefitLines', N'OrderID,OrderItemID'),
            (N'OnlineOrderBenefitLines', N'OrderItemID'),
            (N'OnlineLoyaltyEvents', N'OrderID,EventType,EventID'),
            (N'MemberBOnlineSchema', N'VersionNumber')
        ) expected(TableName, KeyColumns)
        WHERE NOT EXISTS (
            SELECT 1 FROM sys.indexes i
            CROSS APPLY (
                SELECT STRING_AGG(c.name, N',') WITHIN GROUP (ORDER BY ic.key_ordinal) AS KeyColumns
                FROM sys.index_columns ic
                JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
                WHERE ic.object_id=i.object_id AND ic.index_id=i.index_id AND ic.key_ordinal>0
            ) actual
            WHERE i.object_id=OBJECT_ID(N'dbo.'+expected.TableName, 'U')
              AND i.is_unique=1 AND i.is_disabled=0 AND i.has_filter=0
              AND actual.KeyColumns=expected.KeyColumns
        )
    )
        THROW 50014, 'Member B online unique keys do not match version 1.', 1;

    IF EXISTS (
        SELECT 1
        FROM (VALUES
            (N'PurchaseReceipts', N'SupplierID', N'Suppliers', N'SupplierID'),
            (N'PurchaseReceiptDetails', N'PurchaseReceiptID', N'PurchaseReceipts', N'PurchaseReceiptID'),
            (N'PurchaseReceiptDetails', N'ProductID', N'products', N'id'),
            (N'CustomerOnlineLinks', N'UserID', N'users', N'id'),
            (N'CustomerOnlineLinks', N'CustomerID', N'Customers', N'CustomerID'),
            (N'OnlineOrderBenefits', N'OrderID', N'orders', N'id'),
            (N'OnlineOrderBenefits', N'CustomerID', N'Customers', N'CustomerID'),
            (N'OnlineOrderBenefits', N'PromotionID', N'Promotions', N'PromotionID'),
            (N'OnlineOrderBenefitLines', N'OrderID', N'OnlineOrderBenefits', N'OrderID'),
            (N'OnlineOrderBenefitLines', N'OrderItemID', N'order_items', N'id'),
            (N'OnlineLoyaltyEvents', N'OrderID', N'OnlineOrderBenefits', N'OrderID'),
            (N'OnlineLoyaltyEvents', N'ReturnID', N'order_returns', N'id')
        ) expected(ChildTable, ChildColumn, ParentTable, ParentColumn)
        WHERE NOT EXISTS (
            SELECT 1 FROM sys.foreign_keys fk
            JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id
            WHERE fk.parent_object_id=OBJECT_ID(N'dbo.'+expected.ChildTable, 'U')
              AND fk.referenced_object_id=OBJECT_ID(N'dbo.'+expected.ParentTable, 'U')
              AND COL_NAME(fc.parent_object_id, fc.parent_column_id)=expected.ChildColumn
              AND COL_NAME(fc.referenced_object_id, fc.referenced_column_id)=expected.ParentColumn
              AND fk.is_disabled=0 AND fk.is_not_trusted=0
              AND (SELECT COUNT(*) FROM sys.foreign_key_columns WHERE constraint_object_id=fk.object_id)=1
        )
    )
        THROW 50015, 'Member B online foreign keys do not match version 1.', 1;
    COMMIT;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    THROW;
END CATCH;
