const router = require('express').Router();
const { requireAdmin } = require('../middleware/auth');
const { wrap, httpErr } = require('../utils/httpError');
const svc = require('../services/userService');

const idOf = (req) => { const n = Number(req.params.id); if (!Number.isInteger(n) || n < 1) throw httpErr(400, 'Mã không hợp lệ'); return n; };

router.use(requireAdmin);
router.get('/', wrap(async (req, res) => res.json({ users: await svc.listStaff() })));
router.post('/', wrap(async (req, res) => res.status(201).json({ user: await svc.createStaff(req.body || {}) })));
router.get('/:id', wrap(async (req, res) => res.json({ user: await svc.findStaff(idOf(req)) })));
router.delete('/:id', wrap(async (req, res) => res.json(await svc.deleteStaff(req.auth.user.id, idOf(req)))));
module.exports = router;
