const { createHash, randomUUID } = require('node:crypto');
const express = require('express');
const { createController } = require('../controllers/operationsController');
const { createOnlineModel } = require('../models/operationsModel');
const { adminError, logCreateRequest } = require('../utils/operationsRequests');

function logReceiptRequest(channel, readKey) {
    return (req, res, next) => {
        const requestId = randomUUID();
        const key = readKey(req);
        const keyHash = typeof key === 'string' && /^[a-f0-9-]{36}$/i.test(key)
            ? createHash('sha256').update(key.toLowerCase()).digest('hex')
            : undefined;
        res.set('X-Request-ID', requestId);
        res.once('finish', () => console.info(JSON.stringify({
            event: 'purchase-receipt-post', at: new Date().toISOString(), requestId, channel, keyHash, status: res.statusCode,
        })));
        next();
    };
}

function createHtmlRouter(controller, requireAdmin) {
    const router = express.Router();
    router.use(requireAdmin);
    router.get('/', (req, res) => res.render('operations/home', { title: 'Quản lý kho và khách hàng' }));
    for (const kind of ['suppliers', 'customers', 'promotions']) {
        const handlers = controller.entity(kind);
        router.get('/' + kind, handlers.index);
        router.post('/' + kind, logCreateRequest(kind, 'html', req => req.body?.CreateRequestKey), handlers.create);
        router.post('/' + kind + '/:id/update', handlers.update);
        router.post('/' + kind + '/:id/deactivate', handlers.remove);
    }
    router.get('/receipts', controller.receipts);
    router.post('/receipts', logReceiptRequest('html', req => req.body?.ReceiptRequestKey), controller.receive);
    router.get('/inventory', controller.inventory);
    router.post('/customers/:id/link', controller.linkCustomer);
    router.use(adminError('html'));
    return router;
}

function requireOnlineDependencies({ db, withTransaction, requireAdmin }) {
    if (typeof requireAdmin !== 'function') throw new TypeError('Admin middleware is required for operations');
    if (typeof db?.query !== 'function' || typeof withTransaction !== 'function') {
        throw new TypeError('Operations require a database adapter and transaction wrapper');
    }
}

function createOnlineRouter(options) {
    requireOnlineDependencies(options);
    const controller = createController(createOnlineModel(options));
    return createHtmlRouter(controller, options.requireAdmin);
}

function createOnlineAdminApi(options) {
    requireOnlineDependencies(options);
    const model = createOnlineModel(options);
    const v = require('../utils/operationsValidation');
    const router = express.Router();
    const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

    router.use(options.requireAdmin);
    router.use(express.json({ limit: '100kb' }));
    for (const kind of ['suppliers', 'customers', 'promotions']) {
        router.get('/' + kind, wrap(async (req, res) => {
            res.json({ records: await model.list(kind, v.text(req.query.q, 150)) });
        }));
        router.post('/' + kind, logCreateRequest(kind, 'api', req => req.get('Idempotency-Key')), wrap(async (req, res) => {
            const id = await model.save(kind, req.body ?? {}, undefined, req.get('Idempotency-Key'));
            res.status(201).json({ id });
        }));
        router.patch('/' + kind + '/:id', wrap(async (req, res) => {
            await model.save(kind, req.body ?? {}, req.params.id);
            res.sendStatus(204);
        }));
        router.post('/' + kind + '/:id/deactivate', wrap(async (req, res) => {
            await model.deactivate(kind, req.params.id);
            res.sendStatus(204);
        }));
    }
    router.post('/customers/:id/link', wrap(async (req, res) => {
        res.json(await model.linkCustomer({ customerId: req.params.id, userId: req.body?.UserID }));
    }));
    router.get('/receipts', wrap(async (req, res) => res.json(await model.receiptData())));
    router.post('/receipts', logReceiptRequest('api', req => req.get('Idempotency-Key')), wrap(async (req, res) => {
        const receiptId = await model.receive(req.body ?? {}, req.get('Idempotency-Key'));
        res.status(201).json({ receiptId });
    }));
    router.get('/inventory', wrap(async (req, res) => {
        res.json({ rows: await model.inventory(req.query.threshold ?? 5) });
    }));
    router.use(adminError('api'));
    return router;
}

module.exports = { createOnlineRouter, createOnlineAdminApi };
