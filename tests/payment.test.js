const request = require('supertest');
const app = require('../src/app');
const store = require('../src/models/PaymentStore');
const { retryQueue } = require('../src/services/PaymentService');

// Speed up retries in tests
process.env.BASE_RETRY_DELAY_MS = '50';
process.env.MAX_RETRY_DELAY_MS = '200';
process.env.GATEWAY_MIN_DELAY_MS = '10';
process.env.GATEWAY_MAX_DELAY_MS = '50';
process.env.GATEWAY_TIMEOUT_MS = '200';
process.env.GATEWAY_TIMEOUT_RATE = '0';   // no timeouts by default

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function makePayload(overrides = {}) {
  return { amount: 99.99, currency: 'USD', customerId: 'cust_123', ...overrides };
}

beforeEach(() => {
  store.clear();
  retryQueue.clear();
  jest.restoreAllMocks();
  // Reset circuit breaker state for each test
  const cb = require('../src/services/CircuitBreaker');
  cb.state = 'CLOSED'; cb.failureCount = 0; cb.successCount = 0; cb.nextAttemptAt = null;
});

afterAll(() => {
  retryQueue.clear();
});

// ─── Validation ──────────────────────────────────────────────────────────────

describe('Input Validation', () => {
  test('rejects missing amount', async () => {
    const res = await request(app).post('/api/payments').send({ currency: 'USD', customerId: 'c1' });
    expect(res.status).toBe(400);
    expect(res.body.errors.some(e => e.includes('amount'))).toBe(true);
  });

  test('rejects negative amount', async () => {
    const res = await request(app).post('/api/payments').send({ amount: -5, currency: 'USD', customerId: 'c1' });
    expect(res.status).toBe(400);
  });

  test('rejects invalid currency', async () => {
    const res = await request(app).post('/api/payments').send({ amount: 10, currency: 'ZZZ', customerId: 'c1' });
    expect(res.status).toBe(400);
  });

  test('rejects missing customerId', async () => {
    const res = await request(app).post('/api/payments').send({ amount: 10, currency: 'USD' });
    expect(res.status).toBe(400);
  });

  test('accepts valid payload', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    jest.spyOn(gateway, 'charge').mockResolvedValue({ gatewayRef: 'gw_test', processedAt: new Date().toISOString() });
    const res = await request(app).post('/api/payments').send(makePayload());
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
  });
});

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('Payment Lifecycle - Success', () => {
  test('creates payment with PENDING status, eventually transitions to SUCCESS', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    jest.spyOn(gateway, 'charge').mockResolvedValue({ gatewayRef: 'gw_ok', processedAt: new Date().toISOString() });

    const create = await request(app).post('/api/payments').send(makePayload());
    expect(create.status).toBe(201);
    const id = create.body.payment.id;

    await sleep(200);

    const get = await request(app).get(`/api/payments/${id}`);
    expect(get.body.payment.status).toBe('SUCCESS');
    expect(get.body.payment.gatewayRef).toBe('gw_ok');
  });

  test('payment history records all transitions', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    jest.spyOn(gateway, 'charge').mockResolvedValue({ gatewayRef: 'gw_hist', processedAt: new Date().toISOString() });

    const res = await request(app).post('/api/payments').send(makePayload());
    const id = res.body.payment.id;
    await sleep(200);

    const payment = store.get(id);
    const statuses = payment.history.map(h => h.status);
    expect(statuses).toContain('PENDING');
    expect(statuses).toContain('PROCESSING');
    expect(statuses).toContain('SUCCESS');
  });
});

// ─── Failure & Retry ──────────────────────────────────────────────────────────

