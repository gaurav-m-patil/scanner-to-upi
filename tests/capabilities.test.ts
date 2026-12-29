import { describe, expect, it } from 'vitest';
import { detectCapabilities } from '../src/lib/capabilities';

describe('capabilities', () => {
  it('detects Android Chrome accurately', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
    const caps = detectCapabilities(ua, {
      isSecureContext: true,
      BarcodeDetector: class {},
      matchMedia: () => ({ matches: false } as MediaQueryList),
    });
    expect(caps.platform).toBe('android');
    expect(caps.isInAppWebView).toBe(false);
    expect(caps.hasBarcodeDetector).toBe(true);
    expect(caps.isSecureContext).toBe(true);
  });

  it('detects iOS Safari and disables BarcodeDetector expectation when absent', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const caps = detectCapabilities(ua, { isSecureContext: true });
    expect(caps.platform).toBe('ios');
    expect(caps.isInAppWebView).toBe(false);
    expect(caps.hasBarcodeDetector).toBe(false);
  });

  it('flags embedded WebViews (WhatsApp, Instagram, Facebook, Telegram)', () => {
    const samples: Array<[string, string]> = [
      ['Mozilla/5.0 (Linux; Android 13) WhatsApp/2.24.1', 'WhatsApp'],
      ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Instagram 310.0', 'Instagram'],
      ['Mozilla/5.0 (Linux; Android 13) FBAN/FBIOS;FBAV/440.0', 'Facebook'],
      ['Mozilla/5.0 (Linux; Android 13) Telegram-Android/10.5', 'Telegram'],
      [
        'Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 Version/4.0 Chrome/120.0 Mobile Safari/537.36',
        'In-App Browser',
      ],
    ];
    for (const [ua, label] of samples) {
      const caps = detectCapabilities(ua, { isSecureContext: true });
      expect(caps.isInAppWebView, ua).toBe(true);
      expect(caps.webViewName, ua).toBe(label);
    }
  });
});
