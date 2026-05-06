import { Request, Response, NextFunction } from 'express';
import { paymentService } from '../services/PaymentService';
import { CreatePaymentRequest, WebhookPayload } from '../types';
import { logger } from '../utils/logger';

export class PaymentController {

  /**
   * POST /payments
   * Initiate a new payment.
   */
  async createPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const body = req.body as Partial<CreatePaymentRequest>;

      const payment = await paymentService.createPayment({
        amount: body.amount!,
        currency: body.currency!,
        description: body.description!,
        idempotencyKey: body.idempotencyKey!
      });

      const statusCode = 201;
      res.status(statusCode).json({ success: true, data: payment });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /payments/:id
   * Retrieve a single payment by ID.
   */
  getPayment(req: Request, res: Response, next: NextFunction): void {
    try {
      const payment = paymentService.getPayment(req.params.id as string);
      if (!payment) {
        res.status(404).json({ success: false, error: 'Payment not found' });
        return;
      }
      res.json({ success: true, data: payment });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /payments
   * List all payments.
   */
  listPayments(_req: Request, res: Response, next: NextFunction): void {
    try {
      const payments = paymentService.listPayments();
      res.json({ success: true, data: payments, total: payments.length });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /webhooks/payment
   * Receive asynchronous status updates from the gateway.
   */
  async handleWebhook(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const payload = req.body as WebhookPayload;

      if (!payload.transactionId || !payload.status || !payload.timestamp) {
        res.status(400).json({ success: false, error: 'Invalid webhook payload' });
        return;
      }

      logger.info('Webhook received', {
        transactionId: payload.transactionId,
        status: payload.status,
        eventType: payload.eventType
      });

      const result = await paymentService.handleWebhook(
        payload.transactionId,
        payload.status,
        payload.timestamp
      );

      res.json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /health
   * Health check endpoint.
   */
  health(_req: Request, res: Response): void {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      service: 'payment-gateway'
    });
  }
}

export const paymentController = new PaymentController();
