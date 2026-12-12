const { randomUUID } = require('node:crypto');
const v = require('../utils/operationsValidation');

const entityLabels = {
    customers: { title: 'Khách hàng', addTitle: 'Thêm khách hàng', searchHint: 'Tìm theo tên hoặc số điện thoại' },
    suppliers: { title: 'Nhà cung cấp', addTitle: 'Thêm nhà cung cấp', searchHint: 'Tìm theo tên nhà cung cấp' },
    promotions: { title: 'Khuyến mãi', addTitle: 'Thêm khuyến mãi', searchHint: 'Tìm theo mã khuyến mãi' }
};

const fieldLabels = {
    CustomerName: 'Tên khách hàng',
    SupplierName: 'Tên nhà cung cấp',
    Phone: 'Số điện thoại',
    Email: 'Địa chỉ thư điện tử',
    Address: 'Địa chỉ',
    Code: 'Mã khuyến mãi',
    DiscountType: 'Hình thức giảm giá',
    DiscountValue: 'Mức giảm',
    StartDate: 'Thời điểm bắt đầu',
    EndDate: 'Thời điểm kết thúc'
};

const discountOptions = [
    { value: 'Percent', label: 'Giảm theo phần trăm' },
    { value: 'Fixed', label: 'Giảm số tiền cố định' }
];

function describeField(name, value) {
    return {
        name,
        label: fieldLabels[name],
        value: value instanceof Date ? value.toISOString() : value,
        options: name === 'DiscountType' ? discountOptions : undefined
    };
}

const wrap = fn => (req, res, next) =>
    Promise.resolve(fn(req, res)).catch(next);

function createController(m) {
    function entity(kind) {
        return {
            index: wrap(async (req, res) => {
                const e = m.entities[kind];
                const q = v.text(req.query.q, 150);
                const rows = await m.list(kind, q);

                res.render('operations/entities', {
                    ...entityLabels[kind],
                    createRequestKey: randomUUID(),
                    kind,
                    q,
                    fields: e.fields.map(name => describeField(name)),
                    rows: rows.map(r => ({
                        id: r[e.id],
                        active: r.IsActive,
                        points: r.LoyaltyPoints,
                        onlineUserId: r.OnlineUserID,
                        values: e.fields.map(name => describeField(name, r[name]))
                    }))
                });
            }),

            create: wrap(async (req, res) => {
                await m.save(kind, req.body, undefined, req.body?.CreateRequestKey);
                res.redirect(req.baseUrl + '/' + kind);
            }),

            update: wrap(async (req, res) => {
                await m.save(kind, req.body, req.params.id);
                res.redirect(req.baseUrl + '/' + kind);
            }),

            remove: wrap(async (req, res) => {
                await m.deactivate(kind, req.params.id);
                res.redirect(req.baseUrl + '/' + kind);
            })
        };
    }

    return {
        entity,

        receipts: wrap(async (req, res) => {
            res.render('operations/receipts', {
                title: 'Phiếu nhập hàng',
                receiptRequestKey: randomUUID(),
                ...await m.receiptData()
            });
        }),

        receive: wrap(async (req, res) => {
            await m.receive(req.body, req.body?.ReceiptRequestKey);
            res.redirect(req.baseUrl + '/receipts');
        }),

        inventory: wrap(async (req, res) => {
            const threshold = v.integer(req.query.threshold ?? 5, 0);

            res.render('operations/inventory', {
                title: 'Tồn kho',
                threshold,
                rows: await m.inventory(threshold)
            });
        }),

        linkCustomer: wrap(async (req, res) => {
            await m.linkCustomer({ customerId: req.params.id, userId: req.body.UserID });
            res.redirect(req.baseUrl + '/customers');
        })
    };
}

module.exports = { createController };
