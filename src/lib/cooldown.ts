// Session RAM-only duplicate-scan guard. Zero VPAs or timestamps ever touch disk.

export interface CooldownGuard {
  check(key: string, now?: number, ttlMs?: number): number | null;
  record(key: string, now?: number): void;
  clear(): void;
}

const MAX_RAM_ENTRIES = 32;

export function buildCooldownKey(vpa: string, amount: string | null): string {
  const normVpa = vpa.trim().toLowerCase();
  let normAmt = '';
  if (amount) {
    const t = amount.trim();
    const num = Number(t);
    normAmt = /^\d+(?:\.\d{1,2})?$/.test(t) && Number.isFinite(num) ? num.toFixed(2) : t;
  }
  return `${normVpa}|${normAmt}`;
}

export function createCooldownGuard(): CooldownGuard {
  const seen = new Map<string, number>();

  return {
    check(key, now = Date.now(), ttlMs = 120_000) {
      if (ttlMs <= 0) return null;
      const last = seen.get(key);
      if (last === undefined) return null;
      if (now - last <= ttlMs) return last;
      seen.delete(key);
      return null;
    },
    record(key, now = Date.now()) {
      if (seen.has(key)) seen.delete(key);
      seen.set(key, now);
      if (seen.size > MAX_RAM_ENTRIES) {
        const oldestKey = seen.keys().next().value;
        if (oldestKey !== undefined) seen.delete(oldestKey);
      }
    },
    clear() {
      seen.clear();
    },
  };
}
