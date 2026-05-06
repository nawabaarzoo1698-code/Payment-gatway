import { v4 as uuidv4 } from 'uuid';
import {
  Payment,
  CreatePaymentRequest,
  PaymentStatus
} from '../types';
import { paymentStore } from '../models/PaymentStore';
import { GatewaySimulator, gateway as defaultGateway } from './GatewaySimulator';
import { retryQueue, RetryQueue } from '../queue/RetryQueue';
import { CircuitBreaker } from '../utils/CircuitBreaker';
import { exponentialBackoff } from '../utils/backoff';
import { logger } from '../utils/logger';

const MAX_ATTEMPTS = 3;

/**
 * PaymentService – orchestrates the full payment lifecycle.
 *
 * Responsibilities:
 *  1. Create payments (idempotency)
 *  2. Process payments via the gateway (with circuit breaker)
 *  3. Retry failed payments (exponential backoff, via RetryQueue)
 *  4. Handle webhook callbacks (deduplication, conflict resolution)
 *  5. Ensure concurrency safety via PaymentStore locks
 */
export class PaymentService {
  private gateway: GatewaySimulator;
  private queue: RetryQueue;
  private circuitBreaker: CircuitBreaker;

  constructor(
    gatewayInstance: GatewaySimulator = defaultGateway,
    queueInstance: RetryQueue = retryQueue
  ) {
    this.gateway = gatewayInstance;
    this.queue   = queueInstance;
    this.circuitBreaker = new CircuitBreaker({
      failureThreshold: 5,
      successThreshold: 2,
      timeout: 30_000
    });

    // Register retry handler
    this.queue.setHandler((paymentId, attempt) =>
      this.processPayment(paymentId, attempt)
    );
  }

  // ── Public API ──────────────────────────────────────────────────────────

