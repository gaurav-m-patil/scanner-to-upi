import { describe, expect, it, vi } from 'vitest';
import {
  computeQuietZoneCrop,
  copyVpaToClipboard,
  isAllowedLaunchScheme,
  launchPaymentUri,
  shareOrDownloadQr,
} from '../src/lib/handoff';

describe('handoff', () => {
  it('validates launch schemes against strict allowlist', () => {
    expect(isAllowedLaunchScheme('upi://pay?pa=a@b')).toBe(true);
    expect(isAllowedLaunchScheme('intent://pay?pa=a@b#Intent;scheme=upi;package=com.phonepe.app;end;')).toBe(true);
    expect(isAllowedLaunchScheme('tez://upi/pay?pa=a@b')).toBe(true);
    expect(isAllowedLaunchScheme('phonepe://pay?pa=a@b')).toBe(true);
    expect(isAllowedLaunchScheme('paytmmp://pay?pa=a@b')).toBe(true);
    expect(isAllowedLaunchScheme('bhim://upi/pay?pa=a@b')).toBe(true);
    expect(isAllowedLaunchScheme('credpay://upi/pay?pa=a@b')).toBe(true);

    expect(isAllowedLaunchScheme('javascript:alert(1)')).toBe(false);
    expect(isAllowedLaunchScheme('data:text/html,hi')).toBe(false);
    expect(isAllowedLaunchScheme('https://evil.test')).toBe(false);
    expect(isAllowedLaunchScheme('upi://collect?pa=a@b')).toBe(false);
    // Reject arbitrary Android intent packages and sneaky extra directives
    expect(isAllowedLaunchScheme('intent://pay?pa=a@b#Intent;scheme=upi;package=com.evil.malware;end;')).toBe(false);
    expect(
      isAllowedLaunchScheme(
        'intent://pay?pa=a@b#Intent;scheme=upi;S.browser_fallback_url=https://evil.test;package=com.phonepe.app;end;',
      ),
    ).toBe(false);
    expect(
      isAllowedLaunchScheme('intent://pay?pa=a@b#Intent;package=com.evil.app;scheme=upi;package=com.phonepe.app;end;'),
    ).toBe(false);
    // Reject arbitrary paths on custom schemes
    expect(isAllowedLaunchScheme('phonepe://evil/redirect?url=https://phish.test')).toBe(false);
    expect(isAllowedLaunchScheme('phonepe://')).toBe(true);
    // Mandate blocked by default, permitted only with explicit allowMandate flag
    expect(isAllowedLaunchScheme('upi://mandate?pa=a@b')).toBe(false);
    expect(isAllowedLaunchScheme('upi://mandate?pa=a@b', { allowMandate: true })).toBe(true);
    expect(isAllowedLaunchScheme('upi://mandate?pa=a@b#frag', { allowMandate: true })).toBe(false);
  });

  it('refuses launching disallowed schemes', () => {
    expect(launchPaymentUri('javascript:alert(1)')).toBe(false);
    expect(launchPaymentUri('https://evil.test')).toBe(false);
  });

  it('computes quiet-zone crop clamped cleanly inside source dimensions and handles OOB bbox', () => {
    const crop = computeQuietZoneCrop(1000, 800, { x: 20, y: 10, width: 200, height: 200 });
    expect(crop.sx).toBe(0);
    expect(crop.sy).toBe(0);
    expect(crop.sw).toBeLessThanOrEqual(1000);
    expect(crop.sh).toBeLessThanOrEqual(800);
    expect(crop.sw).toBeGreaterThan(200);

    // Completely out-of-bounds bbox falls back safely to full frame
    const oob = computeQuietZoneCrop(1000, 800, { x: 1200, y: 900, width: 50, height: 50 });
    expect(oob).toEqual({ sx: 0, sy: 0, sw: 1000, sh: 800 });
  });

  it('copies text using navigator.clipboard when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const ok = await copyVpaToClipboard('sharma.chai@okicici');
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('sharma.chai@okicici');
  });

  it('reports cancelled when Web Share throws AbortError and does not download', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const abortErr = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    Object.defineProperty(navigator, 'canShare', {
      value: () => true,
      configurable: true,
    });
    Object.defineProperty(navigator, 'share', {
      value: vi.fn().mockRejectedValue(abortErr),
      configurable: true,
    });
    const result = await shareOrDownloadQr(blob, 'flipscan-qr.png');
    expect(result).toBe('cancelled');
  });
});
