SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID(N'dbo.PurchaseReceipts', N'U') IS NULL
        THROW 50016, 'Receipt idempotency requires the Member B online baseline.', 1;

    IF OBJECT_ID(N'dbo.PurchaseReceiptRequests', N'U') IS NULL
        CREATE TABLE dbo.PurchaseReceiptRequests (
            RequestKey UNIQUEIDENTIFIER NOT NULL,
            PurchaseReceiptID INT NOT NULL,
            PayloadHash CHAR(64) NOT NULL,
            CONSTRAINT PK_PurchaseReceiptRequests PRIMARY KEY (PurchaseReceiptID),
            CONSTRAINT UQ_PurchaseReceiptRequests_RequestKey UNIQUE (RequestKey),
            CONSTRAINT FK_PurchaseReceiptRequests_Receipt FOREIGN KEY (PurchaseReceiptID)
                REFERENCES dbo.PurchaseReceipts(PurchaseReceiptID)
        );

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
