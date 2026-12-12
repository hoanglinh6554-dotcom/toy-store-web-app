const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const sql = require('mssql');
const b = require('../../src/services/loyaltyService');
const { createOnlineModel } = require('../../src/models/operationsModel');

const database = process.env.MEMBER_B_TEST_DB_NAME;
const enabled = process.env.MEMBER_B_RUN_SQL_TESTS === '1';
let pool;

function connection(parent) {
    return {
        async query(statement, parameters = []) {
            const request = new sql.Request(parent);
            let i = 0;
            const bound = statement.replace(/\?/g, () => {
                const name = 'p' + i;
                request.input(name, parameters[i++]);
                return '@' + name;
            });
            const result = await request.query(bound);
            const records = result.recordset ?? [];
            records.affectedRows = result.rowsAffected.reduce((total, count) => total + count, 0);
            return [records];
        }
    };
}

async function withTransaction(fn) {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
        const result = await fn(connection(tx));
        await tx.commit();
        return result;
    } catch (error) {
        await tx.rollback();
        throw error;
    }
}

async function isolated(fn) {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
        await fn(connection(tx));
    } finally {
        await tx.rollback();
    }
}

async function scalar(conn, statement, values) {
    const [[row]] = await conn.query(statement, values);
    return Object.values(row)[0];
}

async function fixture(conn, account) {
    const key = randomUUID().replaceAll('-', '').slice(0, 20);
    const userId = account?.userId ?? await scalar(conn, `INSERT dbo.users(full_name,username,password_hash,role)
        OUTPUT INSERTED.id VALUES('Test',?,'fixture','customer')`, [key]);
    const customerId = account?.customerId ?? await scalar(conn, `INSERT dbo.Customers(CustomerName,Phone,LoyaltyPoints)
        OUTPUT INSERTED.CustomerID VALUES('Test',?,20)`, [key]);
    const productId = await scalar(conn, `INSERT dbo.products(name,price,stock_quantity)
        OUTPUT INSERTED.id VALUES('Test',50000,2)`);
    const orderId = await scalar(conn, `INSERT dbo.orders
        (user_id,receiver_name,phone,province,district,ward,address,payment_method,subtotal,shipping_fee,total)
        OUTPUT INSERTED.id VALUES(?,'Test','0900000000','P','D','W','A','cod',100000,30000,130000)`, [userId]);
    const itemId = await scalar(conn, `INSERT dbo.order_items(order_id,product_id,product_name,unit_price,quantity)
        OUTPUT INSERTED.id VALUES(?,?,'Test',50000,2)`, [orderId, productId]);
    return { userId, customerId, productId, orderId, itemId };
}

async function createReturn(conn, ids, refund) {
    const returnId = await scalar(conn, `INSERT dbo.order_returns(order_id,created_by,reason,refund_amount)
        OUTPUT INSERTED.id VALUES(?,1,'Test',?)`, [ids.orderId, refund]);
    await conn.query(`INSERT dbo.order_return_items(return_id,order_item_id,product_id,quantity,unit_price)
        VALUES(?,?,?,1,50000)`, [returnId, ids.itemId, ids.productId]);
    return returnId;
}

test.before(async () => {
    if (!enabled) return;
    if (!/^ToyShop_MemberB_Test_[a-z0-9_]+$/i.test(database ?? '') ||
        database.toLowerCase() === process.env.DB_NAME?.toLowerCase() ||
        !process.env.MEMBER_B_TEST_DB_SERVER || !process.env.MEMBER_B_TEST_DB_USER) {
        throw new Error('An explicitly provisioned, separate Member B test database is required');
    }
    const [server, instanceName] = process.env.MEMBER_B_TEST_DB_SERVER.split('\\');
    pool = new sql.ConnectionPool({
        server, database, user: process.env.MEMBER_B_TEST_DB_USER,
        password: process.env.MEMBER_B_TEST_DB_PASSWORD,
        options: { instanceName, trustServerCertificate: true, encrypt: true }
    });
    await pool.connect();
    const { recordset: [target] } = await pool.request().query(`
        SELECT DB_NAME() AS name, COL_LENGTH('dbo.products','id') AS online,
               COL_LENGTH('dbo.Products','ProductID') AS legacy,
               OBJECT_ID('dbo.MemberBTestDatabaseMarker', 'U') AS marker`);
    assert.equal(target.name.toLowerCase(), database.toLowerCase());
    assert.ok(target.online && !target.legacy && target.marker, 'Verify the dedicated online test database before running');
    const migration = readFileSync(path.join(__dirname, '../../database/05_inventory_and_loyalty.sql'), 'utf8');
    await pool.request().batch(migration);
    await pool.request().batch(migration);
    const receipts = readFileSync(path.join(__dirname, '../../database/06_receipt_idempotency.sql'), 'utf8');
    await pool.request().batch(receipts);
    await pool.request().batch(receipts);
});

