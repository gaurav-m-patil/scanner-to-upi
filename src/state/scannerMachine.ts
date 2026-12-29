import type { MultiQrCandidate, ParsedUpiPay, ScannerEvent, ScannerState } from '../types/flipscan';

export const initialScannerState: ScannerState = {
  status: 'BOOTING',
  parsed: null,
  snapshot: null,
  bbox: null,
  matchedPass: null,
  candidates: [],
  errorCode: null,
  errorMessage: null,
  transientNotice: null,
  cooldownHitAt: null,
  returnRecovery: false,
  mandateAcknowledged: false,
  activeDeviceId: null,
  torchAvailable: false,
  torchOn: false,
  fillLightOn: false,
  playBlocked: false,
  lockFlashTone: null,
  lastHandoffMethod: null,
  lastAppId: null,
};

function clearLockedPayload(state: ScannerState): Partial<ScannerState> {
  return {
    parsed: null,
    snapshot: null,
    bbox: null,
    matchedPass: null,
    candidates: [],
    errorCode: null,
    errorMessage: null,
    transientNotice: null,
    cooldownHitAt: null,
    returnRecovery: false,
    mandateAcknowledged: false,
    playBlocked: false,
    lockFlashTone: null,
    lastHandoffMethod: null,
    lastAppId: null,
    torchOn: state.torchOn,
    fillLightOn: state.fillLightOn,
  };
}

function isUpiPay(p: { status: string }): p is ParsedUpiPay {
  return p.status === 'safe' || p.status === 'warn';
}

