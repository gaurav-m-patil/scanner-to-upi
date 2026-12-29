import { describe, expect, it } from 'vitest';
import {
  UPI_APPS,
  buildAppHandoffUrl,
  buildEditedAmountUri,
  getDefaultEnabledAppIds,
  getVisibleAppsForPlatform,
} from '../src/lib/upiApps';
import { parseQrPayload } from '../src/lib/upiParser';

describe('upiApps', () => {
  const sample = 'upi://pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&mc=5411&cu=INR&sign=abc%2B123=';

  it('builds generic upi://pay chooser URL on Android preserving raw query string verbatim', () => {
    expect(buildAppHandoffUrl(sample, 'chooser', 'android')).toBe(sample);
  });

  it('builds allowlisted Android intent:// URL targeting exact package names', () => {
    expect(buildAppHandoffUrl(sample, 'phonepe', 'android')).toBe(
      'intent://pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&mc=5411&cu=INR&sign=abc%2B123=#Intent;scheme=upi;package=com.phonepe.app;end;',
    );
    expect(buildAppHandoffUrl(sample, 'gpay', 'android')).toBe(
      'intent://pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&mc=5411&cu=INR&sign=abc%2B123=#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end;',
    );
    expect(buildAppHandoffUrl(sample, 'paytm', 'android')).toContain('package=net.one97.paytm;end;');
    expect(buildAppHandoffUrl(sample, 'bhim', 'android')).toContain('package=in.org.npci.upiapp;end;');
    expect(buildAppHandoffUrl(sample, 'cred', 'android')).toContain('package=com.dreamplug.androidapp;end;');
    expect(buildAppHandoffUrl(sample, 'amazonpay', 'android')).toContain(
      'package=in.amazon.mShop.android.shopping;end;',
    );
  });

  it('builds iOS custom URL schemes preserving raw query string', () => {
    expect(buildAppHandoffUrl(sample, 'gpay', 'ios')).toBe(
      'tez://upi/pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&mc=5411&cu=INR&sign=abc%2B123=',
    );
    expect(buildAppHandoffUrl(sample, 'phonepe', 'ios')).toBe(
      'phonepe://pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&mc=5411&cu=INR&sign=abc%2B123=',
    );
    expect(buildAppHandoffUrl(sample, 'paytm', 'ios')).toBe(
      'paytmmp://pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&mc=5411&cu=INR&sign=abc%2B123=',
    );
    expect(buildAppHandoffUrl(sample, 'bhim', 'ios')).toBe(
      'bhim://upi/pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&mc=5411&cu=INR&sign=abc%2B123=',
    );
    expect(buildAppHandoffUrl(sample, 'cred', 'ios')).toBe(
      'credpay://upi/pay?pa=sharma.chai@okicici&pn=Sharma%20Chai&mc=5411&cu=INR&sign=abc%2B123=',
    );
    // Amazon Pay disabled on iOS until verified
    expect(buildAppHandoffUrl(sample, 'amazonpay', 'ios')).toBeNull();
  });

  it('returns null for non-upi://pay strings or mandate links', () => {
    expect(buildAppHandoffUrl('javascript:alert(1)', 'gpay', 'android')).toBeNull();
    expect(buildAppHandoffUrl('upi://mandate?pa=a@b', 'gpay', 'android')).toBeNull();
    expect(buildAppHandoffUrl('https://evil.test/?pa=a@b', 'chooser', 'android')).toBeNull();
  });

  it('filters visible apps by platform and user enabled list', () => {
    const enabled = getDefaultEnabledAppIds();
    const iosApps = getVisibleAppsForPlatform('ios', enabled);
    expect(iosApps.some((a) => a.id === 'amazonpay')).toBe(false);
    expect(iosApps.some((a) => a.id === 'gpay')).toBe(true);
    expect(UPI_APPS.length).toBeGreaterThanOrEqual(6);
  });

  it('allows appending am only to unsigned QRs with no existing amount', () => {
    const editable = parseQrPayload('upi://pay?pa=chai@okicici&pn=Chai&cu=INR');
    expect(editable.status).toBe('safe');
    if (editable.status !== 'safe') return;

    expect(buildEditedAmountUri(editable, '40')).toBe('upi://pay?pa=chai@okicici&pn=Chai&cu=INR&am=40.00');
    expect(buildEditedAmountUri(editable, '40.5')).toBe('upi://pay?pa=chai@okicici&pn=Chai&cu=INR&am=40.50');
    expect(buildEditedAmountUri(editable, '0')).toBeNull();
    expect(buildEditedAmountUri(editable, '-10')).toBeNull();
    expect(buildEditedAmountUri(editable, '10.123')).toBeNull();
    expect(buildEditedAmountUri(editable, '100001')).toBeNull();

    const signed = parseQrPayload('upi://pay?pa=m@ybl&sign=XYZ&cu=INR');
    if (signed.status === 'safe' || signed.status === 'warn') {
      expect(buildEditedAmountUri(signed, '50')).toBeNull();
    }
    const fixedAmt = parseQrPayload('upi://pay?pa=m@ybl&am=25.00&cu=INR');
    if (fixedAmt.status === 'safe' || fixedAmt.status === 'warn') {
      expect(buildEditedAmountUri(fixedAmt, '50')).toBeNull();
    }
  });

  it('supports upi://pay/? slash syntax and strips empty am= before appending', () => {
    const slash = 'upi://pay/?pa=chai@okicici&pn=Chai&am=&cu=INR&';
    const parsed = parseQrPayload(slash);
    expect(parsed.status).toBe('safe');
    if (parsed.status !== 'safe') return;

    expect(buildAppHandoffUrl(parsed.rawUri, 'phonepe', 'android')).toContain('intent://pay?pa=chai@okicici');
    const edited = buildEditedAmountUri(parsed, '40');
    expect(edited).toBe('upi://pay?pa=chai@okicici&pn=Chai&cu=INR&am=40.00');
    expect((edited?.match(/am=/g) ?? []).length).toBe(1);
  });
});
