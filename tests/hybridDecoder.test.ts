import { describe, expect, it, vi } from 'vitest';
import { createHybridDecoder, type ExtractedFrame, type WorkerClient } from '../src/scanner/hybridDecoder';
import type { DetectedQr } from '../src/types/flipscan';

function mockWorker(results: DetectedQr[]): WorkerClient {
  return {
    warmup: vi.fn().mockResolvedValue(undefined),
    decode: vi.fn().mockResolvedValue(results),
    dispose: vi.fn(),
  };
}

function fakeExtractor(): ExtractedFrame {
  return {
    imageData: {
      data: new Uint8ClampedArray(4 * 4 * 4),
      width: 4,
      height: 4,
      colorSpace: 'srgb',
    } as ImageData,
    transform: { sx: 0, sy: 0, sw: 400, sh: 400, dw: 4, dh: 4, mirrored: false },
  };
}

describe('hybridDecoder', () => {
  it('falls back to zxing-wasm worker when BarcodeDetector is absent', async () => {
    const worker = mockWorker([
      { rawValue: 'upi://pay?pa=tea@okicici', bbox: { x: 1, y: 1, width: 2, height: 2 } },
    ]);
    const decoder = createHybridDecoder({
      barcodeDetectorCtor: null,
      workerFactory: () => worker,
      frameExtractor: () => fakeExtractor(),
    });
    const fakeBitmap = {
      width: 400,
      height: 400,
      close: vi.fn(),
    } as unknown as ImageBitmap;

    const qrs = await decoder.decodeBitmap(fakeBitmap, 'center');
    expect(qrs).toHaveLength(1);
    expect(qrs[0]?.rawValue).toBe('upi://pay?pa=tea@okicici');
    // Verify bbox scaled back to full source coordinates (400 / 4 = 100x)
    expect(qrs[0]?.bbox).toEqual({ x: 100, y: 100, width: 200, height: 200 });
    expect(worker.decode).toHaveBeenCalledTimes(1);
    decoder.dispose();
    expect(worker.dispose).toHaveBeenCalledTimes(1);
  });

  it('uses native BarcodeDetector fast path when qr_code format is supported and returns all QRs', async () => {
    const worker = mockWorker([]);
    const detect = vi.fn().mockResolvedValue([
      { rawValue: 'upi://pay?pa=one@okaxis', boundingBox: { x: 1, y: 2, width: 50, height: 50 } },
      { rawValue: 'upi://pay?pa=two@ybl', boundingBox: { x: 80, y: 2, width: 50, height: 50 } },
    ]);
    class FakeDetector {
      static async getSupportedFormats() {
        return ['qr_code'];
      }
      detect = detect;
    }

    const decoder = createHybridDecoder({
      barcodeDetectorCtor: FakeDetector,
      workerFactory: () => worker,
      frameExtractor: () => fakeExtractor(),
    });
    const fakeBitmap = { width: 400, height: 400, close: vi.fn() } as unknown as ImageBitmap;

    const qrs = await decoder.decodeBitmap(fakeBitmap, 'full');
    expect(qrs).toHaveLength(2);
    expect(detect).toHaveBeenCalledTimes(1);
    expect(worker.decode).not.toHaveBeenCalled();
  });

  it('falls back to worker when BarcodeDetector reports no qr_code support or throws', async () => {
    const worker = mockWorker([
      { rawValue: 'upi://pay?pa=fallback@ybl', bbox: { x: 0, y: 0, width: 2, height: 2 } },
    ]);
    class BrokenDetector {
      static async getSupportedFormats() {
        return ['ean_13'];
      }
      async detect(): Promise<Array<{ rawValue: string }>> {
        throw new Error('native crash');
      }
    }

    const decoder = createHybridDecoder({
      barcodeDetectorCtor: BrokenDetector,
      workerFactory: () => worker,
      frameExtractor: () => fakeExtractor(),
    });
    const fakeBitmap = { width: 400, height: 400, close: vi.fn() } as unknown as ImageBitmap;

    const qrs = await decoder.decodeBitmap(fakeBitmap, 'inverted');
    expect(qrs).toHaveLength(1);
    expect(qrs[0]?.rawValue).toBe('upi://pay?pa=fallback@ybl');
    expect(worker.decode).toHaveBeenCalledTimes(1);
  });
});
