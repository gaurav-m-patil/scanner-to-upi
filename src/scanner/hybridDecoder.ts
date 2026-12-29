import type { DetectedQr, QrBbox, ScanPass } from '../types/flipscan';

interface BarcodeResultLike {
  rawValue: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
}

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<BarcodeResultLike[]>;
}

export interface BarcodeDetectorCtorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

export interface WorkerClient {
  warmup(): Promise<void>;
  decode(
    imageData: ImageData,
    options: { tryInvert: boolean; tryHarder: boolean; binarizer?: 'LocalAverage' | 'GlobalHistogram' },
  ): Promise<DetectedQr[]>;
  dispose(): void;
}

export interface ExtractedFrame {
  imageData: ImageData;
  transform: CropTransform;
}

export interface HybridDecoder {
  warmup(): Promise<void>;
  decodeBitmap(bitmap: ImageBitmap, pass: ScanPass): Promise<DetectedQr[]>;
  decodeVideoFrame(video: HTMLVideoElement, pass: ScanPass): Promise<DetectedQr[]>;
  decodeImageFile(file: File | Blob): Promise<{ qrs: DetectedQr[]; snapshot: Blob }>;
  isUsingNativeDetector(): boolean;
  dispose(): void;
}

export interface CropTransform {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dw: number;
  dh: number;
  mirrored: boolean;
}

function defaultWorkerFactory(onFatal?: () => void): WorkerClient {
  const worker = new Worker(new URL('./decodeWorker.ts', import.meta.url), { type: 'module' });
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (res: DetectedQr[]) => void; reject: (err: Error) => void }
  >();

  worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; results?: DetectedQr[]; error?: string }>) => {
    const { id, ok, results, error } = event.data;
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok) {
      entry.resolve(results ?? []);
    } else {
      entry.reject(new Error(error ?? 'worker_decode_failed'));
    }
  };

  worker.onerror = (event) => {
    const err = new Error(event.message || 'worker_error');
    for (const [, entry] of pending) {
      entry.reject(err);
    }
    pending.clear();
    try {
      worker.terminate();
    } catch {
      // Ignore
    }
    onFatal?.();
  };

  return {
    warmup() {
      const id = nextId++;
      return new Promise<void>((resolve, reject) => {
        pending.set(id, { resolve: () => resolve(), reject });
        worker.postMessage({ id, type: 'warmup' });
      });
    },
    decode(imageData, options) {
      const id = nextId++;
      const buffer = imageData.data.buffer.slice(
        imageData.data.byteOffset,
        imageData.data.byteOffset + imageData.data.byteLength,
      );
      return new Promise<DetectedQr[]>((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          if (pending.delete(id)) {
            reject(new Error('worker_decode_timeout'));
          }
        }, 5000);
        pending.set(id, {
          resolve: (res) => {
            window.clearTimeout(timeoutId);
            resolve(res);
          },
          reject: (err) => {
            window.clearTimeout(timeoutId);
            reject(err);
          },
        });
        worker.postMessage(
          {
            id,
            type: 'decode',
            buffer,
            width: imageData.width,
            height: imageData.height,
            tryInvert: options.tryInvert,
            tryHarder: options.tryHarder,
            binarizer: options.binarizer,
          },
          [buffer],
        );
      });
    },
    dispose() {
      for (const [, entry] of pending) {
        entry.reject(new Error('worker_disposed'));
      }
      pending.clear();
      worker.terminate();
    },
  };
}

function getDefaultDetectorCtor(): BarcodeDetectorCtorLike | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as Window & { BarcodeDetector?: BarcodeDetectorCtorLike }).BarcodeDetector;
  return typeof candidate === 'function' ? candidate : null;
}

function computePassTransform(srcW: number, srcH: number, pass: ScanPass): CropTransform {
  if (pass === 'center') {
    const side = Math.round(Math.min(srcW, srcH) * 0.72);
    const sx = Math.max(0, Math.round((srcW - side) / 2));
    const sy = Math.max(0, Math.round((srcH - side) / 2));
    const target = Math.min(840, side);
    return { sx, sy, sw: side, sh: side, dw: target, dh: target, mirrored: false };
  }

  // Scan the ENTIRE frame at high sharpness so QRs anywhere (edges/corners/small standees) lock fast
  const maxEdge = pass === 'full_hi' ? 1600 : pass === 'full' ? 1280 : 1080;
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  return {
    sx: 0,
    sy: 0,
    sw: srcW,
    sh: srcH,
    dw: Math.max(1, Math.round(srcW * scale)),
    dh: Math.max(1, Math.round(srcH * scale)),
    mirrored: pass === 'mirror',
  };
}

function mapBboxBack(bbox: QrBbox, t: CropTransform): QrBbox {
  const scaleX = t.sw / t.dw;
  const scaleY = t.sh / t.dh;
  const mappedX = t.mirrored ? t.dw - (bbox.x + bbox.width) : bbox.x;
  return {
    x: t.sx + mappedX * scaleX,
    y: t.sy + bbox.y * scaleY,
    width: bbox.width * scaleX,
    height: bbox.height * scaleY,
  };
}

