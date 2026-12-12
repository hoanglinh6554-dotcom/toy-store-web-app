const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../src/utils/loyaltyRules');
const { points } = require('../../src/utils/operationsValidation');
const { quoteBenefits } = require('../../src/services/loyaltyService');

test('applies promotion before points and excludes shipping from earned points', () => {
    const quote = rules.totals({
        lines: [{ unit_price: 102500, quantity: 1 }],
        shippingFee: 30000, redeemPoints: 3,
        promotion: { PromotionID: 1, DiscountType: 'Percent', DiscountValue: 10 }
    });
    assert.equal(quote.promotionDiscount, 10250);
    assert.equal(quote.redeemDiscount, 3000);
    assert.equal(quote.earnBase, 89250);
    assert.equal(quote.payableTotal, 119250);
    assert.equal(points(quote.earnBase), 8);
    assert.equal(points(9999), 0);
    assert.equal(points(10000), 1);
});

test('rounds fractional promotion to dong, caps fixed discount, and rejects over-redemption', () => {
    const input = { lines: [{ unit_price: 101, quantity: 1 }], shippingFee: 30000 };
    const percent = { PromotionID: 2, DiscountType: 'Percent', DiscountValue: 50 };
    const fixed = { PromotionID: 3, DiscountType: 'Fixed', DiscountValue: 150 };
    assert.equal(rules.totals({ ...input, promotion: percent }).promotionDiscount, 51);
    assert.equal(rules.totals({ ...input, promotion: fixed }).payableTotal, 30000);
    assert.throws(() => rules.totals({ ...input, promotion: fixed, redeemPoints: 1 }), /merchandise/);
});

test('allocates remainder and nets prior returns without losing cash or points', () => {
    const lines = [{ id: 1, unit_price: 10001, quantity: 2 }, { id: 2, unit_price: 10003, quantity: 1 }];
    const benefits = rules.totals({ lines, shippingFee: 0, redeemPoints: 2 });
    const allocation = rules.allocateLines(lines, benefits).map((row, index) => ({
        ...row, unitPrice: lines[index].unit_price, returnedQuantity: 0
    }));
    const first = rules.returnDelta(allocation, [{ order_item_id: 1, quantity: 1 }], benefits);
    allocation[0].returnedQuantity += 1;
    const last = rules.returnDelta(allocation, [
        { order_item_id: 1, quantity: 1 }, { order_item_id: 2, quantity: 1 }
    ], benefits);
    assert.equal(first.maxCashRefund + last.maxCashRefund, benefits.earnBase);
    assert.equal(first.restoredPoints + last.restoredPoints, 2);
    assert.equal(first.reversedEarnedPoints + last.reversedEarnedPoints, points(benefits.earnBase));
    assert.throws(() => rules.returnDelta(allocation, [{ order_item_id: 1, quantity: 2 }], benefits), /quantity/);
    assert.throws(() => rules.returnDelta(allocation, [{ order_item_id: 99, quantity: 1 }], benefits), /item/);
});

test('quotes uppercase code without writing and rejects redemption on an unlinked account', async () => {
    const conn = {
        async query(statement, params) {
            assert.match(statement, /SELECT/);
            if (statement.includes('dbo.Promotions')) {
                assert.deepEqual(params, ['SAVE']);
                return [[{ PromotionID: 4, DiscountType: 'Fixed', DiscountValue: 5000 }]];
            }
            return [[]];
        }
    };
    const input = { userId: 1, lines: [{ unit_price: 25000, quantity: 1 }], shippingFee: 30000, promotionCode: ' save ' };
    assert.equal((await quoteBenefits(conn, input)).payableTotal, 50000);
    await assert.rejects(quoteBenefits(conn, { ...input, redeemPoints: 1 }), { status: 409 });
});

