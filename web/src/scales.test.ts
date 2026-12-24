import { describe, expect, it } from 'vitest';
import { LEGACY_REPORT_SCALE, bandOf } from './scales';
import { carryCriteria, proposeMapping } from './components/RiskMethodEditor';

describe('scales', () => {
  it('bands a score by the last band it reaches', () => {
    const bands = LEGACY_REPORT_SCALE.bands;
    expect(bandOf(null, bands)).toBeNull();
    expect(bandOf(1, bands)?.color).toBe('green');
    expect(bandOf(7, bands)?.color).toBe('amber');
    expect(bandOf(8, bands)?.color).toBe('orange');
    expect(bandOf(25, bands)?.color).toBe('red');
  });

  it('proposes a mapping that keeps the ends of a scale', () => {
    expect(proposeMapping(5, 4)).toEqual([1, 2, 3, 3, 4]);
    expect(proposeMapping(5, 3)).toEqual([1, 2, 2, 3, 3]);
    expect(proposeMapping(3, 5)).toEqual([1, 3, 5]);
    expect(proposeMapping(4, 4)).toEqual([1, 2, 3, 4]);
  });

  it('keeps the criteria of the impact levels that stay when one is removed or added', () => {
    const txt = (s: string) => ({ en: s, de: s });
    const level = (value: number) => ({ value, label: txt(''), description: txt('') });
    const old = [txt('low'), txt('medium'), txt('high')];
    expect(carryCriteria(old, [level(1), level(3)], 3)).toEqual([txt('low'), txt('high')]);
    expect(carryCriteria(old, [level(1), level(2), level(3), level(4)], 3)).toEqual([...old, txt('')]);
  });
});
