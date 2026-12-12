const v = require('../utils/operationsValidation');
const rules = require('../utils/loyaltyRules');

async function rows(conn, sql, params) {
    const [result] = await conn.query(sql, params);
    return result;
}

function conflict(message, code) {
    throw Object.assign(new Error(message), { status: 409, statusCode: 409, code });
}

function normalizeCode(code) {
    if (code === undefined || code === null) return null;
    if (typeof code !== 'string') v.fail('Invalid promotion code');
    return v.text(code.trim().toUpperCase(), 50) || null;
}

async function linkedCustomer(conn, userId, lock = false) {
    const hint = lock ? ' WITH (UPDLOCK, HOLDLOCK)' : '';
    const [customer] = await rows(conn, `
        SELECT c.CustomerID, c.LoyaltyPoints
          FROM dbo.CustomerOnlineLinks l${hint}
          JOIN dbo.Customers c${hint} ON c.CustomerID=l.CustomerID
          JOIN dbo.users u ON u.id=l.UserID
         WHERE l.UserID=? AND c.IsActive=1 AND u.is_active=1 AND u.role='customer'`, [userId]);
    return customer;
}

function linkId(value) {
    // The compatibility form submits decimal strings. Reject JSON coercions.
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) {
        v.fail('Invalid account or customer ID');
    }
    return v.integer(value);
}

async function linkCustomer(conn, { userId, customerId }) {
    userId = linkId(userId);
    customerId = linkId(customerId);
    const [link] = await rows(conn, `
        SELECT UserID, CustomerID FROM dbo.CustomerOnlineLinks
         WHERE UserID=? OR CustomerID=?`, [userId, customerId]);
    if (link?.UserID === userId && link.CustomerID === customerId) return { userId, customerId };
    if (link) conflict('Account or customer already linked');
    try {
        const result = await rows(conn, `
            INSERT dbo.CustomerOnlineLinks (UserID, CustomerID)
            SELECT u.id, c.CustomerID
              FROM dbo.users u CROSS JOIN dbo.Customers c
             WHERE u.id=? AND u.role='customer' AND u.is_active=1 AND c.CustomerID=? AND c.IsActive=1`,
            [userId, customerId]);
        if (!result.affectedRows) conflict('Active customer account and profile required');
    } catch (error) {
        const number = error.number ?? error.originalError?.info?.number;
        if (number === 2601 || number === 2627) conflict('Account or customer already linked');
        throw error;
    }
    return { userId, customerId };
}

async function calculate(conn, input, lock) {
    const { userId, lines, shippingFee, promotionCode, redeemPoints } = input;
    const code = normalizeCode(promotionCode);
    let promotion;
    if (code) {
        const hint = lock ? ' WITH (UPDLOCK, HOLDLOCK)' : '';
        [promotion] = await rows(conn, `
            SELECT PromotionID, DiscountType, DiscountValue FROM dbo.Promotions${hint}
             WHERE Code=? AND IsActive=1 AND StartDate<=SYSUTCDATETIME() AND EndDate>SYSUTCDATETIME()`, [code]);
        if (!promotion) v.fail('Promotion unavailable');
    }
    const benefits = rules.totals({ lines, shippingFee, promotion, redeemPoints });
    const customer = await linkedCustomer(conn, v.integer(userId), lock);
    if (benefits.redeemPoints > (customer?.LoyaltyPoints ?? 0)) {
        conflict('Insufficient points or no active linked customer');
    }
    return { benefits, customer };
}

async function quoteBenefits(conn, input) {
    return (await calculate(conn, input, false)).benefits;
}

async function lockOrder(conn, orderId) {
    const [order] = await rows(conn, `
        SELECT id, user_id, status, subtotal, shipping_fee
          FROM dbo.orders WITH (UPDLOCK, HOLDLOCK) WHERE id=?`, [orderId]);
    if (!order) conflict('Online order unavailable');
    const [snapshot] = await rows(conn, 'SELECT * FROM dbo.OnlineOrderBenefits WHERE OrderID=?', [orderId]);
    return { order, snapshot };
}