test('a 1 VND return cannot restore a whole point, regardless of line or return order', () => {
    for (const prices of [[999, 1], [1, 999]]) {
        for (const returns of [[1, 999], [999, 1]]) {
            const lines = prices.map((unit_price, index) => ({ id: index + 1, unit_price, quantity: 1 }));
            const benefits = rules.totals({ lines, shippingFee: 0, redeemPoints: 1 });
            const allocation = rules.allocateLines(lines, benefits).map((row, index) => ({
                ...row, unitPrice: prices[index], returnedQuantity: 0
            }));
            let gross = 0;
            let cash = 0;
            let points = 0;
            for (const price of returns) {
                const row = allocation.find(line => line.unitPrice === price);
                const delta = rules.returnDelta(allocation, [{ order_item_id: row.orderItemId, quantity: 1 }], benefits);
                gross += price;
                cash += delta.maxCashRefund;
                points += delta.restoredPoints;
                row.returnedQuantity = 1;
                assert.ok(cash + points * 1000 <= gross);
            }
            assert.equal(points, 1);
            assert.equal(cash, 0);
        }
    }
});

test('rejects invalid online redemption types and rounds fractional amounts directly', async () => {
    const input = { lines: [{ unit_price: 1, quantity: 1 }], shippingFee: 0 };
    for (const points of [true, [], [1], {}, '1', null, -1, 2147483648]) {
        assert.throws(() => rules.totals({ ...input, redeemPoints: points }), { status: 400 });
    }
    assert.equal(rules.totals({ ...input, promotion: { DiscountType: 'Percent', DiscountValue: 49.99 } }).promotionDiscount, 0);
    assert.equal(rules.totals({ ...input, promotion: { DiscountType: 'Percent', DiscountValue: 50 } }).promotionDiscount, 1);
    for (const promotionCode of [true, ['SAVE'], {}, 'ß'.repeat(26)]) {
        await assert.rejects(quoteBenefits({}, { ...input, userId: 1, promotionCode }), { status: 400 });
    }
});

test('concurrent account link unique violations are mapped to conflict', async () => {
    const { linkCustomer } = require('../../src/services/loyaltyService');
    for (const userId of [true, [1], {}, -1, 2147483648]) {
        await assert.rejects(linkCustomer({}, { userId, customerId: 2 }), { status: 400 });
    }
    for (const number of [2601, 2627]) {
        const db = {
            async query(statement) {
                if (statement.includes('INSERT')) throw Object.assign(new Error('Duplicate'), { number });
                return [[]];
            }
        };
        await assert.rejects(linkCustomer(db, { userId: 1, customerId: 2 }), { status: 409 });
    }
});

