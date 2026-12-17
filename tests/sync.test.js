import {describe, it, expect} from 'vitest';
import {deriveKey, newSalt, seal, unseal, planSync, SYNC_ENABLED, adapters} from '../src/sync.js';

describe('sync is off', () => {
  it('has no adapter and is disabled', () => { expect(SYNC_ENABLED).toBe(false); expect(Object.keys(adapters)).toHaveLength(0); });
});

describe('end-to-end encryption', () => {
  it('round-trips and the server copy is unreadable', async () => {
    const salt = newSalt(), k = await deriveKey('correct horse', salt, 1000);
    const s = await seal(k, {ticker: 'NVDA', pnl: 120});
    expect(JSON.stringify(s)).not.toContain('NVDA');
    expect(await unseal(k, s)).toEqual({ticker: 'NVDA', pnl: 120});
  });
  it('a wrong passphrase cannot open it', async () => {
    const salt = newSalt(), s = await seal(await deriveKey('a', salt, 1000), {x: 1});
    await expect(unseal(await deriveKey('b', salt, 1000), s)).rejects.toThrow();
  });
});

describe('planSync', () => {
  const m = o => new Map(Object.entries(o));
  const L = '2026-12-10';
  it('moves new and newer records the right way', () => {
    const p = planSync(m({a: {updatedAt: '2026-12-11'}, b: {updatedAt: '2026-12-01'}, c: {updatedAt: '2026-12-01'}}), m({b: {updatedAt: '2026-12-12'}, c: {updatedAt: '2026-12-01'}, d: {updatedAt: '2026-12-05'}}), L);
    expect(p).toEqual({push: ['a'], pull: ['b', 'd'], conflicts: [], removals: []});
  });
  it('both sides edited: conflict, nothing overwritten', () => expect(planSync(m({a: {updatedAt: '2026-12-11'}}), m({a: {updatedAt: '2026-12-12'}}), L).conflicts).toEqual(['a']));
  it('a remote deletion is surfaced, not applied', () => expect(planSync(m({a: {updatedAt: '2026-12-01'}}), m({a: {updatedAt: '2026-12-12', deleted: true}}), L)).toEqual({push: [], pull: [], conflicts: [], removals: ['a']}));
});
