import { describe, expect, it } from 'vitest';
import { diceSimilarity, findDuplicateProduct, nextServiceCode, validateProductFields } from '../src/products.js';

describe('catalogue product helpers', () => {
  it('generates sequential service codes', () => {
    expect(nextServiceCode([])).toBe('SRV-0001');
    expect(nextServiceCode(['CRM-LIC-ANN', 'SRV-0004', 'SRV-0002'])).toBe('SRV-0005');
  });

  it('detects exact code, exact name, and fuzzy description duplicates', () => {
    const existing = [
      {
        id: 'prod-10',
        name: 'Website redesign – 5 pages',
        key: 'SRV-0001',
        ratePaise: 1500000,
        hsnSac: '998314',
        description: 'Website redesign – 5 pages (incl. mobile responsive layout)',
      },
    ];

    expect(findDuplicateProduct({ name: '  website redesign – 5 pages ' }, existing)?.reason).toBe('exact_name');
    expect(findDuplicateProduct({ name: 'Other', key: 'srv-0001' }, existing)?.reason).toBe('exact_code');
    const fuzzy = findDuplicateProduct(
      { name: 'Web redesign', description: 'Website redesign - 5 pages (incl. mobile responsive layouts)' },
      existing,
    );
    expect(fuzzy?.reason).toBe('similar_description');
    expect(fuzzy!.score).toBeGreaterThanOrEqual(0.85);
    expect(findDuplicateProduct({ name: 'Cloud Hosting', description: 'Managed AWS hosting annual' }, existing)).toBeNull();
    expect(diceSimilarity('abc', 'abc')).toBe(1);
  });

  it('validates taxable vs exempt product fields', () => {
    expect(validateProductFields({ name: 'Web Design', ratePaise: 1500000, taxCategory: 'taxable', hsnSac: '998314' })).toEqual({});
    expect(validateProductFields({ name: 'Web Design', ratePaise: 1500000, taxCategory: 'taxable', hsnSac: '' })).toHaveProperty('hsnSac');
    expect(validateProductFields({ name: 'On-site training', ratePaise: 200000, taxCategory: 'exempt', hsnSac: '' })).toEqual({});
    expect(validateProductFields({ name: '', ratePaise: 0, taxCategory: 'exempt' })).toMatchObject({
      name: expect.any(String),
      ratePaise: expect.any(String),
    });
  });
});

