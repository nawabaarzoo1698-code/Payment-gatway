import { Payment, PaymentStatus } from '../types';
import { logger } from '../utils/logger';

/**
 * PaymentStore – thread-safe, in-memory store.
 *
 * Uses a per-payment async mutex so that no two coroutines can mutate the
 * same payment record simultaneously (concurrency control requirement).
 */
export class PaymentStore {
  private payments = new Map<string, Payment>();
  private idempotencyIndex = new Map<string, string>(); // idempotencyKey → paymentId
  private locks = new Map<string, Promise<void>>();     // paymentId → lock chain

  // ── CRUD ────────────────────────────────────────────────────────────────

  save(payment: Payment): void {
    this.payments.set(payment.id, { ...payment });
    this.idempotencyIndex.set(payment.idempotencyKey, payment.id);
    logger.debug('Payment saved', { paymentId: payment.id, status: payment.status });
  }

  findById(id: string): Payment | undefined {
    const p = this.payments.get(id);
    return p ? { ...p } : undefined;
  }

  findByIdempotencyKey(key: string): Payment | undefined {
    const id = this.idempotencyIndex.get(key);
    return id ? this.findById(id) : undefined;
  }

  findAll(): Payment[] {
    return Array.from(this.payments.values()).map(p => ({ ...p }));
  }

  updateStatus(
    id: string,
    status: PaymentStatus,
    extra: Partial<Payment> = {}
  ): Payment {
    const payment = this.payments.get(id);
    if (!payment) throw new Error(`Payment ${id} not found`);

    const updated: Payment = {
      ...payment,
      ...extra,
      status,
      updatedAt: new Date()
    };
    this.payments.set(id, updated);
    logger.info('Payment status updated', { paymentId: id, status, attempts: updated.attempts });
    return { ...updated };
  }

  // ── Mutex locking ────────────────────────────────────────────────────────

  /**
   * Acquire an exclusive lock for a payment.
   * Returns a release function – callers MUST call it in a finally block.
   */
  async acquireLock(paymentId: string): Promise<() => void> {
    let release!: () => void;
    const newLock = new Promise<void>(resolve => { release = resolve; });

    const currentChain = this.locks.get(paymentId) ?? Promise.resolve();
    // Queue this lock AFTER any existing one
    this.locks.set(paymentId, currentChain.then(() => newLock));

    // Wait for the previous holder to release
    await currentChain;

    logger.debug('Lock acquired', { paymentId });
    return () => {
      logger.debug('Lock released', { paymentId });
      release();
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  clear(): void {
    this.payments.clear();
    this.idempotencyIndex.clear();
    this.locks.clear();
  }
}

// Singleton instance shared across the application
export const paymentStore = new PaymentStore();
