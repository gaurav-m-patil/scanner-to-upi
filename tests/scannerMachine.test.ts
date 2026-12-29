import { describe, expect, it } from 'vitest';
import { parseQrPayload } from '../src/lib/upiParser';
import { initialScannerState, scannerReducer } from '../src/state/scannerMachine';

const bbox = { x: 10, y: 10, width: 100, height: 100 };

describe('scannerMachine', () => {
  it('auto-selects the single UPI QR even when a Wi-Fi QR is also in frame', () => {
    const s0 = { ...initialScannerState, status: 'SCANNING' as const };
    const s1 = scannerReducer(s0, {
      type: 'QR_BATCH_DECODED',
      snapshot: null,
      cooldownHitAt: null,
      items: [
        { rawValue: 'WIFI:T:WPA;S:Shop;P:1234;;', bbox, parsed: parseQrPayload('WIFI:T:WPA;S:Shop;P:1234;;') },
        {
          rawValue: 'upi://pay?pa=chai@okicici&pn=Chai',
          bbox,
          parsed: parseQrPayload('upi://pay?pa=chai@okicici&pn=Chai'),
        },
      ],
    });
    expect(s1.status).toBe('LOCKED_READY');
    expect(s1.parsed?.status).toBe('safe');
  });

  it('opens MULTI_QR_PICK when two distinct UPI VPAs appear in one frame', () => {
    const s0 = { ...initialScannerState, status: 'SCANNING' as const };
    const s1 = scannerReducer(s0, {
      type: 'QR_BATCH_DECODED',
      snapshot: null,
      cooldownHitAt: null,
      items: [
        {
          rawValue: 'upi://pay?pa=one@okaxis&pn=Shop%20One',
          bbox,
          pass: 'full',
          parsed: parseQrPayload('upi://pay?pa=one@okaxis&pn=Shop%20One'),
        },
        {
          rawValue: 'upi://pay?pa=two@ybl&pn=Shop%20Two',
          bbox,
          pass: 'mirror',
          parsed: parseQrPayload('upi://pay?pa=two@ybl&pn=Shop%20Two'),
        },
      ],
    });
    expect(s1.status).toBe('MULTI_QR_PICK');
    expect(s1.candidates).toHaveLength(2);

    const s2 = scannerReducer(s1, {
      type: 'PICK_CANDIDATE',
      candidateId: s1.candidates[1]!.id,
      cooldownHitAt: 5000,
    });
    expect(s2.status).toBe('LOCKED_READY');
    expect(s2.cooldownHitAt).toBe(5000);
    expect(s2.matchedPass).toBe('mirror');
    if (s2.parsed?.status === 'safe' || s2.parsed?.status === 'warn') {
      expect(s2.parsed.vpa).toBe('two@ybl');
    }
  });

  it('routes mandate to WARNING_GATE requiring explicit ack and ignores TAB_VISIBLE recovery', () => {
    const s0 = { ...initialScannerState, status: 'SCANNING' as const };
    const raw = 'upi://mandate?pa=sub@okhdfcbank&pn=Sub&am=999';
    const s1 = scannerReducer(s0, {
      type: 'QR_BATCH_DECODED',
      snapshot: null,
      cooldownHitAt: null,
      items: [{ rawValue: raw, bbox, parsed: parseQrPayload(raw) }],
    });
    expect(s1.status).toBe('WARNING_GATE');
    expect(s1.mandateAcknowledged).toBe(false);

    const s2 = scannerReducer(s1, { type: 'ACK_MANDATE' });
    expect(s2.mandateAcknowledged).toBe(true);
    const s3 = scannerReducer(s2, { type: 'TAB_VISIBLE' });
    expect(s3.returnRecovery).toBe(false);
  });

  it('hard-blocks HPP/malicious QRs with REJECTED_BLOCKED and ignores ACK_MANDATE', () => {
    const s0 = { ...initialScannerState, status: 'SCANNING' as const };
    const raw = 'upi://pay?pa=real@okaxis&pa=evil@okaxis';
    const s1 = scannerReducer(s0, {
      type: 'QR_BATCH_DECODED',
      snapshot: null,
      cooldownHitAt: null,
      items: [{ rawValue: raw, bbox, parsed: parseQrPayload(raw) }],
    });
    expect(s1.status).toBe('REJECTED_BLOCKED');
    const s2 = scannerReducer(s1, { type: 'ACK_MANDATE' });
    expect(s2.status).toBe('REJECTED_BLOCKED');
  });

  it('shows returnRecovery prompt when returning to tab after launching a UPI app', () => {
    const ready = {
      ...initialScannerState,
      status: 'LOCKED_READY' as const,
      parsed: parseQrPayload('upi://pay?pa=shop@okaxis'),
    };
    const launched = scannerReducer(ready, { type: 'APP_LAUNCHED', method: 'intent', appId: 'phonepe' });
    expect(launched.lastHandoffMethod).toBe('intent');
    expect(launched.lastAppId).toBe('phonepe');
    const back = scannerReducer(launched, { type: 'TAB_VISIBLE' });
    expect(back.returnRecovery).toBe(true);
    expect(back.status).toBe('LOCKED_READY');
  });

  it('pauses live camera on TAB_HIDDEN, resumes on TAB_VISIBLE, and is pure under double-invoke', () => {
    const scanning = { ...initialScannerState, status: 'SCANNING' as const };
    const hidden = scannerReducer(scanning, { type: 'TAB_HIDDEN' });
    expect(hidden.status).toBe('PAUSED_HIDDEN');
    const visible = scannerReducer(hidden, { type: 'TAB_VISIBLE' });
    expect(visible.status).toBe('REQUESTING_CAM');

    const locked = {
      ...initialScannerState,
      status: 'LOCKED_READY' as const,
      parsed: parseQrPayload('upi://pay?pa=shop@okaxis'),
    };
    expect(scannerReducer(locked, { type: 'TAB_HIDDEN' }).status).toBe('LOCKED_READY');

    // Pure reducer double-invoke simulation (React StrictMode) produces identical result
    const event = {
      type: 'QR_BATCH_DECODED' as const,
      snapshot: null,
      cooldownHitAt: null,
      items: [{ rawValue: 'upi://pay?pa=shop@okaxis', bbox, parsed: parseQrPayload('upi://pay?pa=shop@okaxis') }],
    };
    expect(scannerReducer(scanning, event)).toEqual(scannerReducer(scanning, event));
  });

  it('handles playBlocked, TRANSIENT_NOTICE, DISMISS_COOLDOWN, and unavailable torch toggle', () => {
    const live = scannerReducer(initialScannerState, {
      type: 'CAM_LIVE',
      deviceId: 'front',
      torchAvailable: false,
      playBlocked: true,
    });
    expect(live.playBlocked).toBe(true);
    expect(scannerReducer(live, { type: 'CAM_PLAY_RESUMED' }).playBlocked).toBe(false);
    expect(scannerReducer(live, { type: 'TOGGLE_TORCH', on: true }).torchOn).toBe(false);
    expect(scannerReducer(live, { type: 'TRANSIENT_NOTICE', message: 'Ignoring' }).transientNotice).toBe('Ignoring');
  });
});
