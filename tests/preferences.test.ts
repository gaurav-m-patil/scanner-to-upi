import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PREFS,
  PREFS_STORAGE_KEY,
  loadPreferences,
  resetPreferences,
  savePreferences,
} from '../src/lib/preferences';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('preferences', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  it('defaults to front/selfie camera, mirror on, audio+haptic on, tts off, 120s cooldown', () => {
    const prefs = loadPreferences();
    expect(prefs.preferredFacing).toBe('user');
    expect(prefs.mirrorPreview).toBe(true);
    expect(prefs.audioCue).toBe(true);
    expect(prefs.hapticCue).toBe(true);
    expect(prefs.hapticStrength).toBe('strong');
    expect(prefs.ttsReadout).toBe(false);
    expect(prefs.cooldownSeconds).toBe(120);
    expect(prefs.blockedDeviceIds).toEqual([]);
  });

  it('persists only allowlisted non-PII fields and rejects injected unknown keys', () => {
    savePreferences({
      ...DEFAULT_PREFS,
      preferredDeviceId: 'cam-front-1',
      blockedDeviceIds: ['cam-rear-broken'],
      cooldownSeconds: 60,
    });
    const raw = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}');
    expect(raw.preferredDeviceId).toBe('cam-front-1');
    expect(raw.blockedDeviceIds).toEqual(['cam-rear-broken']);
    expect(raw).not.toHaveProperty('history');
    expect(raw).not.toHaveProperty('vpa');

    localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        preferredFacing: 'weird',
        cooldownSeconds: 99999,
        enabledAppIds: ['gpay', 'evil_app'],
        secretLeak: 'shop@okaxis',
      }),
    );
    const loaded = loadPreferences();
    expect(loaded.preferredFacing).toBe('user');
    expect(loaded.cooldownSeconds).toBe(120);
    expect(loaded.enabledAppIds).toEqual(['gpay']);
    expect(Object.keys(loaded)).not.toContain('secretLeak');
  });

  it('recovers gracefully from corrupt JSON and resets cleanly', () => {
    localStorage.setItem(PREFS_STORAGE_KEY, '{not-json');
    expect(loadPreferences()).toEqual(DEFAULT_PREFS);
    savePreferences({ ...DEFAULT_PREFS, ttsReadout: true });
    resetPreferences();
    expect(loadPreferences().ttsReadout).toBe(false);
  });
});