export function scannerReducer(state: ScannerState, event: ScannerEvent): ScannerState {
  switch (event.type) {
    case 'INIT_WEBVIEW':
      return { ...state, status: 'WEBVIEW_BLOCKED' };

    case 'INIT_PRIMER':
      return { ...state, status: 'PERMISSION_PRIMER' };

    case 'INIT_REQUEST_CAM':
    case 'REQUEST_CAM':
      return {
        ...state,
        ...clearLockedPayload(state),
        status: 'REQUESTING_CAM',
      };

    case 'CAM_LIVE':
      return {
        ...state,
        status: 'SCANNING',
        activeDeviceId: event.deviceId,
        torchAvailable: event.torchAvailable,
        playBlocked: Boolean(event.playBlocked),
        torchOn: false,
        errorCode: null,
        errorMessage: null,
        transientNotice: null,
      };

    case 'CAM_PLAY_RESUMED':
      return { ...state, playBlocked: false };

    case 'CAM_ERROR':
      return {
        ...state,
        status: 'FALLBACK_NO_CAM',
        errorCode: event.code,
        errorMessage: event.message,
        torchAvailable: false,
        torchOn: false,
        playBlocked: false,
      };

    case 'START_IMAGE_DECODE':
      return {
        ...state,
        ...clearLockedPayload(state),
        status: 'DECODING_IMAGE',
      };

    case 'IMAGE_DECODE_EMPTY':
      return {
        ...state,
        status: 'FALLBACK_NO_CAM',
        errorCode: null,
        errorMessage: event.message,
      };

    case 'TRANSIENT_NOTICE':
      return { ...state, transientNotice: event.message };

    case 'QR_BATCH_DECODED': {
      if (event.items.length === 0) {
        return {
          ...state,
          status: 'FALLBACK_NO_CAM',
          errorMessage: 'No QR code found in that image. Try cropping closer or improving light.',
        };
      }

      const uniqueItems = Array.from(
        new Map(event.items.map((item) => [item.rawValue, item])).values(),
      );

      const upiPayItems = uniqueItems.filter((item) => isUpiPay(item.parsed));
      const distinctVpas = new Set(
        upiPayItems.map((item) => (item.parsed as ParsedUpiPay).vpa.toLowerCase()),
      );

      if (distinctVpas.size > 1) {
        const seenVpa = new Set<string>();
        const candidates: MultiQrCandidate[] = [];
        for (const item of upiPayItems) {
          const parsed = item.parsed as ParsedUpiPay;
          const key = parsed.vpa.toLowerCase();
          if (seenVpa.has(key)) continue;
          seenVpa.add(key);
          candidates.push({
            id: `${candidates.length}-${key}`,
            rawValue: item.rawValue,
            bbox: item.bbox,
            pass: item.pass ?? null,
            parsed,
          });
        }
        return {
          ...state,
          status: 'MULTI_QR_PICK',
          candidates,
          snapshot: event.snapshot,
          parsed: null,
          bbox: null,
          matchedPass: null,
          transientNotice: null,
          cooldownHitAt: null,
          returnRecovery: false,
          mandateAcknowledged: false,
          lockFlashTone: 'warn',
          torchOn: false,
        };
      }

      const chosen =
        upiPayItems[0] ??
        uniqueItems.find((item) => item.parsed.status === 'warn_mandate') ??
        uniqueItems[0]!;

      if (chosen.parsed.status === 'blocked') {
        return {
          ...state,
          status: 'REJECTED_BLOCKED',
          parsed: chosen.parsed,
          snapshot: event.snapshot,
          bbox: chosen.bbox,
          matchedPass: chosen.pass ?? null,
          candidates: [],
          transientNotice: null,
          cooldownHitAt: null,
          returnRecovery: false,
          mandateAcknowledged: false,
          lockFlashTone: 'blocked',
          torchOn: false,
        };
      }

      if (chosen.parsed.status === 'warn_mandate') {
        return {
          ...state,
          status: 'WARNING_GATE',
          parsed: chosen.parsed,
          snapshot: event.snapshot,
          bbox: chosen.bbox,
          matchedPass: chosen.pass ?? null,
          candidates: [],
          transientNotice: null,
          cooldownHitAt: null,
          returnRecovery: false,
          mandateAcknowledged: false,
          lockFlashTone: 'warn',
          torchOn: false,
        };
      }

      return {
        ...state,
        status: 'LOCKED_READY',
        parsed: chosen.parsed,
        snapshot: event.snapshot,
        bbox: chosen.bbox,
        matchedPass: chosen.pass ?? null,
        candidates: [],
        transientNotice: null,
        cooldownHitAt: event.cooldownHitAt,
        returnRecovery: false,
        mandateAcknowledged: false,
        lockFlashTone: chosen.parsed.status === 'safe' && event.cooldownHitAt === null ? 'safe' : 'warn',
        torchOn: false,
      };
    }

    case 'PICK_CANDIDATE': {
      const picked = state.candidates.find((c) => c.id === event.candidateId);
      if (!picked) return state;
      return {
        ...state,
        status: 'LOCKED_READY',
        parsed: picked.parsed,
        bbox: picked.bbox,
        matchedPass: picked.pass,
        candidates: [],
        cooldownHitAt: event.cooldownHitAt,
        returnRecovery: false,
        mandateAcknowledged: false,
      };
    }

    case 'ACK_MANDATE':
      if (state.status !== 'WARNING_GATE' || state.parsed?.status !== 'warn_mandate') {
        return state;
      }
      return {
        ...state,
        mandateAcknowledged: true,
      };

    case 'DISMISS_COOLDOWN':
      return { ...state, cooldownHitAt: null };

    case 'DISMISS_TO_SCAN':
      return {
        ...state,
        ...clearLockedPayload(state),
        status: 'REQUESTING_CAM',
      };

    case 'APP_LAUNCHED':
      return {
        ...state,
        lastHandoffMethod: event.method,
        lastAppId: event.appId,
      };

    case 'TAB_HIDDEN':
      if (state.status === 'SCANNING' || state.status === 'REQUESTING_CAM') {
        return { ...state, status: 'PAUSED_HIDDEN', torchOn: false };
      }
      return state;

    case 'TAB_VISIBLE':
      if (state.status === 'PAUSED_HIDDEN') {
        return { ...state, status: 'REQUESTING_CAM' };
      }
      if (state.status === 'LOCKED_READY' && state.lastHandoffMethod === 'intent') {
        return { ...state, returnRecovery: true };
      }
      return state;

    case 'TOGGLE_TORCH':
      return { ...state, torchOn: state.torchAvailable ? event.on : false };

    case 'TOGGLE_FILL_LIGHT':
      return { ...state, fillLightOn: event.on };

    default:
      return state;
  }
}
