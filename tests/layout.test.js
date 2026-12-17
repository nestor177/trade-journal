import {describe, it, expect} from 'vitest';
import {load, save, sanitize, move, isDefault, PRESETS} from '../src/layout.js';
const mem = (v = {}) => ({getItem: k => v[k] ?? null, setItem: (k, x) => { v[k] = x; }});

describe('layout', () => {
  it('defaults to the current cinematic look', () => { const s = load(mem()); expect(s.mode).toBe('cinematic'); expect(s.layouts.cinematic).toEqual(sanitize('cinematic', PRESETS.cinematic)); });
  it('survives junk in storage', () => { const s = load(mem({'tj-layout-v1': '{"mode":"rave","layouts":{"focus":{"order":["x","jt","jt"],"size":{"jt":"huge"},"hidden":{"perf":"yes"}}}}'})); expect(s.mode).toBe('cinematic'); expect(s.layouts.focus.order).toEqual(['jt', 'disc', 'perf', 'an']); expect(s.layouts.focus.size.jt).toBeUndefined(); });
  it('moves within bounds only', () => { const l = PRESETS.cinematic; expect(move(l, 'disc', -1)).toBe(l); expect(move(l, 'disc', 1).order).toEqual(['perf', 'disc', 'jt', 'an']); });
  it('round-trips and knows its preset', () => { const st = mem(); const s = load(st); s.mode = 'focus'; s.layouts.focus = move(s.layouts.focus, 'jt', -1); save(s, st); const r = load(st); expect(r.mode).toBe('focus'); expect(isDefault('focus', r.layouts.focus)).toBe(false); expect(isDefault('professional', r.layouts.professional)).toBe(true); });
});
