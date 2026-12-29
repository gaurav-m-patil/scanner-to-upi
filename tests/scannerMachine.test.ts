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
      cooldownCheck: () => null,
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
      cooldownCheck: () => null,
      items: [
        {
          rawValue: 'upi://pay?pa=one@okaxis&pn=Shop%20One',
          bbox,
          parsed: parseQrPayload('upi://pay?pa=one@okaxis&pn=Shop%20One'),
        },
        {
          rawValue: 'upi://pay?pa=two@ybl&pn=Shop%20Two',
          bbox,
          parsed: parseQrPayload('upi://pay?pa=two@ybl&pn=Shop%20Two'),
        },
      ],
    });
    expect(s1.status).toBe('MULTI_QR_PICK');
    expect(s1.candidates).toHaveLength(2);

    const s2 = scannerReducer(s1, {
      type: 'PICK_CANDIDATE',
      candidateId: s1.candidates[1]!.id,
      cooldownCheck: () => 5000,
    });
    expect(s2.status).toBe('LOCKED_READY');
    expect(s2.cooldownHitAt).toBe(5000);
    if (s2.parsed?.status === 'safe' || s2.parsed?.status === 'warn') {
      expect(s2.parsed.vpa).toBe('two@ybl');
    }
  });

  it('routes mandate to WARNING_GATE requiring explicit ack before LOCKED_READY', () => {
    const s0 = { ...initialScannerState, status: 'SCANNING' as const };
    const raw = 'upi://mandate?pa=sub@okhdfcbank&pn=Sub&am=999';
    const s1 = scannerReducer(s0, {
      type: 'QR_BATCH_DECODED',
      snapshot: null,
      cooldownCheck: () => null,
      items: [{ rawValue: raw, bbox, parsed: parseQrPayload(raw) }],
    });
    expect(s1.status).toBe('WARNING_GATE');
    expect(s1.mandateAcknowledged).toBe(false);

    const s2 = scannerReducer(s1, { type: 'ACK_MANDATE' });
    expect(s2.mandateAcknowledged).toBe(true);
  });

  it('hard-blocks HPP/malicious QRs with REJECTED_BLOCKED and ignores ACK_MANDATE', () => {
    const s0 = { ...initialScannerState, status: 'SCANNING' as const };
    const raw = 'upi://pay?pa=real@okaxis&pa=evil@okaxis';
    const s1 = scannerReducer(s0, {
      type: 'QR_BATCH_DECODED',
      snapshot: null,
      cooldownCheck: () => null,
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

  it('pauses live camera on TAB_HIDDEN and resumes on TAB_VISIBLE without dropping a locked payee', () => {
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
  });
});
