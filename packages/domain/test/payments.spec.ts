import { describe, expect, it } from 'vitest';
import { normaliseRef, validatePaymentFields } from '../src/payments.js';

describe('Payment validation & reference normalisation', () => {
  it('rejects amount <= 0 and TDS >= amount', () => {
    expect(validatePaymentFields({ customerId: 'c1', amount: 0, mode: 'neft', reference: 'UTR1', date: '2026-12-09', todayIso: '2026-12-09' }).amount).toBe(
      'Enter an amount greater than 0',
    );
    const tdsErr = validatePaymentFields({ customerId: 'c1', amount: 100, tdsAmount: 5000, tdsSection: '194J', mode: 'neft', reference: 'UTR1', date: '2026-12-09', todayIso: '2026-12-09' });
    expect(tdsErr.tds).toBe("TDS can't be equal to or more than the amount received");
  });

  it('requires TDS section when TDS > 0 and allows cash without UTR', () => {
    const secErr = validatePaymentFields({ customerId: 'c1', amount: 5000, tdsAmount: 500, tdsSection: '', mode: 'cash', date: '2026-12-09', todayIso: '2026-12-09' });
    expect(secErr.tdsSection).toBe('Enter the TDS section, e.g. 194J');
    expect(secErr.reference).toBeUndefined();
  });

  it('normalises UTR by trimming, uppercasing, and stripping spaces', () => {
    expect(normaliseRef('  hdfc 2026 1114  ')).toBe('HDFC20261114');
  });
});