  /**
   * Initiate a new payment or return the existing one for a given
   * idempotency key (idempotency requirement).
   */
  async createPayment(req: CreatePaymentRequest): Promise<Payment> {
    this.validateCreateRequest(req);

    // Idempotency check
    const existing = paymentStore.findByIdempotencyKey(req.idempotencyKey);
    if (existing) {
      logger.info('Idempotent payment request – returning existing', {
        paymentId: existing.id,
        status: existing.status
      });
      return existing;
    }

    const payment: Payment = {
      id: uuidv4(),
      idempotencyKey: req.idempotencyKey,
      amount: req.amount,
      currency: req.currency.toUpperCase(),
      description: req.description,
      status: 'PENDING',
      attempts: 0,
      maxAttempts: MAX_ATTEMPTS,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    paymentStore.save(payment);
    logger.info('Payment created', { paymentId: payment.id });

    // Kick off async processing (non-blocking)
    setImmediate(() => this.processPayment(payment.id, 1));

    return payment;
  }

  /**
   * Process (or retry) a payment by calling the external gateway.
   * This method is concurrency-safe: it acquires a per-payment lock.
   */
  async processPayment(paymentId: string, attempt: number): Promise<void> {
    const release = await paymentStore.acquireLock(paymentId);

    try {
      const payment = paymentStore.findById(paymentId);
      if (!payment) {
        logger.error('processPayment: payment not found', { paymentId });
        return;
      }

      // Guard: only process if in a retryable state
      if (!['PENDING', 'RETRYING'].includes(payment.status)) {
        logger.info('processPayment: skipping – terminal state', {
          paymentId,
          status: payment.status
        });
        return;
      }

      if (attempt > payment.maxAttempts) {
        this.markFailed(paymentId, 'Max retry attempts exceeded');
        return;
      }

      // Transition → PROCESSING
      paymentStore.updateStatus(paymentId, 'PROCESSING', { attempts: attempt });

      logger.info('processPayment: calling gateway', { paymentId, attempt });

      let result;
      try {
        result = await this.circuitBreaker.execute(() =>
          this.gateway.charge(paymentId, payment.amount, payment.currency)
        );
      } catch (err) {
        const msg = (err as Error).message;
        logger.error('processPayment: circuit breaker rejected request', {
          paymentId,
          error: msg
        });
        this.scheduleRetryOrFail(paymentId, attempt, msg);
        return;
      }

      if (result.status === 'SUCCESS') {
        paymentStore.updateStatus(paymentId, 'SUCCESS', {
          gatewayTransactionId: result.transactionId,
          processedAt: new Date(),
          attempts: attempt
        });
        this.queue.cancel(paymentId);
        logger.info('Payment succeeded', {
          paymentId,
          transactionId: result.transactionId,
          attempt
        });
        return;
      }

      // FAILED or TIMEOUT
      const reason = result.errorMessage ?? `Gateway returned ${result.status}`;
      this.scheduleRetryOrFail(paymentId, attempt, reason);

    } finally {
      release();
    }
  }

  /**
   * Handle an inbound webhook from the gateway.
   * Safely handles: duplicates, early callbacks, conflicting statuses.
   */
  async handleWebhook(
    transactionId: string,
    newStatus: 'SUCCESS' | 'FAILED' | 'PROCESSING',
    timestamp: string
  ): Promise<{ acknowledged: boolean; reason?: string }> {

    // Find payment by gateway transaction ID
    const all = paymentStore.findAll();
    const payment = all.find(p => p.gatewayTransactionId === transactionId);

    if (!payment) {
      logger.warn('Webhook: no payment found for transactionId', { transactionId });
      return { acknowledged: false, reason: 'Payment not found' };
    }

    const release = await paymentStore.acquireLock(payment.id);

    try {
      const current = paymentStore.findById(payment.id)!;

      // Duplicate: same status already set
      if (current.status === newStatus) {
        logger.info('Webhook: duplicate – status unchanged', {
          paymentId: current.id,
          status: newStatus
        });
        return { acknowledged: true, reason: 'Duplicate webhook – no change' };
      }

      // Terminal states are immutable
      if (current.status === 'SUCCESS' || current.status === 'FAILED') {
        logger.warn('Webhook: conflicting status for terminal payment', {
          paymentId: current.id,
          current: current.status,
          incoming: newStatus
        });
        return {
          acknowledged: false,
          reason: `Payment already in terminal state: ${current.status}`
        };
      }

      // Apply webhook update
      const mappedStatus: PaymentStatus =
        newStatus === 'SUCCESS'    ? 'SUCCESS'    :
        newStatus === 'FAILED'     ? 'FAILED'     :
        'PROCESSING';

      paymentStore.updateStatus(current.id, mappedStatus, {
        processedAt: mappedStatus === 'SUCCESS' ? new Date(timestamp) : undefined
      });

      if (mappedStatus === 'SUCCESS' || mappedStatus === 'FAILED') {
        this.queue.cancel(current.id);
      }

      logger.info('Webhook: applied status update', {
        paymentId: current.id,
        newStatus: mappedStatus
      });

      return { acknowledged: true };

    } finally {
      release();
    }
  }

  getPayment(id: string): Payment | undefined {
    return paymentStore.findById(id);
  }

  listPayments(): Payment[] {
    return paymentStore.findAll();
  }

  // ── Private helpers ─────────────────────────────────────────────────────

  private scheduleRetryOrFail(
    paymentId: string,
    currentAttempt: number,
    reason: string
  ): void {
    const payment = paymentStore.findById(paymentId);
    if (!payment) return;

    const nextAttempt = currentAttempt + 1;

    if (nextAttempt > payment.maxAttempts) {
      this.markFailed(paymentId, reason);
      return;
    }

    const delayMs = exponentialBackoff(currentAttempt - 1, 500, 15_000);
    paymentStore.updateStatus(paymentId, 'RETRYING', {
      failureReason: reason,
      attempts: currentAttempt
    });

    logger.info('Scheduling retry', {
      paymentId,
      nextAttempt,
      delayMs,
      reason
    });

    this.queue.schedule(paymentId, nextAttempt, delayMs);
  }

  private markFailed(paymentId: string, reason: string): void {
    paymentStore.updateStatus(paymentId, 'FAILED', { failureReason: reason });
    this.queue.cancel(paymentId);
    logger.error('Payment permanently failed', { paymentId, reason });
  }

  private validateCreateRequest(req: CreatePaymentRequest): void {
    if (!req.idempotencyKey || typeof req.idempotencyKey !== 'string') {
      throw new Error('idempotencyKey is required');
    }
    if (typeof req.amount !== 'number' || req.amount <= 0) {
      throw new Error('amount must be a positive number');
    }
    if (!req.currency || typeof req.currency !== 'string' || req.currency.length !== 3) {
      throw new Error('currency must be a 3-letter ISO code');
    }
    if (!req.description || typeof req.description !== 'string') {
      throw new Error('description is required');
    }
  }
}

// Singleton service instance
export const paymentService = new PaymentService();
