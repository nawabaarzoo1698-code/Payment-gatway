import { RetryJob } from '../types';
import { logger } from '../utils/logger';
import { sleep } from '../utils/backoff';

type RetryHandler = (paymentId: string, attempt: number) => Promise<void>;

/**
 * RetryQueue – lightweight in-process queue for scheduling payment retries.
 *
 * Each job is scheduled after an exponential-backoff delay and executed
 * by the registered handler. The queue prevents scheduling duplicate
 * jobs for the same payment.
 */
export class RetryQueue {
  private pending = new Map<string, RetryJob>();   // paymentId → job
  private handler?: RetryHandler;
  private running = false;

  setHandler(handler: RetryHandler): void {
    this.handler = handler;
  }

  /**
   * Schedule a retry for a payment.
   * @param paymentId  – the payment to retry
   * @param attempt    – which attempt this will be (1-indexed)
   * @param delayMs    – how long to wait before retrying
   */
  schedule(paymentId: string, attempt: number, delayMs: number): void {
    if (this.pending.has(paymentId)) {
      logger.debug('RetryQueue: job already pending, skipping', { paymentId });
      return;
    }

    const job: RetryJob = {
      paymentId,
      attempt,
      scheduledAt: new Date(Date.now() + delayMs)
    };

    this.pending.set(paymentId, job);
    logger.info('RetryQueue: job scheduled', { paymentId, attempt, delayMs });

    // Fire-and-forget async execution
    this.executeAfterDelay(paymentId, delayMs);
  }

  private async executeAfterDelay(paymentId: string, delayMs: number): Promise<void> {
    await sleep(delayMs);

    const job = this.pending.get(paymentId);
    if (!job) {
      // Job was cancelled or already processed
      return;
    }

    this.pending.delete(paymentId);

    if (!this.handler) {
      logger.error('RetryQueue: no handler registered', { paymentId });
      return;
    }

    logger.info('RetryQueue: executing retry', { paymentId, attempt: job.attempt });
    try {
      await this.handler(paymentId, job.attempt);
    } catch (err) {
      logger.error('RetryQueue: handler threw an error', {
        paymentId,
        attempt: job.attempt,
        error: (err as Error).message
      });
    }
  }

  /**
   * Cancel a pending retry (e.g. payment succeeded via webhook).
   */
  cancel(paymentId: string): void {
    if (this.pending.delete(paymentId)) {
      logger.info('RetryQueue: job cancelled', { paymentId });
    }
  }

  hasPending(paymentId: string): boolean {
    return this.pending.has(paymentId);
  }

  pendingCount(): number {
    return this.pending.size;
  }

  clear(): void {
    this.pending.clear();
  }
}

export const retryQueue = new RetryQueue();
