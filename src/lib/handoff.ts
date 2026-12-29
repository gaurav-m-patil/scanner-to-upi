import type { QrBbox } from '../types/flipscan';
import { UPI_APPS } from './upiApps';

const ALLOWED_ANDROID_PACKAGES = new Set(
  UPI_APPS.map((a) => a.androidPackage).filter((p): p is string => Boolean(p)),
);

const ALLOWED_CUSTOM_SCHEME_PREFIXES = [
  'upi://pay?',
  'tez://upi/pay?',
  'tez://',
  'gpay://upi/pay?',
  'phonepe://pay?',
  'phonepe://',
  'paytmmp://pay?',
  'paytmmp://',
  'bhim://upi/pay?',
  'bhim://',
  'credpay://upi/pay?',
  'credpay://',
];

export function isAllowedLaunchScheme(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();

  if (lower.startsWith('intent://')) {
    // Allow either pay? with scheme=upi OR empty home launch, strictly for allowlisted package names
    const pkgMatch = /;package=([a-zA-Z0-9._-]+);end;?$/.exec(trimmed);
    if (!pkgMatch || !pkgMatch[1] || !ALLOWED_ANDROID_PACKAGES.has(pkgMatch[1])) {
      return false;
    }
    const isPayIntent = lower.startsWith('intent://pay?') && /;scheme=upi;/i.test(trimmed);
    const isHomeIntent = /^intent:\/\/#Intent;package=[a-zA-Z0-9._-]+;end;?$/i.test(trimmed);
    return isPayIntent || isHomeIntent;
  }

  return ALLOWED_CUSTOM_SCHEME_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function launchPaymentUri(uri: string): boolean {
  if (!isAllowedLaunchScheme(uri)) return false;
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

export async function copyVpaToClipboard(vpa: string): Promise<boolean> {
  const clean = vpa.trim();
  if (!clean) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(clean);
      return true;
    } catch {
      // Fallback below for restricted contexts / older WebKit
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = clean;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, clean.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export function computeQuietZoneCrop(
  sourceWidth: number,
  sourceHeight: number,
  bbox?: QrBbox | null,
): { sx: number; sy: number; sw: number; sh: number } {
  if (!bbox || bbox.width <= 0 || bbox.height <= 0) {
    return { sx: 0, sy: 0, sw: sourceWidth, sh: sourceHeight };
  }
  const padX = Math.max(24, bbox.width * 0.22);
  const padY = Math.max(24, bbox.height * 0.22);
  const sx = Math.max(0, Math.floor(bbox.x - padX));
  const sy = Math.max(0, Math.floor(bbox.y - padY));
  const ex = Math.min(sourceWidth, Math.ceil(bbox.x + bbox.width + padX));
  const ey = Math.min(sourceHeight, Math.ceil(bbox.y + bbox.height + padY));
  return {
    sx,
    sy,
    sw: Math.max(1, ex - sx),
    sh: Math.max(1, ey - sy),
  };
}

export async function exportQrPng(source: Blob, bbox?: QrBbox | null): Promise<Blob> {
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
    ctx.drawImage(bitmap, crop.sx, crop.sy, crop.sw, crop.sh, margin, margin, drawW, drawH);

    const out = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png'),
    );
    return out ?? source;
  } finally {
    bitmap.close();
  }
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
        // Fall through to direct download on other share errors
      }
    }
  }

  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return 'cancelled';
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
