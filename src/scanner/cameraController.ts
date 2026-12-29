import { classifyCameraError, formatCameraErrorMessage, resolveCameraPlan } from '../lib/cameraPolicy';
import type { CameraErrorCode, DetectedQr, FlipScanPrefs, ScanPass } from '../types/flipscan';
import type { HybridDecoder } from './hybridDecoder';

export interface CameraControllerCallbacks {
  onLive(info: { deviceId: string | null; torchAvailable: boolean; devices: MediaDeviceInfo[] }): void;
  onError(code: CameraErrorCode, message: string): void;
  onQrBatch(qrs: DetectedQr[], snapshot: Blob | null): void;
}

export interface CameraController {
  start(videoEl: HTMLVideoElement, prefs: FlipScanPrefs): Promise<void>;
  stop(): void;
  setTorch(on: boolean): Promise<boolean>;
  listDevices(): Promise<MediaDeviceInfo[]>;
}

const PASS_SEQUENCE: readonly ScanPass[] = ['center', 'full', 'center', 'inverted', 'mirror'];
const FAST_INTERVAL_MS = 85; // ~12 fps during active initial search
const IDLE_INTERVAL_MS = 200; // ~5 fps after 15 s to curb heat/battery
const IDLE_THRESHOLD_MS = 15_000;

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
  let videoEl: HTMLVideoElement | null = null;
  let generation = 0;
  let decoding = false;
  let timerId: number | null = null;
  let rvfcId: number | null = null;
  let lastAttemptAt = 0;
  let scanStartedAt = 0;
  let passIndex = 0;
  let running = false;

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
          const snapshot = await captureFrameSnapshot(videoEl);
          if (myGen === generation && running) {
            releaseStream();
            callbacks.onQrBatch(qrs, snapshot);
            return;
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
      return all.filter((d) => d.kind === 'videoinput');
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

      // Warm decoder in parallel with camera startup
      void decoder.warmup();

      const existingDevices = await listDevices();
      if (myGen !== generation) return;

      const plan = resolveCameraPlan(existingDevices, prefs);
      let acquired: MediaStream;
      try {
        acquired = await navigator.mediaDevices.getUserMedia(plan.constraints);
      } catch (firstErr) {
        if (myGen !== generation) return;
        const firstCode = classifyCameraError(firstErr);
        // Auto-downgrade constraints once if high-res or exact deviceId failed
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
      const settings = videoTrack?.getSettings?.();
      const caps = videoTrack?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean } | undefined;
      const torchAvailable = Boolean(caps?.torch);

      videoEl.srcObject = acquired;
      videoEl.muted = true;
      videoEl.playsInline = true;
      try {
        await videoEl.play();
      } catch {
        // Autoplay restriction shouldn't crash; user tap will resume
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
      running = true;

      callbacks.onLive({
        deviceId: settings?.deviceId ?? plan.selectedDeviceId,
        torchAvailable,
        devices: freshDevices,
      });

      scheduleNextTick(myGen);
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
