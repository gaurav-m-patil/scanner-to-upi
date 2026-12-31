import type { FlipScanPrefs, UpiAppId } from '../types/flipscan';
import { UPI_APPS, getDefaultEnabledAppIds } from './upiApps';

export const PREFS_STORAGE_KEY = 'flipscan.prefs.v1';

const VALID_APP_IDS = new Set<string>(UPI_APPS.map((a) => a.id));
const VALID_COOLDOWNS = new Set<number>([0, 60, 120, 300]);
const MAX_BLOCKED_DEVICES = 12;

export const DEFAULT_PREFS: FlipScanPrefs = {
  schemaVersion: 1,
  preferredFacing: 'user',
  preferredDeviceId: null,
  blockedDeviceIds: [],
  mirrorPreview: true,
  audioCue: true,
  hapticCue: true,
  hapticStrength: 'strong',
  ttsReadout: false,
  enabledAppIds: getDefaultEnabledAppIds(),
  cooldownSeconds: 120,
};

function sanitizeDeviceId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 160) return null;
  return trimmed;
}

function sanitizePrefs(raw: unknown): FlipScanPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_PREFS, blockedDeviceIds: [], enabledAppIds: getDefaultEnabledAppIds() };
  }
  const obj = raw as Record<string, unknown>;

  const preferredFacing =
    obj.preferredFacing === 'user' || obj.preferredFacing === 'environment'
      ? obj.preferredFacing
      : DEFAULT_PREFS.preferredFacing;

  const preferredDeviceId = sanitizeDeviceId(obj.preferredDeviceId);

  const blockedDeviceIds: string[] = [];
  if (Array.isArray(obj.blockedDeviceIds)) {
    const seen = new Set<string>();
    for (const item of obj.blockedDeviceIds) {
      const id = sanitizeDeviceId(item);
      if (id && !seen.has(id) && blockedDeviceIds.length < MAX_BLOCKED_DEVICES) {
        seen.add(id);
        blockedDeviceIds.push(id);
      }
    }
  }

  let enabledAppIds = getDefaultEnabledAppIds();
  if (Array.isArray(obj.enabledAppIds)) {
    const filtered: UpiAppId[] = [];
    const seen = new Set<string>();
    for (const item of obj.enabledAppIds) {
      if (typeof item === 'string' && VALID_APP_IDS.has(item) && !seen.has(item)) {
        seen.add(item);
        filtered.push(item as UpiAppId);
      }
    }
    if (filtered.length > 0) enabledAppIds = filtered;
  }

  const cooldownSeconds =
    typeof obj.cooldownSeconds === 'number' && VALID_COOLDOWNS.has(obj.cooldownSeconds)
      ? obj.cooldownSeconds
      : DEFAULT_PREFS.cooldownSeconds;

  const hapticStrength =
    obj.hapticStrength === 'strong' || obj.hapticStrength === 'max'
      ? obj.hapticStrength
      : DEFAULT_PREFS.hapticStrength;

  return {
    schemaVersion: 1,
    preferredFacing,
    preferredDeviceId,
    blockedDeviceIds,
    mirrorPreview: typeof obj.mirrorPreview === 'boolean' ? obj.mirrorPreview : DEFAULT_PREFS.mirrorPreview,
    audioCue: typeof obj.audioCue === 'boolean' ? obj.audioCue : DEFAULT_PREFS.audioCue,
    hapticCue: typeof obj.hapticCue === 'boolean' ? obj.hapticCue : DEFAULT_PREFS.hapticCue,
    hapticStrength,
    ttsReadout: typeof obj.ttsReadout === 'boolean' ? obj.ttsReadout : DEFAULT_PREFS.ttsReadout,
    enabledAppIds,
    cooldownSeconds,
  };
}

export function loadPreferences(): FlipScanPrefs {
  try {
    if (typeof localStorage === 'undefined') {
      return sanitizePrefs(null);
    }
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw || raw.length > 4096) return sanitizePrefs(null);
    return sanitizePrefs(JSON.parse(raw));
  } catch {
    return sanitizePrefs(null);
  }
}

export function savePreferences(prefs: FlipScanPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const clean = sanitizePrefs(prefs);
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

export function resetPreferences(): FlipScanPrefs {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PREFS_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  return sanitizePrefs(null);
}
