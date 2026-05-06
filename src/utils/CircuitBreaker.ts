import { CircuitBreakerConfig, CircuitState } from '../types';
import { logger } from '../utils/logger';

/**
 * CircuitBreaker – prevents hammering a failing external service.
 *
 * States:
 *  CLOSED    – normal operation; failures counted
 *  OPEN      – requests fail fast; waits for timeout
 *  HALF_OPEN – one probe request allowed; success → CLOSED, fail → OPEN
 */
export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failureCount = 0;
  private successCount = 0;
  private lastFailureTime?: Date;
  private readonly config: CircuitBreakerConfig;

  constructor(config: Partial<CircuitBreakerConfig> = {}) {
    this.config = {
      failureThreshold: config.failureThreshold ?? 5,
      successThreshold: config.successThreshold ?? 2,
      timeout: config.timeout ?? 30_000  // 30 s
    };
  }

  get currentState(): CircuitState { return this.state; }
  get failures(): number { return this.failureCount; }

  /**
   * Wrap an async operation with circuit-breaker protection.
   */
  async execute<T>(operation: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      if (this.shouldAttemptReset()) {
        this.transitionTo('HALF_OPEN');
      } else {
        throw new Error('Circuit breaker is OPEN – request rejected');
      }
    }

    try {
      const result = await operation();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      throw err;
    }
  }

  private onSuccess(): void {
    this.failureCount = 0;
    if (this.state === 'HALF_OPEN') {
      this.successCount++;
      if (this.successCount >= this.config.successThreshold) {
        this.transitionTo('CLOSED');
      }
    }
  }

  private onFailure(): void {
    this.failureCount++;
    this.lastFailureTime = new Date();
    if (this.state === 'HALF_OPEN' || this.failureCount >= this.config.failureThreshold) {
      this.transitionTo('OPEN');
    }
  }

  private shouldAttemptReset(): boolean {
    if (!this.lastFailureTime) return false;
    return (Date.now() - this.lastFailureTime.getTime()) >= this.config.timeout;
  }

  private transitionTo(next: CircuitState): void {
    logger.warn('Circuit breaker state transition', { from: this.state, to: next });
    this.state = next;
    if (next === 'CLOSED') {
      this.failureCount = 0;
      this.successCount = 0;
    }
    if (next === 'HALF_OPEN') {
      this.successCount = 0;
    }
  }

  reset(): void {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.successCount = 0;
    this.lastFailureTime = undefined;
  }
}
