import type { DeviceCapabilities, PlatformKind } from '../types/flipscan';

function detectPlatform(ua: string): PlatformKind {
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  return 'desktop';
}

function detectWebView(ua: string): { isInAppWebView: boolean; webViewName: string | null } {
  if (/whatsapp/i.test(ua)) return { isInAppWebView: true, webViewName: 'WhatsApp' };
  if (/instagram/i.test(ua)) return { isInAppWebView: true, webViewName: 'Instagram' };
  if (/fban|fbav|fb_iab/i.test(ua)) return { isInAppWebView: true, webViewName: 'Facebook' };
  if (/telegram/i.test(ua)) return { isInAppWebView: true, webViewName: 'Telegram' };
  if (/snapchat/i.test(ua)) return { isInAppWebView: true, webViewName: 'Snapchat' };
  if (/twitter|x-client/i.test(ua)) return { isInAppWebView: true, webViewName: 'X' };
  if (/linkedinapp/i.test(ua)) return { isInAppWebView: true, webViewName: 'LinkedIn' };
  // Android generic WebView marker ("; wv)")
  if (/;\s*wv\)/i.test(ua)) return { isInAppWebView: true, webViewName: 'In-App Browser' };
  return { isInAppWebView: false, webViewName: null };
}

export function detectCapabilities(
  userAgent?: string,
  win?: Partial<Window & { BarcodeDetector?: unknown }>,
): DeviceCapabilities {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const w = win ?? (typeof window !== 'undefined' ? (window as Window & { BarcodeDetector?: unknown }) : {});
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;

  const platform = detectPlatform(ua);
  const { isInAppWebView, webViewName } = detectWebView(ua);

  const isSecureContext =
    typeof w.isSecureContext === 'boolean' ? w.isSecureContext : false;

  const hasGetUserMedia = Boolean(nav?.mediaDevices && typeof nav.mediaDevices.getUserMedia === 'function');
  const hasBarcodeDetector = 'BarcodeDetector' in w && typeof w.BarcodeDetector === 'function';

  let canShareFiles = false;
  if (nav && typeof nav.canShare === 'function') {
    try {
      const dummy = new File([new Uint8Array([0])], 't.png', { type: 'image/png' });
      canShareFiles = nav.canShare({ files: [dummy] });
    } catch {
      canShareFiles = false;
    }
  }

  const hasVibrate = Boolean(nav && typeof nav.vibrate === 'function');
  const hasSpeech = typeof w.speechSynthesis !== 'undefined';

  let isStandalonePwa = false;
  if (typeof w.matchMedia === 'function') {
    try {
      isStandalonePwa = w.matchMedia('(display-mode: standalone)').matches;
    } catch {
      isStandalonePwa = false;
    }
  }
  if (!isStandalonePwa && nav && 'standalone' in nav) {
    isStandalonePwa = Boolean((nav as Navigator & { standalone?: boolean }).standalone);
  }

  return {
    platform,
    isInAppWebView,
    webViewName,
    isSecureContext,
    hasGetUserMedia,
    hasBarcodeDetector,
    canShareFiles,
    hasVibrate,
    hasSpeech,
    isStandalonePwa,
  };
}
