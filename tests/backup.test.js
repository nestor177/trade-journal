import {describe, it, expect} from 'vitest';
import {makeBackup, parseBackup, compareBackup, restorePlan, reminderDue, backupName, BackupError, SCHEMA} from '../src/backup.js';

const tr = (id, o = {}) => ({id, date: '2026-12-01', time: '09:40', ticker: 'ZZ', dir: 'long', entry: 100, stop: 99.5, exit: 101, qty: 100, fees: 1, setups: {}, mistakes: [], tags: [], shots: [], notes: '', ...o});
const cur = (trades, days = {}) => ({trades, days, shotIds: new Set(), settings: {account: 25000}});

describe('backup file', () => {
  it('is versioned and timestamped', () => {
    const b = makeBackup({settings: {}, trades: [tr('a')], days: {}}, new Date('2026-12-17T08:42:00Z'));
    expect(b.format).toBe('tj-backup'); expect(b.schema).toBe(SCHEMA); expect(b.createdAt).toBe('2026-12-17T08:42:00.000Z'); expect(b.counts.trades).toBe(1);
    expect(backupName(new Date(2026, 11, 17, 8, 5))).toBe('journal-backup-2026-12-17_0805.json');
  });
  it('round-trips', () => { const p = parseBackup(JSON.stringify(makeBackup({settings: {a: 1}, trades: [tr('a')], days: {'2026-12-01': {plan: 'x'}}}))); expect(p.trades).toHaveLength(1); expect(p.days['2026-12-01'].plan).toBe('x'); expect(p.legacy).toBe(false); });
  it('accepts the original v1/v2 files', () => { const p = parseBackup(JSON.stringify({v: 2, settings: {}, trades: [tr('a')], days: {}, shots: {s1: 'data:image/png;base64,AAAA'}})); expect(p.legacy).toBe(true); expect(p.shots.s1).toBeTruthy(); });
});

describe('validation', () => {
  it('rejects non-JSON, foreign JSON and newer formats with clear messages', () => {
    expect(() => parseBackup('{oops')).toThrow(BackupError);
    expect(() => parseBackup('{"hello":1}')).toThrow(/не резервная копия/);
    expect(() => parseBackup(JSON.stringify({format: 'tj-backup', schema: 99, trades: []}))).toThrow(/более новой версией/);
  });
  it('skips broken records and says why, keeps the rest', () => {
    const p = parseBackup(JSON.stringify({v: 1, trades: [tr('a'), tr('b', {date: '17.12.2026'}), tr('c', {entry: 'abc'}), {nope: 1}, tr('a')]}));
    expect(p.trades.map(t => t.id)).toEqual(['a']);
    expect(p.skipped.map(s => s.why)).toEqual(['неверная дата', 'поле «entry» не число', 'нет корректного id', 'id повторяется внутри файла']);
  });
  it('drops screenshots that are not images and ids that could escape a path', () => {
    const p = parseBackup(JSON.stringify({v: 2, trades: [], shots: {ok: 'data:image/jpeg;base64,AA', bad: 'javascript:alert(1)', 'x/y': 'data:image/png;base64,AA'}}));
    expect(Object.keys(p.shots)).toEqual(['ok']);
  });
});

describe('compare and restore', () => {
  const b = parseBackup(JSON.stringify(makeBackup({settings: {account: 30000}, trades: [tr('a'), tr('b', {exit: 102}), tr('c', {time: '10:00'}), tr('x', {time: '11:11', ticker: 'dupe'})], days: {'2026-12-01': {plan: 'new'}, '2026-12-02': {plan: 'p'}}})));
  const now = cur([tr('a'), tr('b'), tr('y', {time: '11:11', ticker: 'DUPE'})], {'2026-12-01': {plan: 'old'}});
  const c = compareBackup(b, now);
  it('sorts records into same, conflicting, likely duplicate and new', () => {
    expect(c.same.map(x => x.incoming.id)).toEqual(['a']);
    expect(c.conflicts.map(x => x.incoming.id)).toEqual(['b']);
    expect(c.likelyDup.map(x => x.incoming.id)).toEqual(['x']);
    expect(c.fresh.map(t => t.id)).toEqual(['c']);
    expect(c.days).toEqual({fresh: ['2026-12-02'], conflicts: ['2026-12-01']});
    expect(c.settingsDiffer).toBe(true);
  });
  it('default restore only adds, never replaces', () => {
    const p = restorePlan(c, b); expect(p.trades.map(t => t.id)).toEqual(['c']); expect(p.days).toEqual(['2026-12-02']); expect(p.settings).toBe(null); expect(p.replaces).toBe(0);
  });
  it('replacing is opt-in and counted', () => {
    const p = restorePlan(c, b, {overwrite: true, dups: true, settings: true});
    expect(p.trades.map(t => t.id).sort()).toEqual(['b', 'c', 'x']); expect(p.replaces).toBe(3); expect(p.settings.account).toBe(30000);
  });
});

describe('reminder', () => {
  const day = 864e5, now = 100 * day;
  it('waits for real data, respects the interval, snooze and off', () => {
    expect(reminderDue({trades: 2, lastBackup: 0, every: 7}, now)).toBe(false);
    expect(reminderDue({trades: 20, lastBackup: 0, every: 7}, now)).toBe(true);
    expect(reminderDue({trades: 20, lastBackup: now - 3 * day, every: 7}, now)).toBe(false);
    expect(reminderDue({trades: 20, lastBackup: now - 8 * day, every: 7}, now)).toBe(true);
    expect(reminderDue({trades: 20, lastBackup: 0, every: 7, snoozeUntil: now + day}, now)).toBe(false);
    expect(reminderDue({trades: 20, lastBackup: 0, every: 0}, now)).toBe(false);
  });
});
