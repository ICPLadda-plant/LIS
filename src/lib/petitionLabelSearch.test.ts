import { describe, expect, it } from 'vitest';
import { petitionDeliveryLabelNumbers, petitionMatchesDeliveryLabel } from './petitionLabelSearch';

const petition = { sampleLabelNumbers: { year: 2569, groups: [{ key: 'A|', qc: 'P03', lab: 'L03' }, { key: 'B|', qc: 'P04' }] } };

describe('petitionLabelSearch', () => {
  it('formats unique P/L delivery numbers', () => {
    expect(petitionDeliveryLabelNumbers(petition as never)).toEqual(['P03/69', 'L03/69', 'P04/69']);
  });

  it('matches partial text case-insensitively and trims whitespace', () => {
    expect(petitionMatchesDeliveryLabel(petition as never, ' l03/6 ')).toBe(true);
    expect(petitionMatchesDeliveryLabel(petition as never, 'P99')).toBe(false);
  });

  it('supports legacy top-level P/L delivery numbers without groups', () => {
    const legacy = { sampleLabelNumbers: { year: 2568, qc: 'P09', lab: 'L09' } };
    expect(petitionDeliveryLabelNumbers(legacy as never)).toEqual(['P09/68', 'L09/68']);
    expect(petitionMatchesDeliveryLabel(legacy as never, ' l09/6 ')).toBe(true);
  });
});