describe('Retry Logic', () => {
  test('retries on GATEWAY_TIMEOUT and succeeds eventually', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    let calls = 0;
    jest.spyOn(gateway, 'charge').mockImplementation(() => {
      calls++;
      if (calls < 3) return Promise.reject(Object.assign(new Error('timeout'), { code: 'GATEWAY_TIMEOUT' }));
      return Promise.resolve({ gatewayRef: 'gw_retry', processedAt: new Date().toISOString() });
    });

    const res = await request(app).post('/api/payments').send(makePayload());
    const id = res.body.payment.id;

    await sleep(2000); // allow retries to fire

    const payment = store.get(id);
    expect(payment.status).toBe('SUCCESS');
    expect(calls).toBe(3);
  });

  test('marks payment FAILED after maxRetries exhausted', async () => {
    process.env.MAX_RETRIES = '2';
    jest.resetModules();

    const gateway = require('../src/services/GatewaySimulator');
    jest.spyOn(gateway, 'charge').mockRejectedValue(
      Object.assign(new Error('timeout'), { code: 'GATEWAY_TIMEOUT' })
    );

    const res = await request(app).post('/api/payments').send(makePayload());
    const id = res.body.payment.id;

    await sleep(3000);

    const payment = store.get(id);
    expect(payment.status).toBe('FAILED');

    delete process.env.MAX_RETRIES;
  });

  test('does NOT retry non-retryable gateway failure (CARD_DECLINED)', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    jest.spyOn(gateway, 'charge').mockRejectedValue(
      Object.assign(new Error('Declined'), { code: 'GATEWAY_FAILURE', gatewayCode: 'CARD_DECLINED' })
    );

    const res = await request(app).post('/api/payments').send(makePayload());
    const id = res.body.payment.id;
    await sleep(300);

    const payment = store.get(id);
    expect(payment.status).toBe('FAILED');
    expect(payment.failureReason).toBe('CARD_DECLINED');
  });
});

// ─── Idempotency ──────────────────────────────────────────────────────────────

describe('Idempotency', () => {
  test('same idempotency key returns the same payment', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    jest.spyOn(gateway, 'charge').mockResolvedValue({ gatewayRef: 'gw_idem', processedAt: new Date().toISOString() });

    const key = 'idem-key-001';
    const first  = await request(app).post('/api/payments').set('Idempotency-Key', key).send(makePayload());
    const second = await request(app).post('/api/payments').set('Idempotency-Key', key).send(makePayload());

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(first.body.payment.id).toBe(second.body.payment.id);
  });

  test('different idempotency keys create different payments', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    jest.spyOn(gateway, 'charge').mockResolvedValue({ gatewayRef: 'gw_diff', processedAt: new Date().toISOString() });

    const a = await request(app).post('/api/payments').set('Idempotency-Key', 'key-A').send(makePayload());
    const b = await request(app).post('/api/payments').set('Idempotency-Key', 'key-B').send(makePayload());
    expect(a.body.payment.id).not.toBe(b.body.payment.id);
  });
});

// ─── Concurrency ──────────────────────────────────────────────────────────────

describe('Concurrency Control', () => {
  test('concurrent process calls on the same payment do not double-process', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    let calls = 0;
    jest.spyOn(gateway, 'charge').mockImplementation(async () => {
      calls++;
      await sleep(100);
      return { gatewayRef: 'gw_concurrent', processedAt: new Date().toISOString() };
    });

    const { payment } = store.create({ amount: 10, currency: 'USD', customerId: 'c1' });
    const { processPayment } = require('../src/services/PaymentService');

    await Promise.all([
      processPayment(payment.id),
      processPayment(payment.id),
      processPayment(payment.id),
    ]);

    expect(calls).toBe(1);
  });
});

// ─── Webhooks ─────────────────────────────────────────────────────────────────

