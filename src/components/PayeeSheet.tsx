import { AlertTriangle, Check, Copy, Download, ExternalLink, RefreshCw, Share2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildAppHandoffUrl,
  buildAppHomeUrl,
  buildEditedAmountUri,
  getVisibleAppsForPlatform,
} from '../lib/upiApps';
import {
  copyVpaSyncFallback,
  copyVpaToClipboard,
  downloadBlob,
  exportQrPng,
  launchPaymentUri,
  shareOrDownloadQr,
} from '../lib/handoff';
import type {
  DeviceCapabilities,
  FlipScanPrefs,
  ParsedUpiPay,
  QrBbox,
  ScanPass,
  UpiAppId,
} from '../types/flipscan';
import { RecoveryPrompt } from './RecoveryPrompt';

interface PayeeSheetProps {
  parsed: ParsedUpiPay;
  snapshot: Blob | null;
  bbox: QrBbox | null;
  matchedPass: ScanPass | null;
  caps: DeviceCapabilities;
  prefs: FlipScanPrefs;
  cooldownHitAt: number | null;
  returnRecovery: boolean;
  onAppLaunched: (method: 'intent' | 'copy' | 'share_qr', appId: UpiAppId | null) => void;
  onDismissCooldown: () => void;
  onScanNext: () => void;
}

