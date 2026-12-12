SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID(N'dbo.Customers', N'U') IS NULL
       OR OBJECT_ID(N'dbo.Suppliers', N'U') IS NULL
       OR OBJECT_ID(N'dbo.Promotions', N'U') IS NULL
        THROW 50017, 'Member B create idempotency requires migration 05.', 1;

    IF OBJECT_ID(N'dbo.MemberBCreateRequests', N'U') IS NULL
        CREATE TABLE dbo.MemberBCreateRequests (
            Operation VARCHAR(12) NOT NULL,
            RequestKey UNIQUEIDENTIFIER NOT NULL,
            PayloadHash CHAR(64) NOT NULL,
            EntityID INT NOT NULL,
            CONSTRAINT UQ_MemberBCreateRequests_Operation_RequestKey UNIQUE (Operation, RequestKey),
            CONSTRAINT CK_MemberBCreateRequests_Operation CHECK (Operation IN ('suppliers', 'customers', 'promotions'))
        );

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