test.after(async () => { if (pool) await pool.close(); });
const options = { skip: !enabled && 'Requires verified Member B SQL test database' };

test('SQL Server checkout, earn, and two partial returns reconcile exactly', options, () => isolated(async conn => {
    const ids = await fixture(conn);
    assert.deepEqual(await b.linkCustomer(conn, ids), { userId: ids.userId, customerId: ids.customerId });
    const duplicateUser = await scalar(conn, `INSERT dbo.users(full_name,username,password_hash,role)
        OUTPUT INSERTED.id VALUES('Other',?,'fixture','customer')`, [randomUUID().slice(0, 24)]);
    await assert.rejects(b.linkCustomer(conn, { ...ids, userId: duplicateUser }), { status: 409 });
    const code = 'TEST_' + randomUUID().toUpperCase();
    await conn.query(`INSERT dbo.Promotions(Code,DiscountType,DiscountValue,StartDate,EndDate)
        VALUES(?,'Percent',10,DATEADD(DAY,-1,SYSUTCDATETIME()),DATEADD(DAY,1,SYSUTCDATETIME()))`, [code]);
    const input = { ...ids, redeemPoints: 4, promotionCode: code.toLowerCase() };
    const quote = await b.quoteBenefits(conn, { ...input, lines: [{ unit_price: 50000, quantity: 2 }], shippingFee: 30000 });
    const applied = await b.applyOrderBenefits(conn, input);
    assert.deepEqual(applied, quote);
    assert.equal(applied.payableTotal, 116000);
    assert.deepEqual(await b.applyOrderBenefits(conn, input), applied);
    await assert.rejects(b.applyOrderBenefits(conn, { ...input, redeemPoints: 5 }), { status: 409 });
    await conn.query("UPDATE dbo.orders SET status='completed',total=? WHERE id=?", [applied.payableTotal, ids.orderId]);
    assert.deepEqual(await b.earnOrderPoints(conn, ids), { earnedPoints: 8 });
    assert.deepEqual(await b.earnOrderPoints(conn, ids), { earnedPoints: 8 });
    for (let i = 0; i < 2; i++) {
        const quote = await b.quoteReturnBenefits(conn, { ...ids, lines: [{ order_item_id: ids.itemId, quantity: 1 }] });
        assert.deepEqual(quote, { maxCashRefund: 43000, restoredPoints: 2, reversedEarnedPoints: 4 });
        const input = { ...ids, returnId: await createReturn(conn, ids, quote.maxCashRefund) };
        assert.deepEqual(await b.reverseReturnedOrderPoints(conn, input), quote);
        assert.deepEqual(await b.reverseReturnedOrderPoints(conn, input), quote);
    }
    assert.equal(await scalar(conn, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]), 20);
}));

test('SQL Server cancellation, legacy fallback, expired promotion and policy guard', options, () => isolated(async conn => {
    const ids = await fixture(conn);
    await b.linkCustomer(conn, ids);
    await b.applyOrderBenefits(conn, { ...ids, redeemPoints: 3 });
    await conn.query("UPDATE dbo.orders SET status='cancelled' WHERE id=?", [ids.orderId]);
    assert.deepEqual(await b.reverseCancelledOrderPoints(conn, ids), { restoredPoints: 3 });
    assert.deepEqual(await b.reverseCancelledOrderPoints(conn, ids), { restoredPoints: 3 });
    assert.equal(await scalar(conn, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]), 20);
    const other = await fixture(conn);
    const code = 'TEST_' + randomUUID().toUpperCase();
    await conn.query(`INSERT dbo.Promotions(Code,DiscountType,DiscountValue,StartDate,EndDate)
        VALUES(?,'Fixed',1000,DATEADD(DAY,-2,SYSUTCDATETIME()),DATEADD(DAY,-1,SYSUTCDATETIME()))`, [code]);
    await assert.rejects(b.applyOrderBenefits(conn, { ...other, promotionCode: code }), /Promotion unavailable/);
    await conn.query("UPDATE dbo.orders SET status='completed' WHERE id=?", [other.orderId]);
    assert.equal(await b.quoteReturnBenefits(conn, other), null);
    const low = await fixture(conn);
    await b.linkCustomer(conn, low);
    await b.applyOrderBenefits(conn, low);
    await conn.query("UPDATE dbo.orders SET status='completed' WHERE id=?", [low.orderId]);
    await b.earnOrderPoints(conn, low);
    await conn.query('UPDATE dbo.Customers SET LoyaltyPoints=0 WHERE CustomerID=?', [low.customerId]);
    const returnId = await createReturn(conn, low, 50000);
    await assert.rejects(b.reverseReturnedOrderPoints(conn, { ...low, returnId }),
        { code: 'MEMBER_B_RETURN_POINTS_POLICY_PENDING' });
}));