export function createHybridDecoder(options?: {
  barcodeDetectorCtor?: BarcodeDetectorCtorLike | null;
  workerFactory?: (onFatal?: () => void) => WorkerClient;
  frameExtractor?: (
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    pass: ScanPass,
  ) => ExtractedFrame | null;
}): HybridDecoder {
  const ctor =
    options && 'barcodeDetectorCtor' in options
      ? options.barcodeDetectorCtor
      : getDefaultDetectorCtor();
  const makeWorker = options?.workerFactory ?? defaultWorkerFactory;
  const extractFrame = options?.frameExtractor;

  let nativeDetector: BarcodeDetectorLike | null | undefined = undefined;
  let worker: WorkerClient | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let disposed = false;

  async function resolveNativeDetector(): Promise<BarcodeDetectorLike | null> {
    if (nativeDetector !== undefined) return nativeDetector;
    if (!ctor) {
      nativeDetector = null;
      return null;
    }
    try {
      if (typeof ctor.getSupportedFormats === 'function') {
        const formats = await ctor.getSupportedFormats();
        if (!formats.includes('qr_code')) {
          nativeDetector = null;
          return null;
        }
      }
      nativeDetector = new ctor({ formats: ['qr_code'] });
      return nativeDetector;
    } catch {
      nativeDetector = null;
      return null;
    }
  }

  function ensureWorker(): WorkerClient {
    if (!worker) {
      worker = makeWorker(() => {
        worker = null;
      });
    }
    return worker;
  }

  function drawToImageData(source: CanvasImageSource, srcW: number, srcH: number, pass: ScanPass): {
    imageData: ImageData;
    transform: CropTransform;
  } | null {
    if (typeof document === 'undefined') {
      return null;
    }
    const transform = computePassTransform(srcW, srcH, pass);
    if (!canvas) {
      canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!ctx) return null;
    canvas.width = transform.dw;
    canvas.height = transform.dh;
    ctx.save();
    if (transform.mirrored) {
      ctx.translate(transform.dw, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(
      source,
      transform.sx,
      transform.sy,
      transform.sw,
      transform.sh,
      0,
      0,
      transform.dw,
      transform.dh,
    );
    ctx.restore();
    return {
      imageData: ctx.getImageData(0, 0, transform.dw, transform.dh),
      transform,
    };
  }

  async function decodeWithWorker(
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    pass: ScanPass,
  ): Promise<DetectedQr[]> {
    const drawn = extractFrame
      ? extractFrame(source, srcW, srcH, pass)
      : drawToImageData(source, srcW, srcH, pass);
    if (!drawn) {
      return [];
    }
    const raw = await ensureWorker().decode(drawn.imageData, {
      tryInvert: pass === 'inverted',
      tryHarder: pass === 'full_hi' || pass === 'inverted' || pass === 'full' || pass === 'mirror',
      // Alternate GlobalHistogram on full_hi to cut through harsh glare/shadows on laminated standees
      binarizer: pass === 'full_hi' ? 'GlobalHistogram' : 'LocalAverage',
    });
    return raw.map((q) => ({
      rawValue: q.rawValue,
      bbox: mapBboxBack(q.bbox, drawn.transform),
      pass,
    }));
  }

  async function runNative(source: ImageBitmapSource): Promise<DetectedQr[] | null> {
    const detector = await resolveNativeDetector();
    if (!detector) return null;
    try {
      const found = await detector.detect(source);
      return found
        .filter((f) => typeof f.rawValue === 'string' && f.rawValue.length > 0)
        .map((f) => ({
          rawValue: f.rawValue,
          bbox: f.boundingBox
            ? {
                x: f.boundingBox.x,
                y: f.boundingBox.y,
                width: f.boundingBox.width,
                height: f.boundingBox.height,
              }
            : { x: 0, y: 0, width: 0, height: 0 },
        }));
    } catch {
      nativeDetector = null;
      return null;
    }
  }

  return {
    async warmup() {
      await resolveNativeDetector();
      if (!disposed) {
        try {
          await ensureWorker().warmup();
        } catch {
          // Will retry lazily on first decode
        }
      }
    },

    async decodeBitmap(bitmap, pass) {
      if (disposed) return [];
      if (pass === 'full' || pass === 'center') {
        const nativeRes = await runNative(bitmap);
        if (nativeRes !== null && nativeRes.length > 0) {
          return nativeRes.map((q) => ({ ...q, pass }));
        }
      }
      // Fall straight through to zxing-wasm even when native BarcodeDetector finds nothing
      return decodeWithWorker(bitmap, bitmap.width, bitmap.height, pass);
    },

    async decodeVideoFrame(video, pass) {
      if (disposed || video.videoWidth <= 0 || video.videoHeight <= 0) return [];
      if (pass === 'full' || pass === 'center') {
        const nativeRes = await runNative(video);
        if (nativeRes !== null && nativeRes.length > 0) {
          return nativeRes.map((q) => ({ ...q, pass }));
        }
      }
      // Always give zxing-wasm a shot on miss (catches corners, skew, blur native detector misses)
      return decodeWithWorker(video, video.videoWidth, video.videoHeight, pass);
    },

    async decodeImageFile(file) {
      if (disposed) return { qrs: [], snapshot: file };
      const bitmap = await createImageBitmap(file);
      try {
        const nativeRes = await runNative(bitmap);
        let qrs: DetectedQr[] = nativeRes ? nativeRes.map((q) => ({ ...q, pass: 'full' as const })) : [];
        if (qrs.length === 0) {
          qrs = await decodeWithWorker(bitmap, bitmap.width, bitmap.height, 'full');
        }
        if (qrs.length === 0) {
          qrs = await decodeWithWorker(bitmap, bitmap.width, bitmap.height, 'full_hi');
        }
        if (qrs.length === 0) {
          qrs = await decodeWithWorker(bitmap, bitmap.width, bitmap.height, 'inverted');
        }
        if (qrs.length === 0) {
          qrs = await decodeWithWorker(bitmap, bitmap.width, bitmap.height, 'mirror');
        }
        return { qrs, snapshot: file };
      } finally {
        bitmap.close();
      }
    },

    isUsingNativeDetector() {
      return Boolean(nativeDetector);
    },

    dispose() {
      disposed = true;
      worker?.dispose();
      worker = null;
      canvas = null;
      ctx = null;
    },
  };
}
