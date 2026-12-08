import { describe, expect, it } from 'vitest';
import { freezingAt, type Forecast, readableHeadline, tidyInstruction } from './weather';

const H = 3600_000;
const fc = { freezing: [{ t: 0, v: 1000 }, { t: H, v: 1400 }, { t: 2 * H, v: null }, { t: 3 * H, v: 2000 }] } as unknown as Forecast;

describe('freezing level interpolation', () => {
  it('interpolates linearly between model hours', () => {
    expect(freezingAt(fc, 0)).toBe(1000);
    expect(freezingAt(fc, H / 2)).toBe(1200);
    expect(freezingAt(fc, H)).toBe(1400);
  });
  it('uses the known neighbour when one hour is missing', () => {
    expect(freezingAt(fc, 1.5 * H)).toBe(1400);
    expect(freezingAt(fc, 2.5 * H)).toBe(2000);
  });
  it('returns null outside the forecast range', () => {
    expect(freezingAt(fc, -1)).toBeNull();
    expect(freezingAt(fc, 4 * H)).toBeNull();
  });
});

describe('DWD warning texts', () => {
  it('normalises capitalised headlines, keeping the wording', () => {
    expect(readableHeadline('Amtliche WARNUNG vor FROST')).toBe('Amtliche Warnung vor Frost');
    expect(readableHeadline('Amtliche WARNUNG vor STRENGEM FROST')).toBe('Amtliche Warnung vor strengem Frost');
    expect(readableHeadline('Amtliche UNWETTERWARNUNG vor ORKANBÖEN')).toBe('Amtliche Unwetterwarnung vor Orkanböen');
    expect(readableHeadline('Amtliche WARNUNG vor LEICHTEM SCHNEEFALL')).toBe('Amtliche Warnung vor leichtem Schneefall');
    expect(readableHeadline('Wetterwarnung')).toBe('Wetterwarnung');
  });
  it('removes the instruction boilerplate', () => {
    expect(tidyInstruction('Hinweis auf: mögliche Frostschäden. \nHandlungsempfehlungen: \nggf. Frostschutzmaßnahmen ergreifen'))
      .toBe('Mögliche Frostschäden. Ggf. Frostschutzmaßnahmen ergreifen');
    expect(tidyInstruction('')).toBe('');
  });
});
