import type { QrBbox, ScanPass } from '../types/flipscan';
import { UPI_APPS } from './upiApps';

const ALLOWED_ANDROID_PACKAGES = new Set(
  UPI_APPS.map((a) => a.androidPackage).filter((p): p is string => Boolean(p)),
);

const ALLOWED_PAY_PREFIXES = [
  'upi://pay?',
  'upi://pay/?',
  'tez://upi/pay?',
  'gpay://upi/pay?',
  'phonepe://pay?',
  'paytmmp://pay?',
  'bhim://upi/pay?',
  'credpay://upi/pay?',
];

const ALLOWED_HOME_URLS = new Set(
  UPI_APPS.flatMap((a) => [a.homeUrlIos].filter((u): u is string => Boolean(u))).map((u) =>
    u.toLowerCase(),
  ),
);

function isValidStrictAndroidIntent(trimmed: string): boolean {
  // Reject newlines/control chars anywhere inside intent URL
  if (/[\r\n\u0000-\u001F\u007F]/.test(trimmed)) return false;

  const marker = '#Intent;';
  const firstIdx = trimmed.indexOf(marker);
  if (firstIdx === -1) return false;
  // Require exactly one #Intent; marker
  if (trimmed.indexOf(marker, firstIdx + 1) !== -1) return false;

  const head = trimmed.slice(0, firstIdx);
  const tail = trimmed.slice(firstIdx + marker.length);
  if (!tail.endsWith('end;') && !tail.endsWith('end')) return false;
  const body = tail.replace(/end;?$/, '');
  const parts = body.split(';').filter(Boolean);

  const seen = new Set<string>();
  let schemeVal: string | null = null;
  let packageVal: string | null = null;

  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) return false;
    const k = part.slice(0, eq);
    const v = part.slice(eq + 1);
    if (seen.has(k)) return false;
    seen.add(k);
    if (k === 'scheme') {
      schemeVal = v;
    } else if (k === 'package') {
      packageVal = v;
    } else {
      // Strictly reject browser_fallback_url, component, action, extras, categories, etc.
      return false;
    }
  }

  if (!packageVal || !ALLOWED_ANDROID_PACKAGES.has(packageVal)) return false;

  const lowerHead = head.toLowerCase();
  if (lowerHead === 'intent://') {
    return schemeVal === null;
  }
  if (lowerHead.startsWith('intent://pay?') || lowerHead.startsWith('intent://pay/?')) {
    return schemeVal === 'upi';
  }
  return false;
}

export function isAllowedLaunchScheme(uri: string, opts?: { allowMandate?: boolean }): boolean {
  const trimmed = uri.trim();
  if (!trimmed || /[\r\n\u0000-\u001F\u007F]/.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();

  if (lower.startsWith('intent://')) {
    return isValidStrictAndroidIntent(trimmed);
  }

  if (opts?.allowMandate && (lower.startsWith('upi://mandate?') || lower.startsWith('upi://mandate/?'))) {
    return !trimmed.includes('#');
  }

  if (ALLOWED_HOME_URLS.has(lower)) {
    return true;
  }

  return ALLOWED_PAY_PREFIXES.some((prefix) => lower.startsWith(prefix)) && !trimmed.includes('#');
}

export function launchPaymentUri(uri: string, opts?: { allowMandate?: boolean }): boolean {
  if (!isAllowedLaunchScheme(uri, opts)) return false;
  if (typeof document === 'undefined') return false;

  const anchor = document.createElement('a');
  anchor.href = uri;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  return true;
}

export function copyVpaSyncFallback(vpa: string): boolean {
  const clean = vpa.trim();
  if (!clean || typeof document === 'undefined') return false;
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = clean;
    textarea.setAttribute('readonly', 'true');
    // Keep at (0,0) with 16px font to prevent iOS viewport jump and auto-zoom
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.width = '1px';
    textarea.style.height = '1px';
    textarea.style.opacity = '0';
    textarea.style.fontSize = '16px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, clean.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}

export async function copyVpaToClipboard(vpa: string): Promise<boolean> {
  const clean = vpa.trim();
  if (!clean) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(clean);
      return true;
    } catch {
      // Fall through to synchronous execCommand fallback
    }
  }

  return copyVpaSyncFallback(clean);
}