test('SQL Server M3 receipt and low stock use online inventory', options, () => isolated(async conn => {
    const { productId } = await fixture(conn);
    const model = createOnlineModel({ db: conn, withTransaction: fn => fn(conn) });
    const supplierId = await scalar(conn, "INSERT dbo.Suppliers(SupplierName) OUTPUT INSERTED.SupplierID VALUES('Test')");
    const receipt = await model.receive({ SupplierID: supplierId, ProductID: productId, Quantity: 3, UnitCost: 2.5 }, 'ad0bd4aa-940c-4bc7-9c8d-ccba2e0879aa');
    assert.ok(receipt > 0);
    assert.equal(await scalar(conn, 'SELECT stock_quantity FROM dbo.products WHERE id=?', [productId]), 5);
    assert.equal((await model.inventory(5)).find(row => row.ProductID === productId).StockQuantity, 5);
    assert.ok((await model.receiptData()).receipts.some(row => row.PurchaseReceiptID === receipt));
}));

async function removeFixtures(conn, fixtures) {
    for (const ids of fixtures) {
        for (const table of ['OnlineLoyaltyEvents', 'OnlineOrderBenefitLines', 'OnlineOrderBenefits']) {
            await conn.query(`DELETE dbo.${table} WHERE OrderID=?`, [ids.orderId]);
        }
        await conn.query('DELETE dbo.order_items WHERE order_id=?', [ids.orderId]);
        await conn.query('DELETE dbo.orders WHERE id=?', [ids.orderId]);
        await conn.query('DELETE dbo.products WHERE id=?', [ids.productId]);
    }
    const ids = fixtures[0];
    await conn.query('DELETE dbo.CustomerOnlineLinks WHERE UserID=?', [ids.userId]);
    await conn.query('DELETE dbo.Customers WHERE CustomerID=?', [ids.customerId]);
    await conn.query('DELETE dbo.users WHERE id=?', [ids.userId]);
}

test('SQL Server aborts an entire M3 receipt when a later product is unavailable', options, async () => {
    const db = connection(pool);
    const sku = 'TEST_' + randomUUID();
    const [productId, missingId, supplierId] = await withTransaction(async conn => [
        await scalar(conn, 'INSERT dbo.products(name,price,stock_quantity) OUTPUT INSERTED.id VALUES(?,100,2)', [sku]),
        await scalar(conn, 'INSERT dbo.products(name,price,stock_quantity,is_active) OUTPUT INSERTED.id VALUES(?,100,2,0)', [sku]),
        await scalar(conn, 'INSERT dbo.Suppliers(SupplierName) OUTPUT INSERTED.SupplierID VALUES(?)', [sku])
    ]);
    try {
        const model = createOnlineModel({ db, withTransaction });
        await assert.rejects(model.receive({
            SupplierID: supplierId, ProductID: [productId, missingId], Quantity: [3, 4], UnitCost: [1, 1]
        }, randomUUID()), /Product unavailable/);
        assert.equal(await scalar(db, 'SELECT stock_quantity FROM dbo.products WHERE id=?', [productId]), 2);
        assert.equal(await scalar(db, 'SELECT COUNT(*) FROM dbo.PurchaseReceipts WHERE SupplierID=?', [supplierId]), 0);
    } finally {
        await withTransaction(async conn => {
            await conn.query('DELETE dbo.Suppliers WHERE SupplierID=?', [supplierId]);
            await conn.query('DELETE dbo.products WHERE name=?', [sku]);
        });
    }
});

