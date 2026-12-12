const benefitsService = require('../services/loyaltyService');
const router = require('express').Router();
const { requireAdmin } = require('../middleware/auth');
const { wrap, httpErr } = require('../utils/httpError');
const svc = require('../services/adminOrderService');

const idOf = (req) => { const n = Number(req.params.id); if (!Number.isInteger(n) || n < 1) throw httpErr(400, 'Mã đơn không hợp lệ'); return n; };

router.use(requireAdmin);
router.get('/', wrap(async (req, res) => res.json({ orders: await svc.listOrders(req.query.status) })));
router.get('/:id', wrap(async (req, res) => res.json(await svc.getOrder(idOf(req)))));
router.patch('/:id/status', wrap(async (req, res) => {
  const { status, note } = req.body || {};
  res.json(await svc.changeStatus(req.auth.user.id, idOf(req), status, note, benefitsService));
}));
router.patch('/:id/confirm-payment', wrap(async (req, res) => res.json(await svc.confirmPayment(req.auth.user.id, idOf(req)))));
router.post('/:id/returns', wrap(async (req, res) => res.status(201).json(await svc.createReturn(req.auth.user.id, idOf(req), req.body || {}, benefitsService))));
module.exports = router;
