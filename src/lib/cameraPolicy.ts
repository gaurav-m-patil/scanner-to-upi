import type { CameraConstraintPlan, CameraErrorCode, FlipScanPrefs } from '../types/flipscan';

const FRONT_LABEL_RE = /front|user|selfie|facetime/i;
const REAR_LABEL_RE = /back|rear|environment/i;

export function resolveCameraPlan(
  devices: MediaDeviceInfo[],
  prefs: FlipScanPrefs,
): CameraConstraintPlan {
  const videoInputs = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
  const blocked = new Set(prefs.blockedDeviceIds);
  const baseQuality: MediaTrackConstraints = {
    width: { ideal: 1920, min: 640 },
    height: { ideal: 1080, min: 480 },
  };

  let usedFallbackFromBlocked = false;

  if (prefs.preferredDeviceId) {
    if (blocked.has(prefs.preferredDeviceId)) {
      usedFallbackFromBlocked = true;
    } else if (videoInputs.length === 0 || videoInputs.some((d) => d.deviceId === prefs.preferredDeviceId)) {
      return {
        constraints: {
          audio: false,
          video: {
            ...baseQuality,
            deviceId: { exact: prefs.preferredDeviceId },
          },
        },
        selectedDeviceId: prefs.preferredDeviceId,
        facingMode: prefs.preferredFacing,
        usedFallbackFromBlocked: false,
      };
    }
  }

  const available = videoInputs.filter((d) => !blocked.has(d.deviceId));
  if (available.length > 0) {
    const matcher = prefs.preferredFacing === 'user' ? FRONT_LABEL_RE : REAR_LABEL_RE;
    const match = available.find((d) => matcher.test(d.label));
    if (match) {
      return {
        constraints: {
          audio: false,
          video: {
            ...baseQuality,
            deviceId: { exact: match.deviceId },
          },
        },
        selectedDeviceId: match.deviceId,
        facingMode: prefs.preferredFacing,
        usedFallbackFromBlocked,
      };
    }
    // Only pick an unlabeled device as fallback when we know all other labeled options are blocked;
    // otherwise let facingMode guide the OS to the requested front/rear lens.
    if (usedFallbackFromBlocked && available.length === 1) {
      const only = available[0]!;
      return {
        constraints: {
          audio: false,
          video: {
            ...baseQuality,
            deviceId: { exact: only.deviceId },
          },
        },
        selectedDeviceId: only.deviceId,
        facingMode: prefs.preferredFacing,
        usedFallbackFromBlocked: true,
      };
    }
  }

  return {
    constraints: {
      audio: false,
      video: {
        ...baseQuality,
        facingMode: { ideal: prefs.preferredFacing },
      },
    },
    selectedDeviceId: null,
    facingMode: prefs.preferredFacing,
    usedFallbackFromBlocked,
  };
}

export function classifyCameraError(err: unknown): CameraErrorCode {
  if (!err || typeof err !== 'object') return 'unknown';
  const name = 'name' in err && typeof err.name === 'string' ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'permission_denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'not_found';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'in_use';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'overconstrained';
    case 'NotSupportedError':
    case 'TypeError':
      return 'unsupported';
    default:
      return 'unknown';
  }
}

export function formatCameraErrorMessage(code: CameraErrorCode): string {
  switch (code) {
    case 'permission_denied':
      return 'Camera permission was blocked. Allow camera access in your browser site settings, or import a QR screenshot below.';
    case 'not_found':
      return 'No working camera was detected. Switch lens in Settings or upload a QR photo below.';
    case 'in_use':
      return 'Your camera is currently used by another app (or failed to start). Close other apps and tap Retry.';
    case 'overconstrained':
      return 'The selected lens could not open at this resolution. Tap Retry or choose another lens in Settings.';
    case 'unsupported':
      return 'This browser does not support live camera access over this connection. Open in Chrome/Safari over HTTPS or upload a QR photo.';
    default:
      return 'Could not start the camera. Retry, switch lens, or upload a QR photo below.';
  }
}

export function getNextDeviceId(
  devices: MediaDeviceInfo[],
  currentId: string | null,
  blockedIds: readonly string[],
): string | null {
  const blocked = new Set(blockedIds);
  const usable = devices.filter((d) => d.kind === 'videoinput' && d.deviceId && !blocked.has(d.deviceId));
  if (usable.length <= 1) return usable[0]?.deviceId ?? null;
  const idx = currentId ? usable.findIndex((d) => d.deviceId === currentId) : -1;
  return usable[(idx + 1) % usable.length]?.deviceId ?? null;
}