test('SQL Server rolls back checkout after a debit and return after writing and restocking', options, async () => {
    const db = connection(pool);
    const ids = await withTransaction(async conn => {
        const result = await fixture(conn);
        await b.linkCustomer(conn, result);
        return result;
    });
    try {
        const failure = new Error('Simulated host failure');
        await assert.rejects(withTransaction(async conn => {
            await b.applyOrderBenefits(conn, { ...ids, redeemPoints: 4 });
            assert.equal(await scalar(conn, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]), 16);
            throw failure;
        }), failure);
        assert.equal(await scalar(db, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]), 20);
        assert.equal(await scalar(db, 'SELECT COUNT(*) FROM dbo.OnlineOrderBenefits WHERE OrderID=?', [ids.orderId]), 0);

        await withTransaction(async conn => {
            const applied = await b.applyOrderBenefits(conn, { ...ids, redeemPoints: 4 });
            await conn.query("UPDATE dbo.orders SET status='completed',total=? WHERE id=?", [applied.payableTotal, ids.orderId]);
            await b.earnOrderPoints(conn, ids);
        });
        const before = await scalar(db, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]);
        for (const restock of [false, true]) {
            await assert.rejects(withTransaction(async conn => {
                const lines = [{ order_item_id: ids.itemId, quantity: 1 }];
                const quote = await b.quoteReturnBenefits(conn, { ...ids, lines });
                const returnId = await createReturn(conn, ids, quote.maxCashRefund);
                if (restock) {
                    await conn.query('UPDATE dbo.products SET stock_quantity=stock_quantity+1 WHERE id=?', [ids.productId]);
                    await b.reverseReturnedOrderPoints(conn, { ...ids, returnId });
                }
                throw failure;
            }), failure);
            assert.equal(await scalar(db, 'SELECT COUNT(*) FROM dbo.order_returns WHERE order_id=?', [ids.orderId]), 0);
            assert.equal(await scalar(db, 'SELECT stock_quantity FROM dbo.products WHERE id=?', [ids.productId]), 2);
            assert.equal(await scalar(db, "SELECT COUNT(*) FROM dbo.OnlineLoyaltyEvents WHERE OrderID=? AND EventType='Return'", [ids.orderId]), 0);
            assert.equal(await scalar(db, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]), before);
        }
    } finally {
        await withTransaction(conn => removeFixtures(conn, [ids]));
    }
});

test('SQL Server concurrent checkouts cannot spend the same points', options, async () => {
    const db = connection(pool);
    const fixtures = await withTransaction(async conn => {
        const first = await fixture(conn);
        await b.linkCustomer(conn, first);
        return [first, await fixture(conn, first)];
    });
    try {
        const results = await Promise.allSettled(fixtures.map(ids => withTransaction(conn =>
            b.applyOrderBenefits(conn, { ...ids, redeemPoints: 20 }))));
        assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
        assert.match(results.find(result => result.status === 'rejected').reason.message, /Insufficient points/);
        const [first, second] = fixtures;
        assert.equal(await scalar(db, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [first.customerId]), 0);
        assert.equal(await scalar(db, 'SELECT COUNT(*) FROM dbo.OnlineOrderBenefits WHERE OrderID IN (?,?)',
            [first.orderId, second.orderId]), 1);
    } finally {
        await withTransaction(conn => removeFixtures(conn, fixtures));
    }
});

test('SQL Server rejects missing or deactivated promotions without saving any benefits', options, () => isolated(async conn => {
    const ids = await fixture(conn);
    const quote = { ...ids, lines: [{ unit_price: 50000, quantity: 2 }], shippingFee: 30000 };
    const missing = 'TEST_' + randomUUID().toUpperCase();
    await assert.rejects(b.quoteBenefits(conn, { ...quote, promotionCode: missing }),
        { status: 400, message: 'Promotion unavailable' });
    await assert.rejects(b.applyOrderBenefits(conn, { ...ids, promotionCode: missing }),
        { status: 400, message: 'Promotion unavailable' });

    const code = 'TEST_' + randomUUID().toUpperCase();
    await conn.query(`INSERT dbo.Promotions(Code,DiscountType,DiscountValue,StartDate,EndDate)
        VALUES(?,'Fixed',1000,DATEADD(DAY,-1,SYSUTCDATETIME()),DATEADD(DAY,1,SYSUTCDATETIME()))`, [code]);
    assert.equal((await b.quoteBenefits(conn, { ...quote, promotionCode: code })).promotionDiscount, 1000);
    await conn.query('UPDATE dbo.Promotions SET IsActive=0 WHERE Code=?', [code]);
    await assert.rejects(b.quoteBenefits(conn, { ...quote, promotionCode: code }),
        { status: 400, message: 'Promotion unavailable' });
    await assert.rejects(b.applyOrderBenefits(conn, { ...ids, promotionCode: code }),
        { status: 400, message: 'Promotion unavailable' });
    assert.equal(await scalar(conn, 'SELECT COUNT(*) FROM dbo.OnlineOrderBenefits WHERE OrderID=?', [ids.orderId]), 0);
}));

