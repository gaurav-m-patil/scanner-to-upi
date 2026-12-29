/// <reference lib="webworker" />
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import type { DetectedQr } from '../types/flipscan';

interface WarmupRequest {
  id: number;
  type: 'warmup';
}

interface DecodeRequest {
  id: number;
  type: 'decode';
  buffer: ArrayBuffer;
  width: number;
  height: number;
  tryInvert: boolean;
  tryHarder: boolean;
}

type WorkerRequest = WarmupRequest | DecodeRequest;

interface WorkerResponse {
  id: number;
  ok: boolean;
  results?: DetectedQr[];
  error?: string;
}

let moduleReady: Promise<void> | null = null;

function ensureModule(): Promise<void> {
  if (!moduleReady) {
    moduleReady = (async () => {
      // Ensure wasmUrl resolves cleanly under Vite BASE_URL (GitHub Pages subpath)
      const resolvedWasmUrl = new URL(wasmUrl, self.location.href).href;
      prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) => {
            if (path.endsWith('.wasm')) return resolvedWasmUrl;
            return `${prefix}${path}`;
          },
        },
      });
      // Warm WASM compilation with a tiny 1x1 blank buffer
      const tiny = new ImageData(new Uint8ClampedArray(4), 1, 1);
      await readBarcodes(tiny, { formats: ['QRCode'], maxNumberOfSymbols: 1 });
    })().catch((err) => {
      moduleReady = null;
      throw err;
    });
  }
  return moduleReady;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    await ensureModule();
    if (msg.type === 'warmup') {
      const resp: WorkerResponse = { id: msg.id, ok: true, results: [] };
      self.postMessage(resp);
      return;
    }

    const imageData = new ImageData(new Uint8ClampedArray(msg.buffer), msg.width, msg.height);
    const decoded = await readBarcodes(imageData, {
      formats: ['QRCode'],
      tryRotate: true,
      tryDownscale: true,
      tryInvert: msg.tryInvert,
      tryHarder: msg.tryHarder,
      maxNumberOfSymbols: 6,
      binarizer: 'LocalAverage',
      textMode: 'Plain',
    });

    const results: DetectedQr[] = [];
    for (const item of decoded) {
      if (!item.text) continue;
      const p = item.position;
      const xs = [p.topLeft.x, p.topRight.x, p.bottomLeft.x, p.bottomRight.x];
      const ys = [p.topLeft.y, p.topRight.y, p.bottomLeft.y, p.bottomRight.y];
      const minX = Math.max(0, Math.min(...xs));
      const minY = Math.max(0, Math.min(...ys));
      const maxX = Math.min(msg.width, Math.max(...xs));
      const maxY = Math.min(msg.height, Math.max(...ys));
      results.push({
        rawValue: item.text,
        bbox: {
          x: minX,
          y: minY,
          width: Math.max(1, maxX - minX),
          height: Math.max(1, maxY - minY),
        },
      });
    }

    const resp: WorkerResponse = { id: msg.id, ok: true, results };
    self.postMessage(resp);
  } catch (err) {
    const resp: WorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : 'decode_error',
    };
    self.postMessage(resp);
  }
};
