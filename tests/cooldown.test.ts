import { describe, expect, it } from 'vitest';
import { buildCooldownKey, createCooldownGuard } from '../src/lib/cooldown';

describe('cooldown', () => {
  it('returns null on first scan and prior timestamp within TTL window', () => {
    const guard = createCooldownGuard();
    const key = buildCooldownKey('Sharma.Chai@OKICICI', '40.00');
    expect(guard.check(key, 1000, 120_000)).toBeNull();
    guard.record(key, 1000);
    expect(guard.check(key, 45_000, 120_000)).toBe(1000);
    expect(guard.check(key, 121_001, 120_000)).toBeNull();
  });

  it('distinguishes different amounts and handles ttl=0 (disabled)', () => {
    const guard = createCooldownGuard();
    const k1 = buildCooldownKey('a@okaxis', '10');
    const k2 = buildCooldownKey('a@okaxis', '20');
    guard.record(k1, 1000);
    expect(guard.check(k2, 2000, 120_000)).toBeNull();
    expect(guard.check(k1, 2000, 0)).toBeNull();
    guard.clear();
    expect(guard.check(k1, 2000, 120_000)).toBeNull();
  });
});
