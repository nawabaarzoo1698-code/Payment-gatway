// ─────────────────────────────────────────────
//  Payment domain types
// ─────────────────────────────────────────────

export type PaymentStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'FAILED'
  | 'RETRYING';

export interface Payment {
  id: string;
  idempotencyKey: string;
  amount: number;
  currency: string;
  description: string;
  status: PaymentStatus;
  attempts: number;
  maxAttempts: number;
  gatewayTransactionId?: string;
  failureReason?: string;
  createdAt: Date;
  updatedAt: Date;
  processedAt?: Date;
}

export interface CreatePaymentRequest {
  amount: number;
  currency: string;
  description: string;
  idempotencyKey: string;
}

export interface PaymentStatusResponse {
  id: string;
  idempotencyKey: string;
  amount: number;
  currency: string;
  description: string;
  status: PaymentStatus;
  attempts: number;
  maxAttempts: number;
  gatewayTransactionId?: string;
  failureReason?: string;
  createdAt: Date;
  updatedAt: Date;
  processedAt?: Date;
}

// ─────────────────────────────────────────────
//  Gateway types
// ─────────────────────────────────────────────

export type GatewayResultStatus = 'SUCCESS' | 'FAILED' | 'TIMEOUT';

export interface GatewayResult {
  status: GatewayResultStatus;
  transactionId?: string;
  errorMessage?: string;
  delayMs: number;
}

// ─────────────────────────────────────────────
//  Webhook types
// ─────────────────────────────────────────────

export type WebhookEventType =
  | 'payment.success'
  | 'payment.failed'
  | 'payment.processing';

export interface WebhookPayload {
  eventType: WebhookEventType;
  transactionId: string;
  status: 'SUCCESS' | 'FAILED' | 'PROCESSING';
  timestamp: string;
  metadata?: Record<string, unknown>;
}

// ─────────────────────────────────────────────
//  Retry queue types
// ─────────────────────────────────────────────

export interface RetryJob {
  paymentId: string;
  attempt: number;
  scheduledAt: Date;
}

// ─────────────────────────────────────────────
//  Circuit breaker types
// ─────────────────────────────────────────────

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerConfig {
  failureThreshold: number;   // failures before opening
  successThreshold: number;   // successes in HALF_OPEN before closing
  timeout: number;            // ms to wait before trying HALF_OPEN
}