function savedBenefits(snapshot) {
    return {
        subtotal: snapshot.Subtotal, shippingFee: snapshot.ShippingFee,
        promotionId: snapshot.PromotionID, promotionDiscount: snapshot.PromotionDiscount,
        redeemPoints: snapshot.RedeemPoints, redeemDiscount: snapshot.RedeemPoints * 1000,
        earnBase: snapshot.EarnBase, payableTotal: snapshot.EarnBase + snapshot.ShippingFee
    };
}

async function updatePoints(conn, customerId, delta, failureCode) {
    if (!delta) return;
    const result = await rows(conn, `
        UPDATE dbo.Customers SET LoyaltyPoints=LoyaltyPoints+?
         WHERE CustomerID=? AND LoyaltyPoints+?>=0`, [delta, customerId, delta]);
    if (!result.affectedRows) conflict('Insufficient points for this operation', failureCode);
}

async function findEvent(conn, orderId, type, eventId = 0) {
    const [event] = await rows(conn, `
        SELECT Points, RestoredPoints, ReversedEarnedPoints, CashRefundLimit FROM dbo.OnlineLoyaltyEvents
         WHERE OrderID=? AND EventType=? AND EventID=?`, [orderId, type, eventId]);
    return event;
}

async function recordEvent(conn, orderId, type, { points = 0, restoredPoints = 0,
    reversedEarnedPoints = 0, maxCashRefund = 0, returnId = null } = {}) {
    await rows(conn, `
        INSERT dbo.OnlineLoyaltyEvents
          (OrderID, EventType, EventID, ReturnID, Points, RestoredPoints, ReversedEarnedPoints, CashRefundLimit)
        VALUES (?,?,?,?,?,?,?,?)`,
    [orderId, type, returnId ?? 0, returnId, points, restoredPoints, reversedEarnedPoints, maxCashRefund]);
}

async function applyOrderBenefits(conn, { orderId, userId, promotionCode, redeemPoints = 0 }) {
    orderId = v.integer(orderId);
    userId = v.integer(userId);
    const code = normalizeCode(promotionCode);
    const points = rules.redemptionPoints(redeemPoints);
    const { order, snapshot } = await lockOrder(conn, orderId);
    if (order.user_id !== userId) conflict('Order does not belong to customer');
    if (snapshot) {
        if (snapshot.PromotionCode !== code || snapshot.RedeemPoints !== points) conflict('Order benefits already recorded');
        return savedBenefits(snapshot);
    }
    if (order.status !== 'pending') conflict('Pending order required');
    const lines = await rows(conn, `
        SELECT id, unit_price, quantity FROM dbo.order_items WHERE order_id=? ORDER BY id`, [orderId]);
    if (!lines.length) v.fail('Order lines required');
    const { benefits, customer } = await calculate(conn, {
        userId, lines, shippingFee: order.shipping_fee, promotionCode: code, redeemPoints: points
    }, true);
    if (benefits.subtotal !== order.subtotal) conflict('Order subtotal does not match its lines');
    await rows(conn, `
        INSERT dbo.OnlineOrderBenefits
          (OrderID, CustomerID, PromotionID, PromotionCode, Subtotal, ShippingFee, PromotionDiscount, RedeemPoints, EarnBase)
        VALUES (?,?,?,?,?,?,?,?,?)`, [orderId, customer?.CustomerID ?? null, benefits.promotionId, code,
        benefits.subtotal, benefits.shippingFee, benefits.promotionDiscount, points, benefits.earnBase]);
    for (const line of rules.allocateLines(lines, benefits)) {
        await rows(conn, `
            INSERT dbo.OnlineOrderBenefitLines (OrderID, OrderItemID, Quantity, PaidAmount, RedeemedPoints)
            VALUES (?,?,?,?,0)`, [orderId, line.orderItemId, line.quantity, line.paidAmount]);
    }
    if (points) {
        await updatePoints(conn, customer.CustomerID, -points);
        await recordEvent(conn, orderId, 'Redeem', { points });
    }
    return benefits;
}