export function PayeeSheet({
  parsed,
  snapshot,
  bbox,
  matchedPass,
  caps,
  prefs,
  cooldownHitAt,
  returnRecovery,
  onAppLaunched,
  onDismissCooldown,
  onScanNext,
}: PayeeSheetProps) {
  const [customAmount, setCustomAmount] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const [preparedQrPng, setPreparedQrPng] = useState<Blob | null>(null);
  const [exporting, setExporting] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  // Pre-render clean quiet-zone PNG (with mirror/invert fix) on mount so iOS Safari
  // keeps transient user activation when the user taps Share QR synchronously.
  useEffect(() => {
    let active = true;
    setPreparedQrPng(null);
    if (!snapshot) return;
    void exportQrPng(snapshot, bbox, matchedPass)
      .then((blob) => {
        if (active) setPreparedQrPng(blob);
      })
      .catch(() => {
        if (active) setPreparedQrPng(snapshot);
      });
    return () => {
      active = false;
    };
  }, [snapshot, bbox, matchedPass]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onScanNext();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, [onScanNext]);

  const cooldownSecondsAgo = useMemo(() => {
    if (cooldownHitAt === null) return null;
    return Math.max(1, Math.round((Date.now() - cooldownHitAt) / 1000));
  }, [cooldownHitAt]);

  const visibleApps = getVisibleAppsForPlatform(caps.platform, prefs.enabledAppIds);
  const chooserApp = visibleApps.find((a) => a.id === 'chooser');
  const specificApps = visibleApps.filter((a) => a.id !== 'chooser');

  function flashCopied() {
    setCopied(true);
    setCopyFailed(false);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 2200);
  }

  function resolveEffectiveUri(): string | null {
    setHandoffError(null);
    if (!parsed.canEditAmount || !customAmount.trim()) {
      setAmountError(null);
      return parsed.rawUri;
    }
    const edited = buildEditedAmountUri(parsed, customAmount);
    if (!edited) {
      setAmountError('Enter a valid INR amount (e.g. 40 or 125.50, max ₹1,00,000).');
      return null;
    }
    setAmountError(null);
    return edited;
  }

  function handleLaunchApp(appId: UpiAppId) {
    const uri = resolveEffectiveUri();
    if (!uri) return;
    const handoffUrl = buildAppHandoffUrl(uri, appId, caps.platform);
    if (!handoffUrl) {
      setHandoffError('Direct launch is unavailable for this QR on this device. Use Copy UPI ID below.');
      return;
    }
    const ok = launchPaymentUri(handoffUrl);
    if (ok) {
      onAppLaunched('intent', appId);
    } else {
      setHandoffError('Could not launch app link. Use Copy UPI ID or Share QR below.');
    }
  }

  async function handleCopyVpa() {
    const ok = await copyVpaToClipboard(parsed.vpa);
    if (ok) {
      flashCopied();
      if (prefs.hapticCue && caps.hasVibrate) {
        try {
          navigator.vibrate(40);
        } catch {
          // Ignore
        }
      }
      onAppLaunched('copy', null);
    } else {
      setCopyFailed(true);
      setHandoffError('Auto-copy blocked by browser. Long-press the UPI ID above to copy manually.');
    }
  }

  async function handleCopyAndOpen(appId: UpiAppId) {
    setHandoffError(null);
    const homeUrl = buildAppHomeUrl(appId, caps.platform);

    // On iOS Safari, avoid awaiting async Clipboard API before launching a custom scheme
    // so transient user activation is preserved.
    if (caps.platform === 'ios') {
      const syncOk = copyVpaSyncFallback(parsed.vpa);
      if (syncOk) {
        flashCopied();
        if (homeUrl) launchPaymentUri(homeUrl);
        onAppLaunched('copy', appId);
      } else {
        setCopyFailed(true);
        setHandoffError('Copy failed — long-press the UPI ID above to copy manually before opening the app.');
      }
      return;
    }

    const ok = await copyVpaToClipboard(parsed.vpa);
    if (!ok) {
      setCopyFailed(true);
      setHandoffError('Copy failed — long-press the UPI ID above to copy manually before opening the app.');
      return;
    }
    flashCopied();
    if (homeUrl) launchPaymentUri(homeUrl);
    onAppLaunched('copy', appId);
  }

  async function handleShareOrSave(forceDownload: boolean) {
    if (!snapshot) {
      setShareStatus('No camera frame available — use Copy UPI ID instead.');
      return;
    }
    setShareStatus(null);
    const png = preparedQrPng ?? (await (async () => {
      setExporting(true);
      try {
        return await exportQrPng(snapshot, bbox, matchedPass);
      } finally {
        setExporting(false);
      }
    })());

    if (forceDownload) {
      downloadBlob(png, 'flipscan-upi-qr.png');
      setShareStatus('QR image saved — open your UPI app → Scan from Gallery.');
      onAppLaunched('share_qr', null);
      return;
    }

    try {
      const res = await shareOrDownloadQr(png, 'flipscan-upi-qr.png');
      if (res === 'shared') {
        setShareStatus('Shared QR image to selected app.');
        onAppLaunched('share_qr', null);
      } else if (res === 'downloaded') {
        setShareStatus('QR image saved — open your UPI app → Scan from Gallery.');
        onAppLaunched('share_qr', null);
      }
    } catch {
      setShareStatus('Could not share QR image. Use Copy UPI ID instead.');
    }
  }

  const badgeText = parsed.isSigned
    ? 'MERCHANT · SIGNED'
    : parsed.isMerchant
      ? 'MERCHANT · UNSIGNED'
      : 'PERSONAL QR';

  const badgeStyle = parsed.isSigned
    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
    : parsed.isMerchant
      ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
      : 'border-zinc-600 bg-zinc-800 text-zinc-200';

  const numericCustomAmount = Number(customAmount.trim());
  const showCustomHighWarning =
    parsed.canEditAmount &&
    customAmount.trim().length > 0 &&
    Number.isFinite(numericCustomAmount) &&
    numericCustomAmount >= 5000 &&
    numericCustomAmount <= 100000;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Verified UPI payment details"
      className="flex h-dvh w-full flex-col bg-zinc-950 text-zinc-50"
    >
      <div className="sr-only" aria-live="polite">
        {copied ? `Copied ${parsed.vpa}` : shareStatus ?? ''}
      </div>

      {/* Header */}
      <header className="safe-top flex items-center justify-between border-b border-zinc-800 px-4 pb-3">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-bold tracking-wide ${
              parsed.status === 'safe'
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            {parsed.status === 'safe' ? '✓ QR LOCKED' : '⚠ REVIEW WARNINGS'}
          </span>
          {parsed.kind === 'bharat_qr' && (
            <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold text-sky-200">
              BHARAT QR
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onScanNext}
          className="flex h-12 items-center gap-1.5 rounded-full bg-zinc-900 px-4 text-xs font-semibold text-zinc-100 ring-1 ring-zinc-700 transition active:scale-95 hover:bg-zinc-800"
        >
          <RefreshCw className="h-4 w-4" />
          Scan Next
        </button>
      </header>

      {/* Scrollable body */}
      <main className="flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto flex max-w-md flex-col gap-4">
          {cooldownSecondsAgo !== null && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-2xl border border-amber-400/50 bg-amber-500/15 p-3.5 text-amber-100"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                <div className="text-xs leading-relaxed">
                  <p className="font-bold">Possible duplicate scan</p>
                  <p className="text-amber-200/90">
                    You scanned this same UPI ID {cooldownSecondsAgo}s ago. Make sure you are not paying twice.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onDismissCooldown}
                className="min-h-[44px] min-w-[44px] rounded-xl px-2.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
              >
                OK
              </button>
            </div>
          )}

          {returnRecovery && (
            <RecoveryPrompt
              vpa={parsed.vpa}
              copied={copied}
              exporting={exporting}
              hasSnapshot={Boolean(snapshot)}
              onCopy={() => void handleCopyVpa()}
              onShareQr={() => void handleShareOrSave(false)}
              onSaveQr={() => void handleShareOrSave(true)}
            />
          )}

          {/* Payee Verification Card */}
          <section className="rounded-3xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-xl font-bold tracking-tight text-white">
                  {parsed.payeeName ?? 'Unnamed Payee'}
                </h1>
                <span
                  className={`mt-1.5 inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${badgeStyle}`}
                >
                  {badgeText}
                </span>
              </div>
              {parsed.pspHandle && (
                <span className="shrink-0 rounded-xl bg-zinc-950 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300 ring-1 ring-zinc-700">
                  {parsed.pspHandle}
                </span>
              )}
            </div>

            <div className="mt-3 rounded-2xl bg-zinc-950 px-3.5 py-3 ring-1 ring-zinc-800">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                UPI ID (VPA)
              </p>
              <p
                data-testid="payee-vpa"
                className="mt-0.5 select-all break-all font-mono text-base font-bold tracking-tight text-white"
              >
                {parsed.vpa}
              </p>
            </div>

            <div className="mt-3">
              {parsed.amount !== null ? (
                <div className="flex items-center justify-between rounded-2xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-3">
                  <span className="text-xs font-semibold text-amber-200">Fixed amount in QR</span>
                  <span className="tabular-nums text-2xl font-extrabold text-amber-100">
                    {parsed.currency === 'INR' ? '₹' : `${parsed.currency} `}
                    {parsed.amount}
                  </span>
                </div>
              ) : parsed.canEditAmount ? (
                <div className="rounded-2xl bg-zinc-950 px-3.5 py-2.5 ring-1 ring-zinc-800">
                  <label
                    htmlFor="flipscan-amount"
                    className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
                  >
                    Optional Amount (₹) — or enter in your UPI app
                  </label>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-lg font-bold text-zinc-400">₹</span>
                    <input
                      id="flipscan-amount"
                      type="text"
                      inputMode="decimal"
                      placeholder="0.00"
                      value={customAmount}
                      onChange={(e) => {
                        setCustomAmount(e.target.value);
                        if (amountError) setAmountError(null);
                      }}
                      className="tabular-nums h-11 w-full bg-transparent text-xl font-bold text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>
                  {amountError && (
                    <p role="alert" className="mt-1 text-xs text-rose-300">
                      {amountError}
                    </p>
                  )}
                  {showCustomHighWarning && !amountError && (
                    <p className="mt-1 text-xs text-amber-300">
                      High amount (₹{numericCustomAmount.toLocaleString('en-IN')}) — double-check before launching.
                    </p>
                  )}
                </div>
              ) : null}
            </div>

            {parsed.note && (
              <p className="mt-2.5 text-xs text-zinc-300">
                <span className="text-zinc-500">Note: </span>
                {parsed.note}
              </p>
            )}

            <p className="mt-3 text-[11px] leading-snug text-zinc-400">
              QR structure valid — always verify the recipient&apos;s bank name inside your UPI app before entering your PIN.
            </p>
          </section>

          {handoffError && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-3 text-xs text-rose-200"
            >
              {handoffError}
            </div>
          )}

          {parsed.warnings.length > 0 && (
            <section className="flex flex-col gap-2">
              {parsed.warnings.map((w, idx) => (
                <div
                  key={`${w.code}-${idx}`}
                  className={`flex items-start gap-2.5 rounded-2xl border p-3 text-xs leading-relaxed ${
                    w.severity === 'warn'
                      ? 'border-amber-400/40 bg-amber-500/10 text-amber-100'
                      : 'border-sky-400/30 bg-sky-500/10 text-sky-100'
                  }`}
                >
                  <AlertTriangle
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      w.severity === 'warn' ? 'text-amber-300' : 'text-sky-300'
                    }`}
                  />
                  <span>{w.message}</span>
                </div>
              ))}
            </section>
          )}

          {/* Tier 1: Open in UPI Apps */}
          <section className="flex flex-col gap-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              1 · Open in UPI Apps
            </p>

            {chooserApp && (
              <button
                type="button"
                onClick={() => handleLaunchApp('chooser')}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 text-base font-bold text-zinc-950 transition active:scale-[0.98] hover:bg-emerald-400"
              >
                <ExternalLink className="h-5 w-5" />
                Open in UPI App Chooser
              </button>
            )}

            <div className="grid grid-cols-3 gap-2">
              {specificApps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => handleLaunchApp(app.id)}
                  className={`flex h-13 items-center justify-center rounded-2xl px-2 text-xs font-bold transition active:scale-95 ${app.accentClass}`}
                >
                  {app.shortLabel}
                </button>
              ))}
            </div>

            {caps.platform === 'ios' && (
              <p className="text-[11px] text-zinc-400">
                On iPhone, tap an app you have installed. If it fails or gets blocked, use Copy UPI ID or Share QR below.
              </p>
            )}
            {caps.platform === 'desktop' && (
              <p className="text-[11px] text-zinc-400">
                App launch links require a phone with UPI apps installed. Copy the UPI ID below on desktop.
              </p>
            )}
          </section>

          {/* Tier 2: Copy UPI ID */}
          <section className="flex flex-col gap-2.5 border-t border-zinc-800/80 pt-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              2 · Copy UPI ID (Always Works)
            </p>
            <button
              type="button"
              onClick={() => void handleCopyVpa()}
              className={`flex h-14 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-bold transition active:scale-[0.98] ${
                copied
                  ? 'bg-emerald-500 text-zinc-950'
                  : copyFailed
                    ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/50'
                    : 'bg-zinc-100 text-zinc-950 hover:bg-white'
              }`}
            >
              {copied ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
              {copied ? 'Copied UPI ID!' : copyFailed ? 'Copy Blocked — Retry' : `Copy ${parsed.vpa}`}
            </button>

            <div className="flex flex-wrap gap-2">
              {specificApps.slice(0, 4).map((app) => (
                <button
                  key={`copy-${app.id}`}
                  type="button"
                  onClick={() => void handleCopyAndOpen(app.id)}
                  className="flex h-12 items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 text-[11px] font-semibold text-zinc-200 transition active:scale-95 hover:bg-zinc-800"
                >
                  <Copy className="h-3.5 w-3.5 text-zinc-400" />
                  Copy &amp; {app.shortLabel}
                </button>
              ))}
            </div>
          </section>

          {/* Tier 3: Share / Save QR Image */}
          {snapshot && (
            <section className="flex flex-col gap-2 border-t border-zinc-800/80 pt-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                3 · Share / Save QR Image (Gallery Fallback)
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleShareOrSave(false)}
                  className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:bg-zinc-800 disabled:opacity-60"
                >
                  <Share2 className="h-4 w-4 text-emerald-400" />
                  {exporting ? 'Preparing…' : 'Share QR'}
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleShareOrSave(true)}
                  className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:bg-zinc-800 disabled:opacity-60"
                >
                  <Download className="h-4 w-4 text-sky-300" />
                  Save QR PNG
                </button>
              </div>
              <p className="text-[11px] text-zinc-400">
                Use &ldquo;Scan from Gallery&rdquo; inside your UPI app. Note: NPCI limits gallery QR payments to ₹2,000 for unverified/P2P scans.
              </p>
              {shareStatus && <p className="text-xs font-medium text-emerald-300">{shareStatus}</p>}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
