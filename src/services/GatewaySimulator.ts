import { v4 as uuidv4 } from 'uuid';
import { GatewayResult } from '../types';
import { sleep } from '../utils/backoff';
import { logger } from '../utils/logger';

/**
 * GatewaySimulator – mimics a real payment gateway with:
 *  - Random success / failure outcomes
 *  - Simulated network latency
 *  - Occasional timeouts
 *  - Configurable failure rates for testing
 */
export class GatewaySimulator {
  private successRate: number;
  private timeoutRate: number;
  private minDelayMs: number;
  private maxDelayMs: number;
  private timeoutMs: number;

  constructor(options: {
    successRate?: number;
    timeoutRate?: number;
    minDelayMs?: number;
    maxDelayMs?: number;
    timeoutMs?: number;
  } = {}) {
    this.successRate = options.successRate ?? 0.7;   // 70% success
    this.timeoutRate = options.timeoutRate ?? 0.1;   // 10% timeout
    this.minDelayMs  = options.minDelayMs  ?? 100;
    this.maxDelayMs  = options.maxDelayMs  ?? 800;
    this.timeoutMs   = options.timeoutMs   ?? 3000;
  }

  /**
   * Simulate charging the given amount through the external gateway.
   */
  async charge(paymentId: string, amount: number, currency: string): Promise<GatewayResult> {
    const delayMs = this.randomDelay();
    logger.debug('Gateway: initiating charge', { paymentId, amount, currency, delayMs });

    const rand = Math.random();

    // Simulate timeout scenario
    if (rand < this.timeoutRate) {
      await sleep(this.timeoutMs);
      logger.warn('Gateway: timeout', { paymentId });
      return {
        status: 'TIMEOUT',
        errorMessage: 'Gateway request timed out',
        delayMs: this.timeoutMs
      };
    }

    // Simulate normal processing delay
    await sleep(delayMs);

    // Simulate failure scenario
    if (rand >= this.timeoutRate && rand < this.timeoutRate + (1 - this.successRate)) {
      const reason = this.randomFailureReason();
      logger.warn('Gateway: charge failed', { paymentId, reason });
      return {
        status: 'FAILED',
        errorMessage: reason,
        delayMs
      };
    }

    // Success
    const transactionId = `GTW-${uuidv4().substring(0, 8).toUpperCase()}`;
    logger.info('Gateway: charge succeeded', { paymentId, transactionId });
    return {
      status: 'SUCCESS',
      transactionId,
      delayMs
    };
  }

  private randomDelay(): number {
    return Math.floor(
      this.minDelayMs + Math.random() * (this.maxDelayMs - this.minDelayMs)
    );
  }

  private randomFailureReason(): string {
    const reasons = [
      'Insufficient funds',
      'Card declined',
      'Invalid card number',
      'Expired card',
      'Do not honor',
      'Transaction not permitted'
    ];
    return reasons[Math.floor(Math.random() * reasons.length)];
  }
}

// Singleton gateway instance
export const gateway = new GatewaySimulator();
