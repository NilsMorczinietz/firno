import { describe, it, expect } from 'vitest';
import { treelineFor } from './treeline';
import TABLE from './treeline.json';

describe('regional treeline', () => {
  it('covers every warning region with plausible values', () => {
    const v = Object.values(TABLE as Record<string, number>);
    expect(v.length).toBeGreaterThan(300);
    expect(Math.min(...v)).toBeGreaterThanOrEqual(1300);
    expect(Math.max(...v)).toBeLessThanOrEqual(2400);
  });
  it('is lower in the Prealps than in the inner Alps', () => {
    expect(treelineFor('DE-BY-42')).toBeLessThan(treelineFor('CH-7111'));
  });
  it('falls back to parent/sub-regions and the provider', () => {
    expect(treelineFor('DE-BY-42-99')).toBe(treelineFor('DE-BY-42'));
    expect(treelineFor('DE-BY')).toBeGreaterThan(1400);
    expect(treelineFor(undefined, 'CH')).toBe(2000);
    expect(treelineFor('XX-99')).toBe(1900);
  });
});