test('Member B admin API gates requests through host bearer authorization', async () => {
    const express = require('express');
    const { once } = require('node:events');
    const { createOnlineAdminApi } = require('../../src/routes/operationsRoutes');
    const app = express();
    let reads = 0;
    app.use('/admin', createOnlineAdminApi({
        db: { async query() { reads++; return [[{ SupplierID: 1 }]]; } },
        withTransaction() { throw new Error('Unexpected write'); },
        requireAdmin(req, res, next) {
            const auth = req.get('authorization');
            if (!auth) return res.sendStatus(401);
            if (auth !== 'Bearer test-admin') return res.sendStatus(403);
            next();
        }
    }));
    const server = app.listen(0, '127.0.0.1');
    try {
        await once(server, 'listening');
        const url = 'http://127.0.0.1:' + server.address().port + '/admin/suppliers';
        assert.equal((await fetch(url)).status, 401);
        assert.equal((await fetch(url, { headers: { Authorization: 'Bearer test-customer' } })).status, 403);
        const result = await fetch(url, { headers: { Authorization: 'Bearer test-admin' } });
        assert.equal(result.status, 200);
        assert.deepEqual(await result.json(), { records: [{ SupplierID: 1 }] });
        assert.equal(reads, 1);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('both online admin factories require an explicit admin middleware', () => {
    const routes = require('../../src/routes/operationsRoutes');
    const dependency = {
        db: { query() { assert.fail('Factory must not query'); } },
        withTransaction() { assert.fail('Factory must not start a transaction'); }
    };
    for (const factory of [routes.createOnlineAdminApi, routes.createOnlineRouter]) {
        assert.throws(() => factory(dependency), /Admin middleware is required/);
        assert.throws(() => factory({ ...dependency, requireAdmin: true }), /Admin middleware is required/);
    }
});

async function withMemberBHttp(app, check) {
    const { once } = require('node:events');
    const server = app.listen(0, '127.0.0.1');
    try {
        await once(server, 'listening');
        await check('http://127.0.0.1:' + server.address().port);
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
}

test('both online admin factories reject unauthorized GET and mutation endpoints before database access', async () => {
    const express = require('express');
    const { createOnlineAdminApi, createOnlineRouter } = require('../../src/routes/operationsRoutes');
    const app = express();
    let databaseAccesses = 0;
    function forbiddenDatabaseAccess() {
        databaseAccesses++;
        throw new Error('Unexpected database access');
    }
    const dependency = {
        db: { query: forbiddenDatabaseAccess },
        withTransaction: forbiddenDatabaseAccess,
        requireAdmin(req, res) { res.sendStatus(req.get('authorization') ? 403 : 401); }
    };
    app.use('/api/admin/member-b', createOnlineAdminApi(dependency));
    app.use('/member-b', createOnlineRouter(dependency));
    const jsonPaths = [
        ...['suppliers', 'customers', 'promotions', 'receipts', 'inventory'].map(path => ['GET', path]),
        ['POST', 'suppliers'], ['PATCH', 'suppliers/1'], ['POST', 'suppliers/1/deactivate'],
        ['POST', 'customers'], ['PATCH', 'customers/1'], ['POST', 'customers/1/deactivate'],
        ['POST', 'customers/1/link'],
        ['POST', 'promotions'], ['PATCH', 'promotions/1'], ['POST', 'promotions/1/deactivate'],
        ['POST', 'receipts']
    ];
    const htmlPaths = [['GET', ''], ...jsonPaths.map(([method, path]) =>
        method === 'PATCH' ? ['POST', path + '/update'] : [method, path])];
    await withMemberBHttp(app, async origin => {
        for (const [base, paths] of [['/api/admin/member-b', jsonPaths], ['/member-b', htmlPaths]]) {
            for (const [method, path] of paths) {
                const url = origin + base + '/' + path;
                const anonymous = await fetch(url, { method });
                assert.equal(anonymous.status, 401, method + ' ' + url);
                const customer = await fetch(url, { method, headers: { Authorization: 'Bearer test-customer' } });
                assert.equal(customer.status, 403, method + ' ' + url);
            }
        }
    });
    assert.equal(databaseAccesses, 0);
});

test('model exports only the online factory', () => {
    const model = require('../../src/models/operationsModel');
    assert.equal(typeof model.createOnlineModel, 'function');
    assert.deepEqual(Object.keys(model), ['createOnlineModel']);
});

test('controller exports only the its factory and no manual earn handler', () => {
    const controller = require('../../src/controllers/operationsController');
    assert.equal(typeof controller.createController, 'function');
    const handlers = controller.createController({}, true);
    assert.deepEqual(Object.keys(handlers).sort(),
        ['entity', 'inventory', 'linkCustomer', 'receipts', 'receive'].sort());
    assert.deepEqual(Object.keys(controller), ['createController']);
});

test('operations modules depend on an injected database adapter', () => {
    const { execFileSync } = require('node:child_process');
    const path = require('node:path');
    const probe = `
        const Module = require('node:module');
        const path = require('node:path');
        const forbidden = path.resolve('src/config/db.js');
        const resolve = Module._resolveFilename;
        try {
            Module._resolveFilename = function (...args) {
                const resolved = resolve.apply(this, args);
                if (resolved === forbidden) throw new Error('Legacy database adapter imported');
                return resolved;
            };
            for (const file of ['models/operationsModel', 'controllers/operationsController', 'routes/operationsRoutes']) {
                require('./src/' + file);
            }
        } finally {
            Module._resolveFilename = resolve;
        }
    `;
    assert.doesNotThrow(() => execFileSync(process.execPath, ['-e', probe], {
        cwd: path.resolve(__dirname, '../..'), stdio: 'pipe'
    }));
});

test('Manual Earn Points form and route are removed', () => {
    const { readFileSync } = require('node:fs');
    const path = require('node:path');
    const { createOnlineRouter } = require('../../src/routes/operationsRoutes');
    const router = createOnlineRouter({ db: { query() {} }, withTransaction() {}, requireAdmin() {} });
    const template = readFileSync(path.join(__dirname, '../../src/views/operations/entities.handlebars'), 'utf8');
    const postPaths = (router.stack ?? []).filter(layer => layer.route?.methods.post).map(layer => layer.route.path);
    assert.deepEqual({ manualForm: /\/loyalty\/earn|name=["']OrderID["']/.test(template), manualRoute: postPaths.includes('/loyalty/earn') },
        { manualForm: false, manualRoute: false });
});
