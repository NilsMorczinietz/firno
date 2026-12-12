import { describe, expect, it, vi } from 'vitest';
import { fireIntent, predict, registerIntent } from './intent';

/** Ring buffer state as predict() expects it, from [x, y, t] samples (oldest first). */
function state(samples: [number, number, number][]) {
  const N = 6, xs = new Float64Array(N), ys = new Float64Array(N), ts = new Float64Array(N);
  let head = 0;
  for (const [x, y, t] of samples.slice(-N)) { xs[head] = x; ys[head] = y; ts[head] = t; head = (head + 1) % N; }
  return { xs, ys, ts, head, count: Math.min(N, samples.length) };
}

describe('predict', () => {
  it('extrapolates a straight, steady movement', () => {
    // 1 px/ms to the right
    const s = state([[0, 100, 0], [16, 100, 16], [32, 100, 32], [48, 100, 48]]);
    const p = predict(120, 48, s)!;
    expect(p[0]).toBeCloseTo(168, 0);
    expect(p[1]).toBeCloseTo(100, 5);
  });

  it('ignores slow drifting', () => {
    const s = state([[0, 0, 0], [1, 0, 16], [2, 0, 32], [3, 0, 48]]);
    expect(predict(120, 48, s)).toBeNull();
  });

  it('needs a few samples and recent movement', () => {
    expect(predict(120, 16, state([[0, 0, 0], [16, 0, 16]]))).toBeNull();
    // the last sample is old: the pointer stopped
    expect(predict(120, 400, state([[0, 0, 0], [16, 0, 16], [32, 0, 32]]))).toBeNull();
  });

  it('caps far predictions', () => {
    const s = state([[0, 0, 0], [80, 0, 16], [160, 0, 32], [240, 0, 48]]); // 5 px/ms
    const p = predict(280, 48, s)!;
    expect(p[0]).toBeCloseTo(240 + 420, 0);
  });
});

describe('fireIntent', () => {
  it('calls the handler of the kind once per key', () => {
    const fn = vi.fn();
    registerIntent('t', fn);
    fireIntent('t:a'); fireIntent('t:a'); fireIntent('t:b');
    expect(fn.mock.calls).toEqual([['a'], ['b']]);
    fireIntent('unknown:x'); // no handler: nothing happens
  });
});
