const { createHash } = require('node:crypto');
const v = require('../utils/operationsValidation');
const { businessConflict, sqlErrorNumber, validateRequestKey } = require('../utils/operationsRequests');
const { linkCustomer } = require('../services/loyaltyService');

const entities = {
    suppliers: { table: 'Suppliers', id: 'SupplierID', fields: ['SupplierName', 'Phone', 'Email', 'Address'] },
    customers: { table: 'Customers', id: 'CustomerID', fields: ['CustomerName', 'Phone', 'Email', 'Address'] },
    promotions: { table: 'Promotions', id: 'PromotionID', fields: ['Code', 'DiscountType', 'DiscountValue', 'StartDate', 'EndDate'] }
};

function createOnlineModel({ db, withTransaction }) {
    async function query(statement, params = {}, conn = db) {
        const bindings = [];
        const sqlText = statement.replace(/@(\w+)/g, (_, name) => {
            bindings.push(params[name]);
            return '?';
        });
        const [result] = await conn.query(sqlText, bindings);
        return result;
    }

    async function list(kind, search = '') {
        const entity = entities[kind];
        const params = { search: '%' + search + '%' };
        if (kind === 'customers') {
            return query(`
                SELECT c.*, l.UserID AS OnlineUserID FROM dbo.Customers c
                LEFT JOIN dbo.CustomerOnlineLinks l ON l.CustomerID=c.CustomerID
                WHERE (c.CustomerName LIKE @search OR c.Phone LIKE @search) ORDER BY c.CustomerID DESC`, params);
        }
        return query(`SELECT * FROM dbo.${entity.table}
            WHERE ${entity.fields[0]} LIKE @search ORDER BY ${entity.id} DESC`, params);
    }

    async function save(kind, body, id, requestKey) {
        const entity = entities[kind];
        const lengths = [150, 30, 254, 500];
        const values = kind === 'promotions'
            ? v.promotion(body)
            : Object.fromEntries(entity.fields.map((field, index) => [
                field, v.text(body[field], lengths[index], index === 0 || (kind === 'customers' && index === 1))
            ]));
        if (values.Email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.Email)) v.fail('Invalid email');

        try {
            if (id) {
                const assignments = entity.fields.map(field => field + '=@' + field).join(',');
                const result = await query(`UPDATE dbo.${entity.table}
                    SET ${assignments} WHERE ${entity.id}=@id`, { ...values, id: v.integer(id) });
                if (!result.affectedRows) v.fail('Record not found');
                return;
            }

            const key = validateRequestKey(requestKey);
            const fingerprint = createHash('sha256').update(JSON.stringify(values)).digest('hex');
            return await withTransaction(async conn => {
                const [existing] = await query(`SELECT EntityID, PayloadHash
                    FROM dbo.MemberBCreateRequests WITH (UPDLOCK,HOLDLOCK)
                    WHERE Operation=@kind AND RequestKey=CONVERT(uniqueidentifier,@key)`, { kind, key }, conn);
                if (existing) {
                    if (existing.PayloadHash !== fingerprint) {
                        throw businessConflict('Mã chống lặp đã được dùng với dữ liệu khác.');
                    }
                    return existing.EntityID;
                }

                const parameters = entity.fields.map(field => '@' + field).join(',');
                const [{ id: entityId }] = await query(`INSERT INTO dbo.${entity.table} (${entity.fields.join(',')})
                    OUTPUT INSERTED.${entity.id} AS id VALUES (${parameters})`, values, conn);
                await query(`INSERT dbo.MemberBCreateRequests(Operation,RequestKey,PayloadHash,EntityID)
                    VALUES(@kind,CONVERT(uniqueidentifier,@key),@fingerprint,@entityId)`,
                { kind, key, fingerprint, entityId }, conn);
                return entityId;
            });
        } catch (error) {
            const number = sqlErrorNumber(error);
            if ((number === 2601 || number === 2627) && (kind === 'customers' || kind === 'promotions')) {
                throw businessConflict(kind === 'customers'
                    ? 'Số điện thoại đã được sử dụng.' : 'Mã khuyến mãi đã tồn tại.');
            }
            throw error;
        }
    }

    async function deactivate(kind, id) {
        const entity = entities[kind];
        await query(`UPDATE dbo.${entity.table} SET IsActive=0 WHERE ${entity.id}=@id`, { id: v.integer(id) });
    }

    async function receive(body, requestKey) {
        if (typeof requestKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestKey)) {
            v.fail('A UUID v4 receipt idempotency key is required');
        }
        const key = requestKey.toLowerCase();
        const supplier = v.integer(body.SupplierID);
        const note = v.text(body.Note, 500);
        const ids = [body.ProductID].flat();
        const quantities = [body.Quantity].flat();
        const costs = [body.UnitCost].flat();
        if (!ids.length || ids.length > 100 || ids.length !== quantities.length || ids.length !== costs.length) {
            v.fail('Invalid receipt lines');
        }
        const lines = ids.map((id, index) => ({
            id: v.integer(id), qty: v.integer(quantities[index]), cost: v.money(costs[index])
        }));
        if (new Set(lines.map(line => line.id)).size !== lines.length) v.fail('Duplicate product');

        lines.sort((a, b) => a.id - b.id);
        const fingerprint = createHash('sha256').update(JSON.stringify({ supplier, note, lines })).digest('hex');
        return withTransaction(async conn => {
            const [existing] = await query(`SELECT PurchaseReceiptID, PayloadHash
                  FROM dbo.PurchaseReceiptRequests WITH (UPDLOCK,HOLDLOCK)
                 WHERE RequestKey=CONVERT(uniqueidentifier,@key)`, { key }, conn);
            if (existing) {
                if (existing.PayloadHash !== fingerprint) {
                    throw Object.assign(new Error('Receipt idempotency key already used with different data'), { status: 409 });
                }
                return existing.PurchaseReceiptID;
            }

            const suppliers = await query(`SELECT SupplierID FROM dbo.Suppliers WITH (UPDLOCK,HOLDLOCK)
                WHERE SupplierID=@supplier AND IsActive=1`, { supplier }, conn);
            if (!suppliers.length) v.fail('Supplier unavailable');
            const [{ PurchaseReceiptID: receipt }] = await query(`
                INSERT dbo.PurchaseReceipts(SupplierID,Note)
                OUTPUT INSERTED.PurchaseReceiptID VALUES(@supplier,@note)`, { supplier, note }, conn);
            await query(`INSERT dbo.PurchaseReceiptRequests(RequestKey,PurchaseReceiptID,PayloadHash)
                VALUES(CONVERT(uniqueidentifier,@key),@receipt,@fingerprint)`, { key, receipt, fingerprint }, conn);
            for (const line of lines) {
                const result = await query(`UPDATE dbo.products
                    SET stock_quantity=stock_quantity+@qty,updated_at=SYSUTCDATETIME()
                    WHERE id=@id AND is_active=1`, line, conn);
                if (!result.affectedRows) v.fail('Product unavailable');
                await query(`INSERT dbo.PurchaseReceiptDetails(PurchaseReceiptID,ProductID,Quantity,UnitCost)
                    VALUES(@receipt,@id,@qty,@cost)`, { receipt, ...line }, conn);
            }
            return receipt;
        });
    }

    async function inventory(threshold = 5) {
        return query(`SELECT id AS ProductID,name AS ProductName,stock_quantity AS StockQuantity
            FROM dbo.products WHERE is_active=1 AND stock_quantity<=@threshold ORDER BY stock_quantity`,
        { threshold: v.integer(threshold, 0) });
    }

    async function receiptData() {
        return {
            suppliers: await query('SELECT SupplierID,SupplierName FROM dbo.Suppliers WHERE IsActive=1'),
            products: await query('SELECT id AS ProductID,name AS ProductName FROM dbo.products WHERE is_active=1'),
            receipts: await query(`
                SELECT r.PurchaseReceiptID,r.ReceiptDate,s.SupplierName,p.name AS ProductName,d.Quantity,d.UnitCost
                  FROM dbo.PurchaseReceipts r JOIN dbo.Suppliers s ON s.SupplierID=r.SupplierID
                  JOIN dbo.PurchaseReceiptDetails d ON d.PurchaseReceiptID=r.PurchaseReceiptID
                  JOIN dbo.products p ON p.id=d.ProductID ORDER BY r.PurchaseReceiptID DESC`)
        };
    }

    return {
        entities, list, save, deactivate, receive, inventory, receiptData,
        linkCustomer: input => withTransaction(conn => linkCustomer(conn, input))
    };
}

module.exports = { createOnlineModel };
