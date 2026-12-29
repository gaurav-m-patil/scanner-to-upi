import type { ParsedUpiPay, PlatformKind, UpiAppId, UpiAppMeta } from '../types/flipscan';

export const UPI_APPS: readonly UpiAppMeta[] = [
  {
    id: 'chooser',
    label: 'All UPI Apps',
    shortLabel: 'Chooser',
    accentClass: 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400',
    androidPackage: null,
    iosSchemePrefix: null,
    platforms: ['android'],
    supportsOpenHome: false,
  },
  {
    id: 'gpay',
    label: 'Google Pay',
    shortLabel: 'GPay',
    accentClass: 'bg-sky-500/20 text-sky-200 border border-sky-400/40 hover:bg-sky-500/30',
    androidPackage: 'com.google.android.apps.nbu.paisa.user',
    iosSchemePrefix: 'tez://upi/pay?',
    platforms: ['android', 'ios'],
    supportsOpenHome: true,
    homeUrlAndroid: 'intent://#Intent;package=com.google.android.apps.nbu.paisa.user;end;',
    homeUrlIos: 'tez://',
  },
  {
    id: 'phonepe',
    label: 'PhonePe',
    shortLabel: 'PhonePe',
    accentClass: 'bg-violet-500/20 text-violet-200 border border-violet-400/40 hover:bg-violet-500/30',
    androidPackage: 'com.phonepe.app',
    iosSchemePrefix: 'phonepe://pay?',
    platforms: ['android', 'ios'],
    supportsOpenHome: true,
    homeUrlAndroid: 'intent://#Intent;package=com.phonepe.app;end;',
    homeUrlIos: 'phonepe://',
  },
  {
    id: 'paytm',
    label: 'Paytm',
    shortLabel: 'Paytm',
    accentClass: 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 hover:bg-cyan-500/30',
    androidPackage: 'net.one97.paytm',
    iosSchemePrefix: 'paytmmp://pay?',
    platforms: ['android', 'ios'],
    supportsOpenHome: true,
    homeUrlAndroid: 'intent://#Intent;package=net.one97.paytm;end;',
    homeUrlIos: 'paytmmp://',
  },
  {
    id: 'bhim',
    label: 'BHIM',
    shortLabel: 'BHIM',
    accentClass: 'bg-orange-500/20 text-orange-200 border border-orange-400/40 hover:bg-orange-500/30',
    androidPackage: 'in.org.npci.upiapp',
    iosSchemePrefix: 'bhim://upi/pay?',
    platforms: ['android', 'ios'],
    supportsOpenHome: true,
    homeUrlAndroid: 'intent://#Intent;package=in.org.npci.upiapp;end;',
    homeUrlIos: 'bhim://',
  },
  {
    id: 'cred',
    label: 'CRED',
    shortLabel: 'CRED',
    accentClass: 'bg-zinc-200/15 text-zinc-100 border border-zinc-400/40 hover:bg-zinc-200/25',
    androidPackage: 'com.dreamplug.androidapp',
    iosSchemePrefix: 'credpay://upi/pay?',
    platforms: ['android', 'ios'],
    supportsOpenHome: true,
    homeUrlAndroid: 'intent://#Intent;package=com.dreamplug.androidapp;end;',
    homeUrlIos: 'credpay://',
  },
  {
    id: 'amazonpay',
    label: 'Amazon Pay',
    shortLabel: 'Amazon',
    accentClass: 'bg-amber-500/20 text-amber-200 border border-amber-400/40 hover:bg-amber-500/30',
    androidPackage: 'in.amazon.mShop.android.shopping',
    iosSchemePrefix: null,
    platforms: ['android'],
    supportsOpenHome: true,
    homeUrlAndroid: 'intent://#Intent;package=in.amazon.mShop.android.shopping;end;',
  },
];

const APP_MAP = new Map<UpiAppId, UpiAppMeta>(UPI_APPS.map((a) => [a.id, a]));
const EDITABLE_AMOUNT_RE = /^\d+(?:\.\d{1,2})?$/;

export function getDefaultEnabledAppIds(): UpiAppId[] {
  return UPI_APPS.map((a) => a.id);
}

export function getVisibleAppsForPlatform(
  platform: PlatformKind,
  enabledAppIds: readonly UpiAppId[],
): UpiAppMeta[] {
  const enabled = new Set(enabledAppIds);
  // Desktop shows Android-compatible choices grayed/informational or generic link? Keep actionable apps visible for inspection/testing.
  const targetPlatform: PlatformKind = platform === 'desktop' ? 'android' : platform;
  return UPI_APPS.filter((a) => a.platforms.includes(targetPlatform) && enabled.has(a.id));
}

function extractPayQuery(rawUri: string): string | null {
  const match = /^upi:\/\/pay\?(.+)$/i.exec(rawUri.trim());
  if (!match || !match[1]) return null;
  // Strip any fragment so Android intent://#Intent;... cannot be injected via rawUri
  const hashIdx = match[1].indexOf('#');
  return hashIdx === -1 ? match[1] : match[1].slice(0, hashIdx);
}

export function buildAppHandoffUrl(
  rawUri: string,
  appId: UpiAppId,
  platform: PlatformKind,
): string | null {
  const query = extractPayQuery(rawUri);
  if (!query) return null;

  const app = APP_MAP.get(appId);
  if (!app) return null;

  if (appId === 'chooser') {
    return platform === 'ios' ? null : `upi://pay?${query}`;
  }

  if (platform === 'ios') {
    if (!app.iosSchemePrefix) return null;
    return `${app.iosSchemePrefix}${query}`;
  }

  if (!app.androidPackage) return null;
  return `intent://pay?${query}#Intent;scheme=upi;package=${app.androidPackage};end;`;
}

export function buildAppHomeUrl(appId: UpiAppId, platform: PlatformKind): string | null {
  const app = APP_MAP.get(appId);
  if (!app || !app.supportsOpenHome) return null;
  return platform === 'ios' ? (app.homeUrlIos ?? null) : (app.homeUrlAndroid ?? null);
}

export function buildEditedAmountUri(parsed: ParsedUpiPay, amountInput: string): string | null {
  if (!parsed.canEditAmount) return null;
  const trimmed = amountInput.trim();
  if (!EDITABLE_AMOUNT_RE.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0 || num > 100000) return null;

  const query = extractPayQuery(parsed.rawUri);
  if (!query) return null;
  const formatted = num.toFixed(2);
  return `upi://pay?${query}&am=${formatted}`;
}
