import { classifyCameraError, formatCameraErrorMessage, resolveCameraPlan } from '../lib/cameraPolicy';
import { parseQrPayload } from '../lib/upiParser';
import type { CameraErrorCode, DetectedQr, FlipScanPrefs, ScanPass } from '../types/flipscan';
import type { HybridDecoder } from './hybridDecoder';

export interface CameraControllerCallbacks {
  onLive(info: {
    deviceId: string | null;
    torchAvailable: boolean;
    devices: MediaDeviceInfo[];
    playBlocked?: boolean;
  }): void;
  onError(code: CameraErrorCode, message: string): void;
  onQrBatch(qrs: DetectedQr[], snapshot: Blob | null): void;
  onTransientNotice?(message: string | null): void;
}

export interface CameraController {
  start(videoEl: HTMLVideoElement, prefs: FlipScanPrefs): Promise<void>;
  stop(): void;
  resumePlayback(): Promise<boolean>;
  setTorch(on: boolean): Promise<boolean>;
  listDevices(): Promise<MediaDeviceInfo[]>;
}

// Full-screen first: catches QRs anywhere on the screen (corners/edges/tiny standees), then glare/inverted/mirror/zoom passes
const PASS_SEQUENCE: readonly ScanPass[] = ['full', 'full_hi', 'inverted', 'mirror', 'center'];
const FAST_INTERVAL_MS = 75;
const IDLE_INTERVAL_MS = 160;
const IDLE_THRESHOLD_MS = 20_000;

async function captureFrameSnapshot(video: HTMLVideoElement): Promise<Blob | null> {
  if (typeof document === 'undefined' || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png'),
    );
  } catch {
    return null;
  }
}

