import {
  assertTransition,
  canTransition,
  classifyRejection,
  evaluateConfirmation,
  nextStatusAfterConfirmation,
  signPayload,
  verifyWebhook,
} from './webhook';

const SECRET = 'test-secret';
const NOW = new Date('2026-12-03T10:00:00Z');
const TIMESTAMP = String(Math.floor(NOW.getTime() / 1000));
const BODY = JSON.stringify({ poId: 'PO-1', confirmedQty: 10 });

describe('signPayload / verifyWebhook', () => {
  it('accepts a correctly signed payload inside the window', () => {
    const signature = signPayload(SECRET, TIMESTAMP, BODY);
    const result = verifyWebhook({
      secret: SECRET,
      timestamp: TIMESTAMP,
      rawBody: BODY,
      signature,
      now: NOW,
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a tampered body', () => {
    const signature = signPayload(SECRET, TIMESTAMP, BODY);
    const result = verifyWebhook({
      secret: SECRET,
      timestamp: TIMESTAMP,
      rawBody: BODY + ' ',
      signature,
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a signature from the wrong secret', () => {
    const signature = signPayload('other-secret', TIMESTAMP, BODY);
    const result = verifyWebhook({
      secret: SECRET,
      timestamp: TIMESTAMP,
      rawBody: BODY,
      signature,
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });

  it('rejects an old timestamp', () => {
    const old = String(Math.floor(NOW.getTime() / 1000) - 600);
    const signature = signPayload(SECRET, old, BODY);
    const result = verifyWebhook({
      secret: SECRET,
      timestamp: old,
      rawBody: BODY,
      signature,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain('five-minute');
  });

  it('rejects a missing signature', () => {
    const result = verifyWebhook({
      secret: SECRET,
      timestamp: TIMESTAMP,
      rawBody: BODY,
      signature: '',
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });
});

describe('purchase order transitions', () => {
  it('allows the forward path', () => {
    expect(canTransition('pending_approval', 'approved')).toBe(true);
    expect(canTransition('approved', 'sent')).toBe(true);
    expect(canTransition('sent', 'confirmed')).toBe(true);
    expect(canTransition('confirmed', 'delivered')).toBe(true);
  });

  it('allows a short-fill to re-enter the plan', () => {
    expect(canTransition('sent', 'partially_confirmed')).toBe(true);
    expect(canTransition('partially_confirmed', 'pending_approval')).toBe(true);
  });

  it('rejects a send that skips approval', () => {
    expect(canTransition('pending_approval', 'sent')).toBe(false);
    expect(() => assertTransition('pending_approval', 'sent')).toThrow(
      'illegal purchase order transition',
    );
  });

  it('treats delivered and rejected as terminal', () => {
    expect(canTransition('delivered', 'sent')).toBe(false);
    expect(canTransition('rejected', 'approved')).toBe(false);
  });
});

describe('evaluateConfirmation', () => {
  it('confirms a full delivery', () => {
    expect(nextStatusAfterConfirmation(100, 100)).toBe('confirmed');
  });

  it('flags a short fill', () => {
    const outcome = evaluateConfirmation({
      poId: 'PO-1',
      supplierId: 'SUP-01',
      orderedQty: 100,
      confirmedQty: 60,
    });
    expect(outcome.targetStatus).toBe('partially_confirmed');
    expect(outcome.shortfallQty).toBe(40);
  });
});

describe('classifyRejection', () => {
  it('classifies the common reasons', () => {
    expect(classifyRejection('too expensive, Supplier B is cheaper')).toBe('price');
    expect(classifyRejection('this would break the budget')).toBe('budget');
    expect(classifyRejection('quality has been poor')).toBe('quality');
    expect(classifyRejection('lead time is too slow')).toBe('lead_time');
    expect(classifyRejection('quantity is too much for this shelf')).toBe('quantity');
    expect(classifyRejection('not this week')).toBe('other');
  });
});
