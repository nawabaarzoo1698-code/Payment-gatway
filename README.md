# Payment Processing System

A production-grade payment gateway simulation implementing all real-world backend patterns:
idempotency, retry with exponential backoff, concurrency control, circuit breaker, webhook handling, and rate limiting.

---

## Architecture

```
src/
├── config/          # Centralised tunables (env-overridable)
├── controllers/     # HTTP layer — thin, delegates to services
├── middleware/      # Validation, error handling
├── models/          # PaymentStore — in-memory state machine + mutex locks
├── services/
│   ├── PaymentService.js    # Orchestrator (lifecycle, retry, webhooks)
│   ├── GatewaySimulator.js  # External gateway mock (random outcomes)
│   ├── CircuitBreaker.js    # 3-state circuit breaker (CLOSED/OPEN/HALF_OPEN)
│   └── RetryQueue.js        # Async retry queue with exponential backoff + jitter
└── utils/           # Winston logger
tests/               # Jest + Supertest — covers all scenarios
```

---

## Payment States

```
PENDING ──► PROCESSING ──► SUCCESS
   ▲              │
   │    (retry)   ▼
   └───────── FAILED
```

| Transition | Trigger |
|---|---|
| PENDING → PROCESSING | First processing attempt |
| PROCESSING → SUCCESS | Gateway charge successful |
| PROCESSING → PENDING | Retryable failure (timeout) — schedules retry |
| PROCESSING → FAILED | Terminal failure (card declined) or max retries exceeded |
| PENDING → SUCCESS/FAILED | Webhook received before polling catches up |

---

## Key Design Decisions

### Idempotency
- Clients pass an `Idempotency-Key` header
- Duplicate requests with the same key return the **existing** payment (HTTP 200) without re-processing

### Retry Logic (Exponential Backoff + Jitter)
- Only retries **retryable** errors (timeouts, transient failures)
- Non-retryable errors (CARD_DECLINED, FRAUD_SUSPECTED, etc.) fail immediately
- Delay formula: `min(base * 2^attempt, maxDelay) ± 20% jitter`
- Configurable via `MAX_RETRIES`, `BASE_RETRY_DELAY_MS`, `MAX_RETRY_DELAY_MS`

### Concurrency Control
- In-process mutex lock (`PaymentStore._locks`) prevents parallel processing of the same payment
- Safe for single-process deployments; replace with Redis-based distributed lock for multi-instance

### Circuit Breaker
- Opens after `CB_FAILURE_THRESHOLD` consecutive failures
- Stays open for `CB_OPEN_TIMEOUT_MS` ms, then enters HALF_OPEN
- Closes after `CB_SUCCESS_THRESHOLD` successes in HALF_OPEN
- Payments hitting an open circuit are re-queued for retry

### Webhook Handling
- **Early callback**: resolves payment before background polling
- **Duplicate**: idempotent — no state change if already in terminal state
- **Conflicting**: logged and ignored

### Rate Limiting
- 100 requests/minute per IP on all `/api/` routes

---

## Quick Start

```bash
npm install
npm start          # http://localhost:3000
npm test           # run all tests
npm run test:coverage
```

---

## API Reference

### Create Payment
```
POST /api/payments
Headers: Idempotency-Key: <unique-key>   (optional but recommended)
Body: { "amount": 99.99, "currency": "USD", "customerId": "cust_123" }
```

### Get Payment
```
GET /api/payments/:id
```

### List Payments
```
GET /api/payments?page=1&limit=20&status=PENDING
```

### Retry Failed Payment
```
POST /api/payments/:id/retry
```

### Webhook (gateway callback)
```
POST /api/webhooks/payment
Body: { "paymentId": "...", "event": "PAYMENT_SUCCESS|PAYMENT_FAILED", "gatewayRef": "..." }
```

### System Status
```
GET /api/system/status   # circuit breaker state + retry queue depth
```

---

## Configuration

All tunables are environment variables with sensible defaults:

| Variable | Default | Description |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `MAX_RETRIES` | 3 | Max retry attempts |
| `BASE_RETRY_DELAY_MS` | 500 | Base backoff delay |
| `MAX_RETRY_DELAY_MS` | 10000 | Max backoff delay |
| `GATEWAY_SUCCESS_RATE` | 0.7 | Simulated gateway success probability |
| `GATEWAY_TIMEOUT_RATE` | 0.1 | Simulated timeout probability |
| `CB_FAILURE_THRESHOLD` | 5 | Failures before circuit opens |
| `CB_OPEN_TIMEOUT_MS` | 15000 | Circuit open duration (ms) |
| `RATE_LIMIT_MAX` | 100 | Max requests per minute |

---

## Bonus Features Implemented
- ✅ Queue-based async retry handling
- ✅ Circuit breaker (resilience pattern)
- ✅ Rate limiting (express-rate-limit)
- ✅ Full API documentation (this README)
- ✅ Structured JSON logging (Winston)
- ✅ Payment history audit trail
