const v = require('./operationsValidation');

function redemptionPoints(value = 0) {
    if (!Number.isInteger(value)) v.fail('Invalid redemption points');
    return v.integer(value, 0);
}

function onlineDiscount(promotion, subtotal) {
    if (!promotion) return 0;
    const { DiscountType: type, DiscountValue: value } = promotion;
    // Reuse legacy validation only. Online money is rounded once to the nearest dong.
    v.discount(type, value, 0);
    const hundredths = Math.round(value * 100);
    const amount = type === 'Percent'
        ? Math.floor((subtotal * hundredths + 5000) / 10000)
        : Math.floor((hundredths + 50) / 100);
    return Math.min(subtotal, amount);
}

function totals({ lines, shippingFee, promotion, redeemPoints = 0 }) {
    const subtotal = lines.reduce((sum, line) =>
        sum + v.integer(line.unit_price, 0) * v.integer(line.quantity), 0);
    v.integer(subtotal, 0);
    v.integer(shippingFee, 0);
    const points = redemptionPoints(redeemPoints);
    const promotionDiscount = onlineDiscount(promotion, subtotal);
    const redeemDiscount = points * 1000;
    const earnBase = subtotal - promotionDiscount - redeemDiscount;
    if (earnBase < 0) v.fail('Redemption exceeds merchandise value');
    return {
        subtotal, shippingFee, promotionId: promotion?.PromotionID ?? null,
        promotionDiscount, redeemPoints: points, redeemDiscount,
        earnBase, payableTotal: v.integer(earnBase + shippingFee, 0)
    };
}

function proportionalFloor(total, weight, denominator) {
    return denominator === 0 ? 0 : Number(BigInt(total) * BigInt(weight) / BigInt(denominator));
}

// Allocate paid cash in order-line ID order, including the final remainder.
function allocateLines(lines, benefits) {
    let gross = 0;
    let paid = 0;
    return lines.map(line => {
        gross += line.unit_price * line.quantity;
        const nextPaid = proportionalFloor(benefits.earnBase, gross, benefits.subtotal);
        const allocation = { orderItemId: line.id, quantity: line.quantity,
            paidAmount: nextPaid - paid };
        paid = nextPaid;
        return allocation;
    });
}

function returnDelta(allocations, lines, { earnBase, subtotal, redeemPoints }) {
    const byId = new Map(allocations.map(row => [row.orderItemId, row]));
    let paidBefore = 0;
    let paidAfter = 0;
    let grossBefore = 0;
    let grossAfter = 0;
    const requested = new Map();
    if (!Array.isArray(lines) || !lines.length) v.fail('Return lines required');
    for (const line of lines) {
        const id = v.integer(line.order_item_id);
        if (!byId.has(id) || requested.has(id)) v.fail('Invalid return item');
        requested.set(id, v.integer(line.quantity));
    }
    for (const row of allocations) {
        const before = row.returnedQuantity;
        const after = before + (requested.get(row.orderItemId) ?? 0);
        if (after > row.quantity) v.fail('Return quantity exceeds purchased quantity');
        const amount = quantity => proportionalFloor(row.paidAmount, quantity, row.quantity);
        grossBefore += row.unitPrice * before;
        grossAfter += row.unitPrice * after;
        paidBefore += amount(before);
        paidAfter += amount(after);
    }
    // The cumulative gross less allocated cash bounds the value that can be restored in points.
    const nonCash = subtotal - earnBase;
    const restored = (gross, paid) => proportionalFloor(redeemPoints, gross - paid, nonCash);
    return {
        maxCashRefund: paidAfter - paidBefore,
        restoredPoints: restored(grossAfter, paidAfter) - restored(grossBefore, paidBefore),
        reversedEarnedPoints: v.points(earnBase - paidBefore) - v.points(earnBase - paidAfter)
    };
}

module.exports = { redemptionPoints, totals, allocateLines, returnDelta };