describe('Webhook Handling', () => {
  test('early success webhook resolves a PROCESSING payment', async () => {
    const { payment } = store.create({ amount: 10, currency: 'USD', customerId: 'c1' });
    store.transition(payment.id, 'PROCESSING');

    const res = await request(app).post('/api/webhooks/payment').send({
      paymentId: payment.id,
      event: 'PAYMENT_SUCCESS',
      gatewayRef: 'gw_webhook',
    });
    expect(res.status).toBe(200);
    expect(res.body.payment.status).toBe('SUCCESS');
  });

  test('duplicate success webhook is idempotent', async () => {
    const { payment } = store.create({ amount: 10, currency: 'USD', customerId: 'c1' });
    store.transition(payment.id, 'PROCESSING');
    store.transition(payment.id, 'SUCCESS', { gatewayRef: 'gw_dup' });

    const res = await request(app).post('/api/webhooks/payment').send({
      paymentId: payment.id,
      event: 'PAYMENT_SUCCESS',
      gatewayRef: 'gw_dup',
    });
    expect(res.status).toBe(200);
    expect(res.body.payment.status).toBe('SUCCESS'); // no crash, still SUCCESS
  });

  test('failure webhook fails a PENDING payment', async () => {
    const { payment } = store.create({ amount: 10, currency: 'USD', customerId: 'c1' });

    const res = await request(app).post('/api/webhooks/payment').send({
      paymentId: payment.id,
      event: 'PAYMENT_FAILED',
      gatewayRef: 'gw_fail',
    });
    expect(res.status).toBe(200);
    expect(res.body.payment.status).toBe('FAILED');
  });

  test('webhook for unknown payment returns 404', async () => {
    const res = await request(app).post('/api/webhooks/payment').send({
      paymentId: 'nonexistent-id',
      event: 'PAYMENT_SUCCESS',
    });
    expect(res.status).toBe(404);
  });
});

// ─── Manual Retry ─────────────────────────────────────────────────────────────

describe('Manual Retry Endpoint', () => {
  test('can retry a FAILED payment', async () => {
    const gateway = require('../src/services/GatewaySimulator');
    jest.spyOn(gateway, 'charge').mockResolvedValue({ gatewayRef: 'gw_manual', processedAt: new Date().toISOString() });

    const { payment } = store.create({ amount: 10, currency: 'USD', customerId: 'c1' });
    store.transition(payment.id, 'PROCESSING');
    store.transition(payment.id, 'FAILED', { failureReason: 'CARD_DECLINED' });

    const res = await request(app).post(`/api/payments/${payment.id}/retry`);
    expect(res.status).toBe(200);
  });

  test('cannot retry a SUCCESS payment', async () => {
    const { payment } = store.create({ amount: 10, currency: 'USD', customerId: 'c1' });
    store.transition(payment.id, 'PROCESSING');
    store.transition(payment.id, 'SUCCESS', { gatewayRef: 'gw_s' });

    const res = await request(app).post(`/api/payments/${payment.id}/retry`);
    expect(res.status).toBe(409);
  });
});

// ─── Listing ──────────────────────────────────────────────────────────────────

describe('Payment Listing', () => {
  test('lists all payments with pagination', async () => {
    for (let i = 0; i < 5; i++) store.create({ amount: i + 1, currency: 'USD', customerId: `c${i}` });

    const res = await request(app).get('/api/payments?page=1&limit=3');
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBe(3);
    expect(res.body.total).toBe(5);
  });

  test('filters by status', async () => {
    const p1 = store.create({ amount: 1, currency: 'USD', customerId: 'c1' }).payment;
    const p2 = store.create({ amount: 2, currency: 'USD', customerId: 'c2' }).payment;
    store.transition(p1.id, 'PROCESSING');
    store.transition(p1.id, 'SUCCESS', { gatewayRef: 'gw_x' });

    const res = await request(app).get('/api/payments?status=SUCCESS');
    expect(res.body.items.every(p => p.status === 'SUCCESS')).toBe(true);
  });
});

// ─── System Status ────────────────────────────────────────────────────────────

describe('System Status', () => {
  test('returns circuit breaker and retry queue info', async () => {
    const res = await request(app).get('/api/system/status');
    expect(res.status).toBe(200);
    expect(res.body.circuitBreaker).toBeDefined();
    expect(typeof res.body.retryQueueSize).toBe('number');
  });
});