export function computeQuietZoneCrop(
  sourceWidth: number,
  sourceHeight: number,
  bbox?: QrBbox | null,
): { sx: number; sy: number; sw: number; sh: number } {
  if (
    !bbox ||
    bbox.width <= 0 ||
    bbox.height <= 0 ||
    bbox.x + bbox.width <= 0 ||
    bbox.y + bbox.height <= 0 ||
    bbox.x >= sourceWidth ||
    bbox.y >= sourceHeight
  ) {
    return { sx: 0, sy: 0, sw: sourceWidth, sh: sourceHeight };
  }
  const padX = Math.max(24, bbox.width * 0.22);
  const padY = Math.max(24, bbox.height * 0.22);
  const sx = Math.min(sourceWidth - 1, Math.max(0, Math.floor(bbox.x - padX)));
  const sy = Math.min(sourceHeight - 1, Math.max(0, Math.floor(bbox.y - padY)));
  const ex = Math.min(sourceWidth, Math.ceil(bbox.x + bbox.width + padX));
  const ey = Math.min(sourceHeight, Math.ceil(bbox.y + bbox.height + padY));
  return {
    sx,
    sy,
    sw: Math.max(1, ex - sx),
    sh: Math.max(1, ey - sy),
  };
}

export async function exportQrPng(
  source: Blob,
  bbox?: QrBbox | null,
  matchedPass?: ScanPass | null,
): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return source;
  }
  const bitmap = await createImageBitmap(source);
  try {
    const crop = computeQuietZoneCrop(bitmap.width, bitmap.height, bbox);
    const quietMargin = Math.max(24, Math.round(Math.max(crop.sw, crop.sh) * 0.08));
    const maxEdge = 1024;
    const scale = Math.min(1, maxEdge / Math.max(crop.sw + quietMargin * 2, crop.sh + quietMargin * 2));
    const drawW = Math.max(1, Math.round(crop.sw * scale));
    const drawH = Math.max(1, Math.round(crop.sh * scale));
    const margin = Math.max(16, Math.round(quietMargin * scale));

    const canvas = document.createElement('canvas');
    canvas.width = drawW + margin * 2;
    canvas.height = drawH + margin * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return source;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    // Undo mirror if QR only decoded on the horizontal-flip pass so Gallery scanners read it cleanly
    if (matchedPass === 'mirror') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(bitmap, crop.sx, crop.sy, crop.sw, crop.sh, margin, margin, drawW, drawH);
    ctx.restore();

    // Normalize inverted (dark-mode) QRs to black-on-white for maximum PSP gallery compatibility
    if (matchedPass === 'inverted') {
      const img = ctx.getImageData(margin, margin, drawW, drawH);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 255 - (d[i] ?? 0);
        d[i + 1] = 255 - (d[i + 1] ?? 0);
        d[i + 2] = 255 - (d[i + 2] ?? 0);
      }
      ctx.putImageData(img, margin, margin);
    }

    const out = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png'),
    );
    return out ?? source;
  } finally {
    bitmap.close();
  }
}

export function downloadBlob(blob: Blob, filename = 'flipscan-upi-qr.png'): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Generous TTL for slow Android / iOS Safari download confirmation sheets
  window.setTimeout(() => URL.revokeObjectURL(url), 45_000);
}

export async function shareOrDownloadQr(
  blob: Blob,
  filename = 'flipscan-upi-qr.png',
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const file = new File([blob], filename, { type: 'image/png' });
    let canShare = false;
    try {
      canShare = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
    } catch {
      canShare = false;
    }
    if (canShare) {
      try {
        await navigator.share({
          files: [file],
          title: 'UPI QR Code',
        });
        return 'shared';
      } catch (err) {
        if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
          return 'cancelled';
        }
      }
    }
  }

  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return 'cancelled';
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
