import { Router } from 'express';
import { paymentController } from './controllers/PaymentController';
import { rateLimiter, requireIdempotencyKey } from './middleware';

const router = Router();

// ── Health ───────────────────────────────────────────────────────────────────
router.get('/health', (req, res) => paymentController.health(req, res));

// ── Payments ─────────────────────────────────────────────────────────────────
router.post(
  '/payments',
  rateLimiter,
  requireIdempotencyKey,
  (req, res, next) => paymentController.createPayment(req, res, next)
);

router.get(
  '/payments',
  rateLimiter,
  (req, res, next) => paymentController.listPayments(req, res, next)
);

router.get(
  '/payments/:id',
  rateLimiter,
  (req, res, next) => paymentController.getPayment(req, res, next)
);

// ── Webhooks ──────────────────────────────────────────────────────────────────
router.post(
  '/webhooks/payment',
  (req, res, next) => paymentController.handleWebhook(req, res, next)
);

export default router;
