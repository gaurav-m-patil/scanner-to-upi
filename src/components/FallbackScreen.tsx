import { Camera, Check, Copy, ExternalLink, ImagePlus, RefreshCw, Settings, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { copyVpaToClipboard } from '../lib/handoff';
import type { CameraErrorCode, DeviceCapabilities, ScannerStatus } from '../types/flipscan';

interface FallbackScreenProps {
  status: Extract<ScannerStatus, 'WEBVIEW_BLOCKED' | 'PERMISSION_PRIMER' | 'FALLBACK_NO_CAM' | 'DECODING_IMAGE'>;
  caps: DeviceCapabilities;
  errorCode: CameraErrorCode | null;
  errorMessage: string | null;
  onEnableCamera: () => void;
  onPickImage: () => void;
  onCapturePhoto: () => void;
  onOpenSettings: () => void;
}

export function FallbackScreen({
  status,
  caps,
  errorCode,
  errorMessage,
  onEnableCamera,
  onPickImage,
  onCapturePhoto,
  onOpenSettings,
}: FallbackScreenProps) {
  const [urlCopied, setUrlCopied] = useState(false);
  const [urlCopyFailed, setUrlCopyFailed] = useState(false);

  async function handleCopyAppUrl() {
    const ok = await copyVpaToClipboard(window.location.href);
    if (ok) {
      setUrlCopied(true);
      setUrlCopyFailed(false);
      window.setTimeout(() => setUrlCopied(false), 2000);
    } else {
      setUrlCopyFailed(true);
    }
  }

  if (status === 'DECODING_IMAGE') {
    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-3 bg-zinc-950 p-6 text-zinc-50">
        <RefreshCw className="h-8 w-8 animate-spin text-emerald-400" />
        <p className="text-sm font-semibold text-zinc-200">Reading QR code on device…</p>
      </div>
    );
  }

  if (status === 'WEBVIEW_BLOCKED') {
    return (
      <div className="flex h-dvh w-full flex-col justify-between bg-zinc-950 p-5 text-zinc-50 safe-top safe-bottom">
        <div className="mx-auto mt-10 flex w-full max-w-md flex-col gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40">
            <ExternalLink className="h-7 w-7" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-amber-400">
              {caps.webViewName ?? 'In-App Browser'} Detected
            </p>
            <h1 className="mt-1 text-2xl font-extrabold text-white">
              Open in {caps.platform === 'ios' ? 'Safari' : 'Chrome'} for Camera &amp; UPI
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-zinc-300">
              Embedded chat browsers often block live camera access and prevent UPI apps from opening reliably.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyAppUrl()}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 text-base font-bold text-zinc-950 transition active:scale-[0.98]"
          >
            {urlCopied ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
            {urlCopied ? 'Link Copied — Paste in Browser' : 'Copy FlipScan Link'}
          </button>
          {urlCopyFailed && (
            <div className="rounded-2xl bg-zinc-900 p-3 ring-1 ring-rose-500/40">
              <p className="text-[11px] font-semibold text-rose-300">
                Auto-copy blocked — select and copy this URL manually:
              </p>
              <p className="mt-1 select-all break-all font-mono text-xs text-zinc-200">
                {window.location.href}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={onEnableCamera}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-900 text-sm font-semibold text-zinc-200 transition active:scale-95"
          >
            Try Camera Here Anyway
          </button>
          <button
            type="button"
            onClick={onPickImage}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 text-sm font-semibold text-zinc-300 transition active:scale-95"
          >
            <ImagePlus className="h-4 w-4 text-emerald-400" />
            Import QR Screenshot
          </button>
        </div>
        <p className="text-center text-[11px] text-zinc-500">
          FlipScan runs 100% on your device · Zero history
        </p>
      </div>
    );
  }

  const isPrimer = status === 'PERMISSION_PRIMER';

  return (
    <div className="flex h-dvh w-full flex-col justify-between bg-zinc-950 p-5 text-zinc-50 safe-top safe-bottom">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-2 rounded-full bg-zinc-900 px-3.5 py-2 text-xs font-bold tracking-wide text-emerald-300 ring-1 ring-zinc-800">
          <Smartphone className="h-4 w-4" />
          FlipScan
        </span>
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-900 text-zinc-200 ring-1 ring-zinc-800 transition active:scale-95"
        >
          <Settings className="h-5 w-5" />
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-md flex-col gap-4">
        <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-400/35">
          <Camera className="h-8 w-8" />
        </div>

        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white">
            {isPrimer
              ? 'Scan UPI QRs with your front camera'
              : errorCode === 'permission_denied'
                ? 'Camera Access Blocked'
                : 'Ready to Scan'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-zinc-300">
            {isPrimer
              ? 'Built for broken back cameras. Frames stay 100% on your phone, nothing is stored, and a chime confirms eyes-free scans.'
              : errorMessage ?? 'Tap retry to start the camera, or import a QR photo directly.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onEnableCamera}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 text-base font-bold text-zinc-950 transition active:scale-[0.98] hover:bg-emerald-400"
        >
          <Camera className="h-5 w-5" />
          {isPrimer ? 'Start Front Camera' : 'Retry Camera'}
        </button>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onPickImage}
            className="flex h-13 items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:bg-zinc-800"
          >
            <ImagePlus className="h-4 w-4 text-emerald-400" />
            Import QR Image
          </button>
          <button
            type="button"
            onClick={onCapturePhoto}
            className="flex h-13 items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:bg-zinc-800"
          >
            <Camera className="h-4 w-4 text-sky-300" />
            Take Photo
          </button>
        </div>

        <p className="text-center text-xs text-zinc-500">
          Tip: You can also paste a copied QR screenshot directly into FlipScan.
        </p>
      </div>

      <p className="text-center text-[11px] text-zinc-500">
        On-device QR reader only · Never handles UPI PINs or payments · Zero history
      </p>
    </div>
  );
}
