import {describe, it, expect} from 'vitest';
import {calc, stats, simulate} from '../src/core.js';
const t = o => calc({date: '2026-12-01', time: '09:40', ticker: 'ZZ', dir: 'long', entry: 100, stop: 99.5, exit: 101, qty: 100, fees: 1, ...o});
describe('calc', () => {
  it('long trade P&L and R', () => { const c = t(); expect(c.pnl).toBe(99); expect(c.R).toBeCloseTo(1.98); });
  it('short trade', () => expect(t({dir: 'short', stop: 100.5, exit: 99}).pnl).toBe(99));
  it('manual P&L wins', () => expect(t({pnl: -50}).pnl).toBe(-50));
});
describe('stats/simulate', () => {
  const a = [t(), t({exit: 99.5, time: '09:45'}), t({exit: 99.5, time: '09:50'}), t({time: '09:55'})];
  it('stats', () => { const s = stats(a); expect(s.n).toBe(4); expect(s.net).toBeCloseTo(99 * 2 - 51 * 2); });
  it('two losses stop the day', () => expect(simulate(a, {two: true}, null, {maxTrades: 0, maxLoss: 0}).length).toBe(3));
});
