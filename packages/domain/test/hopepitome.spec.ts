import { describe, expect, it } from 'vitest';
import {
  isTruthySignal,
  normalizeHopepitomeRow,
  normalizePriorityCode,
  priorityDisplayLabel,
} from '../src/hopepitome.js';

describe('Hopepitome domain normalization', () => {
  it('parses Kerala link boolean accurately', () => {
    expect(isTruthySignal('Verified Kerala office in Malappuram')).toBe(true);
    expect(isTruthySignal('No verified Kerala link')).toBe(false);
    expect(isTruthySignal('')).toBe(false);
    expect(isTruthySignal(null)).toBe(false);
  });

  it('treats spreadsheet error-value phones as null with INVALID_PHONE warning', () => {
    for (const err of ['#ERROR!', '#REF!', '#N/A', '#VALUE!', '#NAME?', '#DIV/0!', '#NUM!', '#NULL!', '#SPILL!', '#CALC!']) {
      const res = normalizeHopepitomeRow({
        externalLeadId: 'HP-009',
        company: 'Test Travel LLC',
        country: 'Qatar',
        phone: err,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.phone).toBeNull();
        expect(res.data.phoneRaw).toBeNull();
        expect(res.data.phoneValid).toBe(false);
        expect(res.data.warnings).toContain('INVALID_PHONE');
      }
    }
  });

  it('splits multi-phone and multi-email values, strips labels, and normalises to E.164', () => {
    const res = normalizeHopepitomeRow({
      externalLeadId: 'HP-002',
      company: 'Aataa Holidays',
      country: 'Qatar',
      phone: '+97477858517; WhatsApp: +974 4412 3456; Kerala: +91 98450 12345',
      email: 'sales@aataa.qa; Info@Aataa.qa, support@aataa.qa',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.phone).toBe('+97477858517');
      expect(res.data.additionalPhones).toEqual(['+97444123456', '+919845012345']);
      expect(res.data.email).toBe('sales@aataa.qa');
      expect(res.data.additionalEmails).toEqual(['info@aataa.qa', 'support@aataa.qa']);
    }
  });

  it('maps Priority A, B, and C labels accurately', () => {
    expect(normalizePriorityCode('A - High priority')).toBe('A');
    expect(priorityDisplayLabel('A - High priority')).toBe('High-priority prospect');
    expect(normalizePriorityCode('B - Verify & contact')).toBe('B');
    expect(priorityDisplayLabel('B - Verify & contact')).toBe('Verify and contact');
    expect(normalizePriorityCode('C - Lower priority / nurture')).toBe('C');
    expect(priorityDisplayLabel('C - Lower priority / nurture')).toBe('Lower priority / nurture');
  });
});