export function createCameraController(
  decoder: HybridDecoder,
  callbacks: CameraControllerCallbacks,
): CameraController {
  let stream: MediaStream | null = null;
  let videoTrack: MediaStreamTrack | null = null;
  let trackEndedHandler: (() => void) | null = null;
  let videoEl: HTMLVideoElement | null = null;
  let generation = 0;
  let decoding = false;
  let timerId: number | null = null;
  let rvfcId: number | null = null;
  let lastAttemptAt = 0;
  let scanStartedAt = 0;
  let passIndex = 0;
  let running = false;
  let lastNoticeAt = 0;
  let wakeLock: WakeLockSentinel | null = null;

  async function acquireWakeLock() {
    try {
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => {
          wakeLock = null;
        });
      }
    } catch {
      wakeLock = null;
    }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      const sentinel = wakeLock;
      wakeLock = null;
      void sentinel.release().catch(() => {});
    }
  }

  function stopLoop() {
    running = false;
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    if (rvfcId !== null && videoEl && 'cancelVideoFrameCallback' in videoEl) {
      (videoEl as HTMLVideoElement & { cancelVideoFrameCallback(id: number): void }).cancelVideoFrameCallback(rvfcId);
      rvfcId = null;
    }
  }

  function releaseStream() {
    stopLoop();
    releaseWakeLock();
    if (videoTrack && trackEndedHandler) {
      videoTrack.removeEventListener('ended', trackEndedHandler);
      trackEndedHandler = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      stream = null;
    }
    videoTrack = null;
    if (videoEl) {
      videoEl.srcObject = null;
    }
  }

  function scheduleNextTick(myGen: number) {
    if (!running || myGen !== generation || !videoEl) return;
    const currentVideo = videoEl;
    if ('requestVideoFrameCallback' in currentVideo) {
      rvfcId = (
        currentVideo as HTMLVideoElement & {
          requestVideoFrameCallback(cb: () => void): number;
        }
      ).requestVideoFrameCallback(() => {
        rvfcId = null;
        void tick(myGen);
      });
    } else {
      timerId = window.setTimeout(() => {
        timerId = null;
        void tick(myGen);
      }, 60);
    }
  }

  async function tick(myGen: number) {
    if (!running || myGen !== generation || !videoEl) return;
    const now = performance.now();
    const minInterval = now - scanStartedAt > IDLE_THRESHOLD_MS ? IDLE_INTERVAL_MS : FAST_INTERVAL_MS;

    if (!decoding && now - lastAttemptAt >= minInterval && videoEl.readyState >= 2) {
      decoding = true;
      lastAttemptAt = now;
      const pass = PASS_SEQUENCE[passIndex % PASS_SEQUENCE.length]!;
      passIndex += 1;
      try {
        const qrs = await decoder.decodeVideoFrame(videoEl, pass);
        if (myGen === generation && running && qrs.length > 0) {
          // On live camera sweep, ignore harmless non-UPI clutter (e.g., Wi-Fi/promo QR) with a soft toast
          // while still immediately locking UPI QRs, mandates, and dangerous schemes/HPP/bad CRC.
          const parsedAll = qrs.map((q) => parseQrPayload(q.rawValue));
          const allHarmlessNonUpi = parsedAll.every(
            (p) => p.status === 'blocked' && p.kind === 'non_upi_url',
          );
          if (allHarmlessNonUpi) {
            if (now - lastNoticeAt > 1800) {
              lastNoticeAt = now;
              callbacks.onTransientNotice?.('Ignoring non-UPI QR — keep pointing at the payment QR');
            }
          } else {
            callbacks.onTransientNotice?.(null);
            const snapshot = await captureFrameSnapshot(videoEl);
            if (myGen === generation && running) {
              releaseStream();
              callbacks.onQrBatch(qrs, snapshot);
              return;
            }
          }
        }
      } catch {
        // Ignore single-frame hiccup and keep scanning
      } finally {
        decoding = false;
      }
    }

    scheduleNextTick(myGen);
  }

  async function listDevices(): Promise<MediaDeviceInfo[]> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      // Filter blank pre-permission deviceIds so UI never shows un-pinnable ghost rows
      return all.filter((d) => d.kind === 'videoinput' && Boolean(d.deviceId));
    } catch {
      return [];
    }
  }

  return {
    async start(targetVideo, prefs) {
      const myGen = ++generation;
      releaseStream();
      videoEl = targetVideo;

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        callbacks.onError('unsupported', formatCameraErrorMessage('unsupported'));
        return;
      }

      const existingDevices = await listDevices();
      if (myGen !== generation) return;

      const plan = resolveCameraPlan(existingDevices, prefs);
      let acquired: MediaStream;
      try {
        acquired = await navigator.mediaDevices.getUserMedia(plan.constraints);
      } catch (firstErr) {
        if (myGen !== generation) return;
        const firstCode = classifyCameraError(firstErr);
        if (firstCode === 'overconstrained' || firstCode === 'not_found') {
          try {
            acquired = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: { facingMode: { ideal: prefs.preferredFacing } },
            });
          } catch (retryErr) {
            if (myGen !== generation) return;
            const code = classifyCameraError(retryErr);
            callbacks.onError(code, formatCameraErrorMessage(code));
            return;
          }
        } else {
          callbacks.onError(firstCode, formatCameraErrorMessage(firstCode));
          return;
        }
      }

      if (myGen !== generation) {
        for (const t of acquired.getTracks()) t.stop();
        return;
      }

      stream = acquired;
      videoTrack = acquired.getVideoTracks()[0] ?? null;

      if (videoTrack) {
        trackEndedHandler = () => {
          if (myGen === generation && running) {
            releaseStream();
            callbacks.onError('in_use', 'Camera stream was interrupted by the system. Tap Retry to resume.');
          }
        };
        videoTrack.addEventListener('ended', trackEndedHandler);
      }

      const settings = videoTrack?.getSettings?.();
      const caps = videoTrack?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
      const torchAvailable = Boolean(caps?.torch);

      videoEl.srcObject = acquired;
      videoEl.muted = true;
      videoEl.playsInline = true;
      let playBlocked = false;
      try {
        await videoEl.play();
      } catch {
        playBlocked = true;
      }

      if (myGen !== generation) {
        releaseStream();
        return;
      }

      const freshDevices = await listDevices();
      if (myGen !== generation) {
        releaseStream();
        return;
      }

      scanStartedAt = performance.now();
      lastAttemptAt = 0;
      passIndex = 0;
      lastNoticeAt = 0;
      running = true;

      callbacks.onLive({
        deviceId: settings?.deviceId ?? plan.selectedDeviceId,
        torchAvailable,
        devices: freshDevices,
        playBlocked,
      });

      void decoder.warmup();
      void acquireWakeLock();

      scheduleNextTick(myGen);
    },

    async resumePlayback() {
      if (!videoEl) return false;
      try {
        await videoEl.play();
        return true;
      } catch {
        return false;
      }
    },

    stop() {
      generation += 1;
      releaseStream();
    },

    async setTorch(on) {
      if (!videoTrack || typeof videoTrack.applyConstraints !== 'function') return false;
      try {
        await videoTrack.applyConstraints({
          advanced: [{ torch: on } as MediaTrackConstraintSet],
        });
        return true;
      } catch {
        return false;
      }
    },

    listDevices,
  };
}