test('SQL Server blocks redemption when the linked profile or account becomes inactive', options, () => isolated(async conn => {
    const ids = await fixture(conn);
    await b.linkCustomer(conn, ids);
    const input = { ...ids, redeemPoints: 1 };
    await conn.query('UPDATE dbo.Customers SET IsActive=0 WHERE CustomerID=?', [ids.customerId]);
    await assert.rejects(b.applyOrderBenefits(conn, input), { status: 409 });
    await conn.query('UPDATE dbo.Customers SET IsActive=1 WHERE CustomerID=?', [ids.customerId]);
    await conn.query('UPDATE dbo.users SET is_active=0 WHERE id=?', [ids.userId]);
    await assert.rejects(b.applyOrderBenefits(conn, input), { status: 409 });
    assert.equal(await scalar(conn, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]), 20);
    assert.equal(await scalar(conn, 'SELECT COUNT(*) FROM dbo.OnlineOrderBenefits WHERE OrderID=?', [ids.orderId]), 0);
}));

test('SQL Server rejects redemption above the balance or post-promotion merchandise value', options, () => isolated(async conn => {
    const ids = await fixture(conn);
    await b.linkCustomer(conn, ids);
    await assert.rejects(b.applyOrderBenefits(conn, { ...ids, redeemPoints: 21 }),
        { status: 409, message: 'Insufficient points or no active linked customer' });
    const code = 'TEST_' + randomUUID().toUpperCase();
    await conn.query(`INSERT dbo.Promotions(Code,DiscountType,DiscountValue,StartDate,EndDate)
        VALUES(?,'Fixed',90000,DATEADD(DAY,-1,SYSUTCDATETIME()),DATEADD(DAY,1,SYSUTCDATETIME()))`, [code]);
    await assert.rejects(b.applyOrderBenefits(conn, { ...ids, promotionCode: code, redeemPoints: 11 }),
        { status: 400, message: 'Redemption exceeds merchandise value' });
    assert.equal(await scalar(conn, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]), 20);
    assert.equal(await scalar(conn, 'SELECT COUNT(*) FROM dbo.OnlineOrderBenefits WHERE OrderID=?', [ids.orderId]), 0);
    assert.equal(await scalar(conn, 'SELECT COUNT(*) FROM dbo.OnlineLoyaltyEvents WHERE OrderID=?', [ids.orderId]), 0);
}));

test('SQL Server rejects earning before order completion even with a linked snapshot', options, () => isolated(async conn => {
    const ids = await fixture(conn);
    await b.linkCustomer(conn, ids);
    await b.applyOrderBenefits(conn, ids);
    await assert.rejects(b.earnOrderPoints(conn, ids), { status: 409, message: 'Completed order required' });
    assert.equal(await scalar(conn, 'SELECT LoyaltyPoints FROM dbo.Customers WHERE CustomerID=?', [ids.customerId]), 20);
    assert.equal(await scalar(conn, "SELECT COUNT(*) FROM dbo.OnlineLoyaltyEvents WHERE OrderID=? AND EventType='Earn'", [ids.orderId]), 0);
}));

test('SQL Server repeats the same profile link without adding another row', options, () => isolated(async conn => {
    const ids = await fixture(conn);
    const pair = { userId: ids.userId, customerId: ids.customerId };
    assert.deepEqual(await b.linkCustomer(conn, pair), pair);
    assert.deepEqual(await b.linkCustomer(conn, pair), pair);
    assert.equal(await scalar(conn, 'SELECT COUNT(*) FROM dbo.CustomerOnlineLinks WHERE UserID=? OR CustomerID=?',
        [ids.userId, ids.customerId]), 1);
}));
