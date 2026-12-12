-- SQL Server schema for Toy Shop (Member C: M1 + M4, plus M2 base tables)
IF DB_ID(N'ChildrenToyShop') IS NULL
BEGIN
    CREATE DATABASE ChildrenToyShop;
END
GO

USE ChildrenToyShop;
GO

-- M1 (C): Users table (only two roles: 'admin' and 'customer')
IF OBJECT_ID(N'dbo.users', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.users (
        id INT IDENTITY(1,1) PRIMARY KEY,
        full_name NVARCHAR(100) NOT NULL,
        username VARCHAR(30) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        phone VARCHAR(11) NULL,
        role VARCHAR(20) NOT NULL DEFAULT 'customer' CHECK (role IN ('admin', 'customer')),
        is_active BIT NOT NULL DEFAULT 1,
        token_version INT NOT NULL DEFAULT 0,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
END
GO

-- M1 (C): Revoked JWT tokens (for Admin logout / change-password)
IF OBJECT_ID(N'dbo.revoked_tokens', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.revoked_tokens (
        jti CHAR(32) PRIMARY KEY,
        expires_at DATETIME2 NOT NULL
    );
    CREATE INDEX IX_revoked_tokens_expires_at ON dbo.revoked_tokens(expires_at);
END
GO

-- M2 (A): Categories table
IF OBJECT_ID(N'dbo.categories', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.categories (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(100) NOT NULL UNIQUE,
        description NVARCHAR(500) NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
END
GO

-- M2 (A): Brands table
IF OBJECT_ID(N'dbo.brands', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.brands (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(100) NOT NULL UNIQUE,
        description NVARCHAR(500) NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
END
GO

-- M2 (A): Products table (stock_quantity >= 0 constraint for NFR-A01)
IF OBJECT_ID(N'dbo.products', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.products (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(200) NOT NULL,
        category_id INT NULL,
        brand_id INT NULL,
        suitable_age NVARCHAR(50) NULL,
        price INT NOT NULL,
        stock_quantity INT NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
        description NVARCHAR(MAX) NULL,
        image_url NVARCHAR(255) NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NULL,
        CONSTRAINT FK_products_categories FOREIGN KEY (category_id) REFERENCES dbo.categories(id),
        CONSTRAINT FK_products_brands FOREIGN KEY (brand_id) REFERENCES dbo.brands(id)
    );
END
GO

-- M4 (C): Shopping cart items per customer
IF OBJECT_ID(N'dbo.cart_items', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.cart_items (
        user_id INT NOT NULL,
        product_id INT NOT NULL,
        quantity INT NOT NULL CHECK (quantity >= 1),
        added_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_cart_items PRIMARY KEY (user_id, product_id),
        CONSTRAINT FK_cart_items_users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE,
        CONSTRAINT FK_cart_items_products FOREIGN KEY (product_id) REFERENCES dbo.products(id)
    );
END
GO

-- M4 (C): Online orders
IF OBJECT_ID(N'dbo.orders', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.orders (
        id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,
        receiver_name NVARCHAR(100) NOT NULL,
        phone VARCHAR(11) NOT NULL,
        province NVARCHAR(80) NOT NULL,
        district NVARCHAR(80) NOT NULL,
        ward NVARCHAR(80) NOT NULL,
        address NVARCHAR(255) NOT NULL,
        payment_method VARCHAR(20) NOT NULL CHECK (payment_method IN ('cod', 'bank_transfer')),
        payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'paid')),
        status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'shipping', 'completed', 'cancelled')),
        subtotal INT NOT NULL,
        shipping_fee INT NOT NULL,
        total INT NOT NULL,
        handled_by INT NULL,
        completed_at DATETIME2 NULL,
        refund_status VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (refund_status IN ('none', 'required')),
        refund_note NVARCHAR(255) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_orders_users FOREIGN KEY (user_id) REFERENCES dbo.users(id)
    );
END
GO

-- M4 (C): Order line items
IF OBJECT_ID(N'dbo.order_items', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_items (
        id INT IDENTITY(1,1) PRIMARY KEY,
        order_id INT NOT NULL,
        product_id INT NOT NULL,
        product_name NVARCHAR(200) NOT NULL,
        unit_price INT NOT NULL,
        quantity INT NOT NULL,
        CONSTRAINT FK_order_items_orders FOREIGN KEY (order_id) REFERENCES dbo.orders(id) ON DELETE CASCADE
    );
END
GO

-- M4 Admin (C): Order audit log
IF OBJECT_ID(N'dbo.order_events', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_events (
        id INT IDENTITY(1,1) PRIMARY KEY,
        order_id INT NOT NULL,
        admin_id INT NOT NULL,
        event_type VARCHAR(20) NOT NULL CHECK (event_type IN ('status', 'payment', 'return')),
        from_status VARCHAR(20) NULL,
        to_status VARCHAR(20) NULL,
        note NVARCHAR(255) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_order_events_orders FOREIGN KEY (order_id) REFERENCES dbo.orders(id) ON DELETE CASCADE
    );
    CREATE INDEX IX_order_events_order_id ON dbo.order_events(order_id);
END
GO

-- FR-A19: Return slips for completed orders within 7 days
IF OBJECT_ID(N'dbo.order_returns', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_returns (
        id INT IDENTITY(1,1) PRIMARY KEY,
        order_id INT NOT NULL,
        created_by INT NOT NULL,
        reason NVARCHAR(255) NOT NULL,
        restock BIT NOT NULL DEFAULT 1,
        refund_amount INT NOT NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_order_returns_orders FOREIGN KEY (order_id) REFERENCES dbo.orders(id)
    );
    CREATE INDEX IX_order_returns_order_id ON dbo.order_returns(order_id);
END
GO

IF OBJECT_ID(N'dbo.order_return_items', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.order_return_items (
        id INT IDENTITY(1,1) PRIMARY KEY,
        return_id INT NOT NULL,
        order_item_id INT NOT NULL,
        product_id INT NOT NULL,
        quantity INT NOT NULL,
        unit_price INT NOT NULL,
        CONSTRAINT FK_order_return_items_returns FOREIGN KEY (return_id) REFERENCES dbo.order_returns(id) ON DELETE CASCADE,
        CONSTRAINT FK_order_return_items_order_items FOREIGN KEY (order_item_id) REFERENCES dbo.order_items(id)
    );
END
GO

-- Seed sample categories (idempotent)
IF NOT EXISTS (SELECT 1 FROM dbo.categories)
BEGIN
    INSERT INTO dbo.categories (name, description) VALUES
        (N'Đồ chơi lắp ghép', N'Phát triển tư duy logic và sáng tạo'),
        (N'Xe mô hình & điều khiển', N'Xe mô hình, xe điều khiển từ xa'),
        (N'Thú bông', N'Thú nhồi bông an toàn cho bé');
END
GO

-- Seed sample brands (idempotent)
IF NOT EXISTS (SELECT 1 FROM dbo.brands)
BEGIN
    INSERT INTO dbo.brands (name, description) VALUES
        (N'LEGO', N'Thương hiệu lắp ghép nổi tiếng'),
        (N'Rastar', N'Xe mô hình điều khiển'),
        (N'ToyHouse', N'Thú bông cao cấp');
END
GO

-- Seed 5 sample products (including 1 out-of-stock item to test disabled buttons)
IF NOT EXISTS (SELECT 1 FROM dbo.products)
BEGIN
    DECLARE @catLego INT = (SELECT TOP 1 id FROM dbo.categories WHERE name = N'Đồ chơi lắp ghép');
    DECLARE @catCar  INT = (SELECT TOP 1 id FROM dbo.categories WHERE name = N'Xe mô hình & điều khiển');
    DECLARE @catBear INT = (SELECT TOP 1 id FROM dbo.categories WHERE name = N'Thú bông');

    DECLARE @brandLego INT = (SELECT TOP 1 id FROM dbo.brands WHERE name = N'LEGO');
    DECLARE @brandCar  INT = (SELECT TOP 1 id FROM dbo.brands WHERE name = N'Rastar');
    DECLARE @brandBear INT = (SELECT TOP 1 id FROM dbo.brands WHERE name = N'ToyHouse');

    INSERT INTO dbo.products (name, category_id, brand_id, suitable_age, price, stock_quantity, description) VALUES
        (N'Bộ xếp hình 100 mảnh', @catLego, @brandLego, N'6+', 120000, 25, N'Bộ xếp hình sáng tạo 100 mảnh giúp bé phát triển tư duy'),
        (N'Xe ô tô điều khiển từ xa', @catCar, @brandCar, N'6+', 350000, 0, N'Xe điều khiển từ xa tốc độ cao (đang hết hàng)'),
        (N'Gấu bông Teddy 40cm', @catBear, @brandBear, N'3+', 180000, 10, N'Gấu bông mềm mại an toàn cho trẻ nhỏ'),
        (N'Bộ lắp ghép Thành Phố 520 mảnh', @catLego, @brandLego, N'8+', 540000, 15, N'Bộ lắp ghép chủ đề thành phố cỡ lớn, đủ điều kiện miễn phí ship'),
        (N'Xe cứu hỏa mô hình hợp kim', @catCar, @brandCar, N'4+', 220000, 12, N'Xe mô hình hợp kim có âm thanh và đèn báo');
END
GO