async function earnOrderPoints(conn, { orderId }) {
    orderId = v.integer(orderId);
    const { order, snapshot } = await lockOrder(conn, orderId);
    if (order.status !== 'completed') conflict('Completed order required');
    if (!snapshot?.CustomerID) return { earnedPoints: 0 };
    const existing = await findEvent(conn, orderId, 'Earn');
    if (existing) return { earnedPoints: existing.Points };
    const points = v.points(snapshot.EarnBase);
    await updatePoints(conn, snapshot.CustomerID, points);
    await recordEvent(conn, orderId, 'Earn', { points });
    return { earnedPoints: points };
}

async function reverseCancelledOrderPoints(conn, { orderId }) {
    orderId = v.integer(orderId);
    const { order, snapshot } = await lockOrder(conn, orderId);
    if (order.status !== 'cancelled') conflict('Cancelled order required');
    if (!snapshot?.RedeemPoints) return { restoredPoints: 0 };
    const existing = await findEvent(conn, orderId, 'Cancel');
    if (existing) return { restoredPoints: existing.RestoredPoints };
    const restoredPoints = snapshot.RedeemPoints;
    await updatePoints(conn, snapshot.CustomerID, restoredPoints);
    await recordEvent(conn, orderId, 'Cancel', { restoredPoints });
    return { restoredPoints };
}

async function calculateReturn(conn, snapshot, lines) {
    const allocations = await rows(conn, `
        SELECT b.OrderItemID AS orderItemId, b.Quantity AS quantity, b.PaidAmount AS paidAmount,
               item.unit_price AS unitPrice, COALESCE(history.Quantity, 0) AS returnedQuantity
          FROM dbo.OnlineOrderBenefitLines b
          JOIN dbo.order_items item ON item.id=b.OrderItemID AND item.order_id=b.OrderID
          OUTER APPLY (
              SELECT SUM(i.quantity) AS Quantity FROM dbo.order_return_items i
              JOIN dbo.OnlineLoyaltyEvents e ON e.ReturnID=i.return_id AND e.EventType='Return'
              WHERE e.OrderID=b.OrderID AND i.order_item_id=b.OrderItemID
          ) history
         WHERE b.OrderID=?`, [snapshot.OrderID]);
    const delta = rules.returnDelta(allocations, lines, savedBenefits(snapshot));
    if (!await findEvent(conn, snapshot.OrderID, 'Earn')) delta.reversedEarnedPoints = 0;
    return delta;
}

async function quoteReturnBenefits(conn, { orderId, lines }) {
    const { order, snapshot } = await lockOrder(conn, v.integer(orderId));
    if (order.status !== 'completed') conflict('Completed order required');
    return snapshot ? calculateReturn(conn, snapshot, lines) : null;
}

async function reverseReturnedOrderPoints(conn, { orderId, returnId }) {
    orderId = v.integer(orderId);
    returnId = v.integer(returnId);
    const { order, snapshot } = await lockOrder(conn, orderId);
    if (order.status !== 'completed') conflict('Completed order required');
    const [receipt] = await rows(conn, 'SELECT refund_amount FROM dbo.order_returns WHERE id=? AND order_id=?', [returnId, orderId]);
    if (!receipt) conflict('Return does not belong to order');
    if (!snapshot) return null;
    const existing = await findEvent(conn, orderId, 'Return', returnId);
    if (existing) return { restoredPoints: existing.RestoredPoints, reversedEarnedPoints: existing.ReversedEarnedPoints,
        maxCashRefund: existing.CashRefundLimit };
    const lines = await rows(conn, 'SELECT order_item_id, quantity FROM dbo.order_return_items WHERE return_id=?', [returnId]);
    const delta = await calculateReturn(conn, snapshot, lines);
    if (receipt.refund_amount < 0 || receipt.refund_amount > delta.maxCashRefund) conflict('Refund exceeds merchandise paid for returned items');
    // Stop the transaction while A/C approve a policy for points already spent.
    await updatePoints(conn, snapshot.CustomerID, delta.restoredPoints - delta.reversedEarnedPoints,
        'MEMBER_B_RETURN_POINTS_POLICY_PENDING');
    await recordEvent(conn, orderId, 'Return', { ...delta, returnId });
    return delta;
}

module.exports = { quoteBenefits, applyOrderBenefits, earnOrderPoints, reverseCancelledOrderPoints,
    quoteReturnBenefits, reverseReturnedOrderPoints, linkCustomer };
