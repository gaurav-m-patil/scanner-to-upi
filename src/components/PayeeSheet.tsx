import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
  Share2,
  X,
} from 'lucide-react';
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

const QUICK_AMOUNTS = ['10', '20', '50', '100', '200', '500'] as const;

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
  const [warningsOpen, setWarningsOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const visibleApps = getVisibleAppsForPlatform(caps.platform, prefs.enabledAppIds);
  const chooserApp = visibleApps.find((a) => a.id === 'chooser');
  const specificApps = visibleApps.filter((a) => a.id !== 'chooser');

  // Android defaults cleanly to the native OS chooser (which automatically lists ONLY installed UPI apps!).
  // Manual hardcoded app grid stays collapsed until requested or after returnRecovery.
  const [manualGridOpen, setManualGridOpen] = useState(!chooserApp);
  const [copyAndOpenMode, setCopyAndOpenMode] = useState(false);

  useEffect(() => {
    if (returnRecovery) {
      setManualGridOpen(true);
      setCopyAndOpenMode(true);
    }
  }, [returnRecovery]);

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
      if (e.key === 'Escape') {
        if (warningsOpen) setWarningsOpen(false);
        else onScanNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, [onScanNext, warningsOpen]);

  const cooldownSecondsAgo = useMemo(() => {
    if (cooldownHitAt === null) return null;
    return Math.max(1, Math.round((Date.now() - cooldownHitAt) / 1000));
  }, [cooldownHitAt]);

  function flashCopied() {
    setCopied(true);
    setCopyFailed(false);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 2200);
  }

  const trimmedCustom = customAmount.trim();
  const isCustomValid =
    parsed.canEditAmount &&
    trimmedCustom.length > 0 &&
    /^\d+(?:\.\d{1,2})?$/.test(trimmedCustom) &&
    Number(trimmedCustom) > 0 &&
    Number(trimmedCustom) <= 100000;
  const activeAmountDisplay = parsed.amount ?? (isCustomValid ? trimmedCustom : null);

  function resolveEffectiveUri(): string | null {
    setHandoffError(null);
    if (!parsed.canEditAmount || !trimmedCustom) {
      setAmountError(null);
      return parsed.rawUri;
    }
    const edited = buildEditedAmountUri(parsed, trimmedCustom);
    if (!edited) {
      setAmountError('Enter a valid amount (e.g. 50 or 125.50, max ₹1,00,000)');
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
      setHandoffError('Direct launch unavailable — tap Copy ID below.');
      return;
    }
    if (launchPaymentUri(handoffUrl)) {
      onAppLaunched('intent', appId);
    } else {
      setHandoffError('Could not launch app — tap Copy ID below.');
    }
  }

  async function handleCopyVpa() {
    const ok = await copyVpaToClipboard(parsed.vpa);
    if (ok) {
      flashCopied();
      if (prefs.hapticCue && caps.hasVibrate) {
        try {
          navigator.vibrate(45);
        } catch {
          // Ignore
        }
      }
      onAppLaunched('copy', null);
    } else {
      setCopyFailed(true);
      setHandoffError('Auto-copy blocked — long-press UPI ID above.');
    }
  }

  async function handleCopyAndOpen(appId: UpiAppId) {
    setHandoffError(null);
    const homeUrl = buildAppHomeUrl(appId, caps.platform);
    if (caps.platform === 'ios') {
      const syncOk = copyVpaSyncFallback(parsed.vpa);
      if (syncOk) {
        flashCopied();
        if (homeUrl) launchPaymentUri(homeUrl);
        onAppLaunched('copy', appId);
      } else {
        setCopyFailed(true);
        setHandoffError('Copy failed — long-press UPI ID above.');
      }
      return;
    }
    const ok = await copyVpaToClipboard(parsed.vpa);
    if (!ok) {
      setCopyFailed(true);
      setHandoffError('Copy failed — long-press UPI ID above.');
      return;
    }
    flashCopied();
    if (homeUrl) launchPaymentUri(homeUrl);
    onAppLaunched('copy', appId);
  }

  function handleSpecificAppTap(appId: UpiAppId) {
    if (copyAndOpenMode) {
      void handleCopyAndOpen(appId);
    } else {
      handleLaunchApp(appId);
    }
  }

  async function handleShareOrSave(forceDownload: boolean) {
    if (!snapshot) return;
    setShareStatus(null);
    const png =
      preparedQrPng ??
      (await (async () => {
        setExporting(true);
        try {
          return await exportQrPng(snapshot, bbox, matchedPass);
        } finally {
          setExporting(false);
        }
      })());

    if (forceDownload) {
      downloadBlob(png, 'flipscan-upi-qr.png');
      setShareStatus('Saved — scan from Gallery (≤₹2,000)');
      onAppLaunched('share_qr', null);
      return;
    }

    try {
      const res = await shareOrDownloadQr(png, 'flipscan-upi-qr.png');
      if (res === 'shared') {
        setShareStatus('QR shared');
        onAppLaunched('share_qr', null);
      } else if (res === 'downloaded') {
        setShareStatus('Saved — scan from Gallery (≤₹2,000)');
        onAppLaunched('share_qr', null);
      }
    } catch {
      setShareStatus('Share failed — use Copy ID');
    }
  }

  const badgeText = parsed.isSigned
    ? 'SIGNED MERCHANT'
    : parsed.isMerchant
      ? 'UNSIGNED MERCHANT'
      : 'PERSONAL QR';

  const badgeStyle = parsed.isSigned
    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
    : parsed.isMerchant
      ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
      : 'border-zinc-600 bg-zinc-800 text-zinc-200';

  const numericCustomAmount = Number(trimmedCustom);
  const showCustomHighWarning =
    parsed.canEditAmount &&
    trimmedCustom.length > 0 &&
    Number.isFinite(numericCustomAmount) &&
    numericCustomAmount >= 5000 &&
    numericCustomAmount <= 100000;

  const ctaLabel = activeAmountDisplay
    ? `Pay ${parsed.currency === 'INR' ? '₹' : `${parsed.currency} `}${activeAmountDisplay} in UPI Apps`
    : 'Open UPI Apps to Pay';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Verified UPI payment details"
      className="flex h-dvh w-full flex-col overflow-hidden bg-zinc-950 text-zinc-50"
    >
      <div className="sr-only" aria-live="polite">
        {copied ? `Copied ${parsed.vpa}` : shareStatus ?? ''}
      </div>

      {/* Slim Header */}
      <header className="safe-top flex shrink-0 items-center justify-between border-b border-zinc-800/90 px-4 pb-2.5">
        <div className="flex items-center gap-1.5">
          <span
            className={`inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-bold tracking-wide ${
              parsed.status === 'safe'
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            {parsed.status === 'safe' ? '✓ QR LOCKED' : '⚠ CHECK'}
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
          className="flex h-11 items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 text-xs font-semibold text-zinc-100 ring-1 ring-zinc-700 transition active:scale-95 hover:bg-zinc-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Scan Next
        </button>
      </header>

      {/* Single-Screen Zero-Scroll Body */}
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-between gap-2 overflow-hidden px-4 py-2.5">
        {/* Top cluster: Alert strip + Payee details + Prominent Amount */}
        <div className="flex flex-col gap-2">
          {cooldownSecondsAgo !== null ? (
            <div
              role="alert"
              className="flex h-9 shrink-0 items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 text-xs text-amber-100"
            >
              <span className="flex min-w-0 items-center gap-1.5 truncate font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                Possible duplicate · scanned {cooldownSecondsAgo}s ago
              </span>
              <button
                type="button"
                onClick={onDismissCooldown}
                className="min-h-[32px] shrink-0 rounded-lg px-2 text-xs font-bold text-amber-200 hover:bg-amber-500/20"
              >
                OK
              </button>
            </div>
          ) : returnRecovery ? (
            <div
              role="status"
              className="flex h-9 shrink-0 items-center justify-between gap-2 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 text-[11px] font-semibold text-sky-100"
            >
              <span className="truncate">Blocked? Apps below now Copy &amp; Open</span>
              {parsed.warnings.length > 0 && (
                <button
                  type="button"
                  onClick={() => setWarningsOpen(true)}
                  className="shrink-0 text-amber-200 underline"
                >
                  {parsed.warnings.length} note{parsed.warnings.length > 1 ? 's' : ''}
                </button>
              )}
            </div>
          ) : parsed.warnings.length > 0 ? (
            <button
              type="button"
              onClick={() => setWarningsOpen(true)}
              className="flex h-9 shrink-0 items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 text-left text-xs text-amber-100 transition active:scale-[0.99]"
            >
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                <span className="truncate font-medium">{parsed.warnings[0]?.message}</span>
              </span>
              <span className="flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-amber-200">
                {parsed.warnings.length > 1 ? `+${parsed.warnings.length - 1}` : 'Info'}
                <ChevronRight className="h-3.5 w-3.5" />
              </span>
            </button>
          ) : null}

          {/* Payee Card */}
          <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-extrabold leading-tight tracking-tight text-white">
                  {parsed.payeeName ?? 'Unnamed Payee'}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider ${badgeStyle}`}
                  >
                    {badgeText}
                  </span>
                  <span className="text-[10px] text-zinc-400">Verify name in UPI app</span>
                </div>
              </div>
              {parsed.pspHandle && (
                <span className="shrink-0 rounded-lg bg-zinc-950 px-2 py-1 font-mono text-[11px] font-semibold text-emerald-300 ring-1 ring-zinc-700">
                  {parsed.pspHandle}
                </span>
              )}
            </div>

            <div className="mt-2 rounded-xl bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800">
              <p className="text-[9px] font-semibold uppercase tracking-wider text-zinc-400">
                UPI ID
              </p>
              <p
                data-testid="payee-vpa"
                className="select-all truncate font-mono text-[15px] font-bold text-white"
              >
                {parsed.vpa}
              </p>
            </div>

            {parsed.note && (
              <p className="mt-1.5 truncate text-[11px] text-zinc-300">
                <span className="text-zinc-500">Note: </span>
                {parsed.note}
              </p>
            )}
          </section>

          {/* Prominent Amount Card */}
          {parsed.amount !== null ? (
            <div className="flex items-center justify-between rounded-2xl border border-amber-400/40 bg-amber-500/10 px-4 py-2.5">
              <span className="text-xs font-bold uppercase tracking-wide text-amber-200">
                Fixed amount
              </span>
              <span className="tabular-nums text-2xl font-extrabold text-amber-100">
                {parsed.currency === 'INR' ? '₹' : `${parsed.currency} `}
                {parsed.amount}
              </span>
            </div>
          ) : parsed.canEditAmount ? (
            <section className="rounded-2xl border border-emerald-400/35 bg-zinc-900 p-2.5 focus-within:border-emerald-400">
              <div className="flex items-center justify-between px-0.5">
                <label
                  htmlFor="flipscan-amount"
                  className="text-[10px] font-bold uppercase tracking-wider text-emerald-300"
                >
                  Enter Amount (₹) · optional
                </label>
                {customAmount && (
                  <button
                    type="button"
                    aria-label="Clear amount"
                    onClick={() => {
                      setCustomAmount('');
                      setAmountError(null);
                    }}
                    className="flex h-6 items-center gap-0.5 rounded-md px-1.5 text-[10px] font-semibold text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  >
                    <X className="h-3 w-3" />
                    Clear
                  </button>
                )}
              </div>

              <div className="mt-1 flex items-center gap-2 rounded-xl bg-zinc-950 px-3 py-1 ring-1 ring-zinc-800">
                <span className="text-2xl font-extrabold text-emerald-400">₹</span>
                <input
                  id="flipscan-amount"
                  type="text"
                  inputMode="decimal"
                  placeholder="0"
                  value={customAmount}
                  onChange={(e) => {
                    setCustomAmount(e.target.value);
                    if (amountError) setAmountError(null);
                  }}
                  className="tabular-nums h-10 w-full bg-transparent text-2xl font-extrabold text-white placeholder:text-zinc-600 focus:outline-none"
                />
              </div>

              <div className="mt-1.5 grid grid-cols-6 gap-1">
                {QUICK_AMOUNTS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => {
                      setCustomAmount(amt);
                      setAmountError(null);
                    }}
                    className={`tabular-nums flex h-8 items-center justify-center rounded-lg text-[11px] font-bold transition active:scale-95 ${
                      trimmedCustom === amt
                        ? 'bg-emerald-500 text-zinc-950'
                        : 'bg-zinc-950 text-zinc-200 ring-1 ring-zinc-800 hover:bg-zinc-800'
                    }`}
                  >
                    ₹{amt}
                  </button>
                ))}
              </div>

              {amountError && (
                <p role="alert" className="mt-1 px-0.5 text-[11px] font-medium text-rose-300">
                  {amountError}
                </p>
              )}
              {showCustomHighWarning && !amountError && (
                <p className="mt-1 px-0.5 text-[11px] font-medium text-amber-300">
                  High amount (₹{numericCustomAmount.toLocaleString('en-IN')}) — double-check.
                </p>
              )}
            </section>
          ) : (
            <p className="rounded-xl bg-zinc-900 px-3 py-2 text-center text-[11px] text-zinc-300 ring-1 ring-zinc-800">
              {parsed.isSigned
                ? 'Signed QR — enter amount inside your UPI app.'
                : 'Enter amount inside your UPI app.'}
            </p>
          )}

          {(handoffError || shareStatus) && (
            <div
              role="alert"
              className={`rounded-xl px-3 py-1.5 text-center text-[11px] font-semibold ${
                handoffError
                  ? 'bg-rose-500/15 text-rose-200 ring-1 ring-rose-400/40'
                  : 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-400/40'
              }`}
            >
              {handoffError ?? shareStatus}
            </div>
          )}
        </div>

        {/* Bottom Action Cluster */}
        <div className="flex shrink-0 flex-col gap-2">
          {/* Android PRIMARY flow: Native OS chooser shows ONLY UPI apps actually installed on this phone! */}
          {chooserApp && (
            <div className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => handleLaunchApp('chooser')}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 text-base font-extrabold text-zinc-950 shadow-[0_0_24px_rgba(16,185,129,0.28)] transition active:scale-[0.98] hover:bg-emerald-400"
              >
                <ExternalLink className="h-5 w-5" />
                {ctaLabel}
              </button>
              <p className="text-center text-[10px] text-zinc-400">
                Shows only the UPI apps installed on your phone
              </p>
            </div>
          )}

          {/* Collapsible manual grid on Android (collapsed by default so zero uninstalled clutter!) */}
          {specificApps.length > 0 && chooserApp && !manualGridOpen && (
            <button
              type="button"
              onClick={() => setManualGridOpen(true)}
              className="flex h-8 w-full items-center justify-center gap-1 rounded-xl text-[11px] font-semibold text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-200"
            >
              Chooser didn&apos;t show your app? Pick manually
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          )}

          {specificApps.length > 0 && manualGridOpen && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  {chooserApp
                    ? copyAndOpenMode
                      ? 'Copy ID & open app'
                      : 'Manual app launch'
                    : copyAndOpenMode
                      ? 'Copy ID & open app'
                      : 'Select your UPI app'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCopyAndOpenMode((v) => !v)}
                    aria-pressed={copyAndOpenMode}
                    className={`rounded-lg px-2 py-0.5 text-[10px] font-bold transition ${
                      copyAndOpenMode
                        ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/40'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {copyAndOpenMode ? 'Copy+Open ON' : 'Copy+Open?'}
                  </button>
                  {chooserApp && (
                    <button
                      type="button"
                      aria-label="Hide manual app list"
                      onClick={() => setManualGridOpen(false)}
                      className="rounded-lg p-0.5 text-zinc-400 hover:text-zinc-200"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {specificApps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => handleSpecificAppTap(app.id)}
                    className={`flex h-11 items-center justify-center gap-1 rounded-xl px-2 text-xs font-bold transition active:scale-95 ${app.accentClass}`}
                  >
                    {copyAndOpenMode && <Copy className="h-3 w-3 opacity-80" />}
                    {app.shortLabel}
                  </button>
                ))}
              </div>
              {caps.platform === 'ios' && (
                <p className="text-center text-[10px] text-zinc-400">
                  iPhone hides installed apps from browsers — toggle yours in Settings.
                </p>
              )}
            </div>
          )}

          {/* Single Utility Row: Copy UPI ID + Share QR + Save PNG */}
          <div className={`grid gap-1.5 ${snapshot ? 'grid-cols-3' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => void handleCopyVpa()}
              aria-label={`Copy ${parsed.vpa}`}
              className={`flex h-12 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition active:scale-95 ${
                copied
                  ? 'bg-emerald-500 text-zinc-950'
                  : copyFailed
                    ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-400/50'
                    : 'bg-zinc-100 text-zinc-950 hover:bg-white'
              }`}
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied!' : 'Copy ID'}
            </button>

            {snapshot && (
              <>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleShareOrSave(false)}
                  className="flex h-12 items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-2 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:bg-zinc-800 disabled:opacity-60"
                >
                  <Share2 className="h-4 w-4 text-emerald-400" />
                  Share QR
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleShareOrSave(true)}
                  className="flex h-12 items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-2 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:bg-zinc-800 disabled:opacity-60"
                >
                  <Download className="h-4 w-4 text-sky-300" />
                  Save PNG
                </button>
              </>
            )}
          </div>

          <p className="safe-bottom text-center text-[10px] leading-none text-zinc-500">
            {caps.platform === 'desktop'
              ? 'App chooser opens on a phone · Copy ID works everywhere'
              : snapshot
                ? 'On-device · Zero history · Gallery QR limit ₹2,000'
                : 'On-device · Zero history · Verify name in UPI app'}
          </p>
        </div>
      </main>

      {/* Expandable Warnings Modal */}
      {warningsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="QR security notes"
          className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/80 p-4 backdrop-blur-sm"
          onClick={() => setWarningsOpen(false)}
        >
          <div
            className="flex w-full max-w-md flex-col gap-3 rounded-3xl border border-zinc-700 bg-zinc-900 p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">QR Notes &amp; Warnings</h2>
              <button
                type="button"
                aria-label="Close warnings"
                onClick={() => setWarningsOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-zinc-800 text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex max-h-[55dvh] flex-col gap-2 overflow-y-auto">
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
