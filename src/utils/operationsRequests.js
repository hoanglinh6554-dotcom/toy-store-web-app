const { createHash, randomUUID } = require('node:crypto');
const { fail } = require('./operationsValidation');

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const browserMessages = new Map([
    ['Invalid integer', 'Vui lòng nhập số nguyên hợp lệ.'],
    ['Invalid amount', 'Số tiền hoặc mức giảm không hợp lệ.'],
    ['Invalid text', 'Thông tin bắt buộc đang để trống hoặc nội dung vượt quá độ dài cho phép.'],
    ['Invalid discount', 'Mức giảm phải lớn hơn 0. Nếu giảm theo phần trăm, mức giảm tối đa là 100%.'],
    ['Invalid dates', 'Nhập thời điểm hợp lệ và chọn thời điểm kết thúc sau thời điểm bắt đầu.'],
    ['Invalid email', 'Địa chỉ thư điện tử không hợp lệ.'],
    ['Record not found', 'Không tìm thấy bản ghi.'],
    ['Invalid account or customer ID', 'Mã tài khoản hoặc mã khách hàng không hợp lệ.'],
    ['Account or customer already linked', 'Tài khoản hoặc khách hàng đã được liên kết.'],
    ['Active customer account and profile required', 'Tài khoản mua hàng và hồ sơ khách hàng phải đang hoạt động.']
]);

function validateRequestKey(key) {
    if (typeof key !== 'string' || !uuidV4.test(key)) fail('Cần mã chống lặp UUID v4 hợp lệ.');
    return key.toLowerCase();
}

function businessConflict(message) {
    return Object.assign(new Error(message), { status: 409, statusCode: 409 });
}

function sqlErrorNumber(error) {
    const number = Number(error.number ?? error.originalError?.info?.number ?? error.originalError?.number);
    return Number.isInteger(number) ? number : undefined;
}

function logCreateRequest(operation, channel, readKey) {
    return (req, res, next) => {
        const requestId = randomUUID();
        const key = readKey(req);
        const keyHash = typeof key === 'string' && uuidV4.test(key)
            ? createHash('sha256').update(key.toLowerCase()).digest('hex') : undefined;
        res.set('X-Request-ID', requestId);
        res.once('finish', () => console.info(JSON.stringify({
            event: 'member-b-create', at: new Date().toISOString(), requestId,
            operation, channel, keyHash, status: res.statusCode,
        })));
        next();
    };
}

function adminError(channel) {
    return (error, req, res, next) => {
        if (res.headersSent) return next(error);
        const sqlNumber = sqlErrorNumber(error);
        const suppliedStatus = Number(error.status ?? error.statusCode);
        const knownClientError = Number.isInteger(suppliedStatus) && suppliedStatus >= 400 && suppliedStatus < 500;
        const status = sqlNumber !== undefined ? 500 : (knownClientError ? suppliedStatus : 500);
        const message = status === 500 ? 'Đã xảy ra lỗi. Vui lòng thử lại.'
            : (error.type ? 'Dữ liệu gửi lên không hợp lệ.' : error.message);
        const requestId = res.get('X-Request-ID') || randomUUID();
        res.set('X-Request-ID', requestId);
        if (status === 500) {
            console.error(JSON.stringify({ event: 'member-b-error', requestId, sqlNumber, status }));
        }
        if (channel === 'api') return res.status(status).json({ error: message });
        return res.status(status).render('operations/error', {
            title: 'Có lỗi xảy ra', message: browserMessages.get(message) ?? message, status
        });
    };
}

module.exports = { validateRequestKey, businessConflict, sqlErrorNumber, logCreateRequest, adminError };
