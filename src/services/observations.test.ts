import { describe, expect, it } from 'vitest';
import { isOpenProfile } from './observations';

describe('isOpenProfile', () => {
  it('accepts profiles credited to a licensing warning service', () => {
    for (const s of ['LWD Tirol', 'Lawinenwarndienst Tirol', 'LWD Kärnten', 'LWD Kaernten', 'LWD Südtirol', 'Lawinenwarndienst Suedtirol', 'LWD Trentino', 'Meteotrentino', 'lwd tirol', 'A. Muster / LWD Tirol']) {
      expect(isOpenProfile(s), s).toBe(true);
    }
  });
  it('rejects observers, commissions and services that do not license their profiles', () => {
    for (const s of ['', 'Hugo Reindl', 'Nairz, Walcher', 'LWK Obertauern', 'LWD Vorarlberg', 'A. Pecl / LWD Vlbg', 'LWD Stmk', 'Forststation Sand in Taufers', 'Tirol']) {
      expect(isOpenProfile(s), s).toBe(false);
    }
  });
});
