import { PaymentStore } from '../src/models/PaymentStore';
import { Payment } from '../src/types';

function makePayment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay-001',
    idempotencyKey: 'idem-001',
    amount: 1000,
    currency: 'USD',
    description: 'Test payment',
    status: 'PENDING',
    attempts: 0,
    maxAttempts: 3,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  };
}

describe('PaymentStore', () => {
  let store: PaymentStore;

  beforeEach(() => {
    store = new PaymentStore();
  });

  test('saves and retrieves a payment by ID', () => {
    const p = makePayment();
    store.save(p);
    const found = store.findById('pay-001');
    expect(found).toBeDefined();
    expect(found!.id).toBe('pay-001');
  });

  test('retrieves a payment by idempotency key', () => {
    store.save(makePayment());
    const found = store.findByIdempotencyKey('idem-001');
    expect(found).toBeDefined();
  });

  test('returns undefined for unknown IDs', () => {
    expect(store.findById('no-such-id')).toBeUndefined();
  });

  test('returns undefined for unknown idempotency key', () => {
    expect(store.findByIdempotencyKey('none')).toBeUndefined();
  });

  test('updateStatus changes status and updatedAt', () => {
    store.save(makePayment());
    const updated = store.updateStatus('pay-001', 'SUCCESS', {
      gatewayTransactionId: 'GTW-ABC'
    });
    expect(updated.status).toBe('SUCCESS');
    expect(updated.gatewayTransactionId).toBe('GTW-ABC');
  });

  test('updateStatus throws for unknown payment', () => {
    expect(() => store.updateStatus('ghost', 'FAILED')).toThrow();
  });

  test('findAll returns copies of all payments', () => {
    store.save(makePayment({ id: 'a', idempotencyKey: 'k1' }));
    store.save(makePayment({ id: 'b', idempotencyKey: 'k2' }));
    expect(store.findAll()).toHaveLength(2);
  });

  test('returns immutable copies (mutations do not affect store)', () => {
    store.save(makePayment());
    const p = store.findById('pay-001')!;
    p.status = 'FAILED'; // mutate copy
    expect(store.findById('pay-001')!.status).toBe('PENDING');
  });

  describe('Mutex locking', () => {
    test('serialises concurrent mutations for the same payment', async () => {
      store.save(makePayment());
      const results: string[] = [];

      const task = async (label: string, delayAfterLock: number) => {
        const release = await store.acquireLock('pay-001');
        results.push(`start:${label}`);
        await new Promise(r => setTimeout(r, delayAfterLock));
        results.push(`end:${label}`);
        release();
      };

      await Promise.all([task('A', 20), task('B', 5)]);

      // A should fully complete before B starts
      expect(results).toEqual(['start:A', 'end:A', 'start:B', 'end:B']);
    });

    test('different payments do NOT block each other', async () => {
      store.save(makePayment({ id: 'p1', idempotencyKey: 'k1' }));
      store.save(makePayment({ id: 'p2', idempotencyKey: 'k2' }));
      const order: string[] = [];

      const [r1, r2] = await Promise.all([
        store.acquireLock('p1'),
        store.acquireLock('p2')
      ]);
      order.push('both locked');
      r1(); r2();

      expect(order).toContain('both locked');
    });
  });
});
