import { AlertOctagon, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { useEffect } from 'react';
import { launchPaymentUri } from '../lib/handoff';
import type { DeviceCapabilities, ParsedBlocked, ParsedUpiMandate } from '../types/flipscan';

interface ThreatGateProps {
  parsed: ParsedBlocked | ParsedUpiMandate;
  caps: DeviceCapabilities;
  mandateAcknowledged: boolean;
  onAckMandate: () => void;
  onScanNext: () => void;
}

export function ThreatGate({
  parsed,
  caps,
  mandateAcknowledged,
  onAckMandate,
  onScanNext,
}: ThreatGateProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onScanNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onScanNext]);

  if (parsed.status === 'blocked') {
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="Unsafe QR code blocked"
        className="flex h-dvh w-full flex-col justify-between bg-zinc-950 p-5 text-zinc-50 safe-top safe-bottom"
      >
        <div className="mx-auto mt-8 flex w-full max-w-md flex-col gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-400 ring-1 ring-rose-500/40">
            <AlertOctagon className="h-8 w-8" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-rose-400">
              Blocked for Your Safety
            </p>
            <h1 className="mt-1 text-2xl font-extrabold text-white">
              Unsafe or Invalid QR Code
            </h1>
          </div>

          <div className="flex flex-col gap-2">
            {parsed.reasons.map((r, i) => (
              <div
                key={`${r.code}-${i}`}
                className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm leading-relaxed text-rose-100"
              >
                {r.message}
              </div>
            ))}
          </div>

          {parsed.rawPreview && (
            <div className="rounded-2xl bg-zinc-900 p-3.5 ring-1 ring-zinc-800">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Sanitized Preview (Not Opened)
              </p>
              <p className="mt-1 break-all font-mono text-xs text-zinc-300">{parsed.rawPreview}</p>
            </div>
          )}
        </div>

        <div className="mx-auto w-full max-w-md">
          <button
            type="button"
            onClick={onScanNext}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-zinc-100 text-base font-bold text-zinc-950 transition active:scale-[0.98] hover:bg-white"
          >
            <RefreshCw className="h-5 w-5" />
            Cancel &amp; Scan Another QR
          </button>
        </div>
      </div>
    );
  }

  const mandate = parsed;
  const currencyMatch = /[?&]cu=([^&#]+)/i.exec(mandate.rawUri);
  const currency = currencyMatch?.[1]?.toUpperCase() || 'INR';

  function handleMandateOpen() {
    if (!mandateAcknowledged || caps.platform !== 'android') return;
    launchPaymentUri(mandate.rawUri, { allowMandate: true });
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Recurring AutoPay mandate warning"
      className="flex h-dvh w-full flex-col justify-between bg-zinc-950 p-5 text-zinc-50 safe-top safe-bottom"
    >
      <div className="mx-auto mt-6 flex w-full max-w-md flex-col gap-4 overflow-y-auto">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400 ring-1 ring-amber-400/50">
          <ShieldAlert className="h-8 w-8" />
        </div>

        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-amber-400">
            Warning · Recurring AutoPay Mandate
          </p>
          <h1 className="mt-1 text-2xl font-extrabold text-white">
            NOT a One-Time Payment
          </h1>
        </div>

        <div className="flex flex-col gap-2">
          {mandate.warnings.map((w, idx) => (
            <div
              key={`${w.code}-${idx}`}
              className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3.5 text-sm leading-relaxed text-amber-100"
            >
              {w.message}
            </div>
          ))}
        </div>

        <div className="rounded-2xl bg-zinc-900 p-4 text-xs ring-1 ring-zinc-800">
          <dl className="flex flex-col gap-2">
            <div className="flex justify-between gap-4">
              <dt className="text-zinc-400">Payee</dt>
              <dd className="font-semibold text-white">{mandate.payeeName ?? 'Unknown'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-zinc-400">UPI ID</dt>
              <dd className="break-all font-mono font-semibold text-amber-200">{mandate.vpa ?? 'Missing'}</dd>
            </div>
            {mandate.amount && (
              <div className="flex justify-between gap-4">
                <dt className="text-zinc-400">Max Amount</dt>
                <dd className="tabular-nums font-bold text-white">
                  {currency === 'INR' ? '₹' : `${currency} `}
                  {mandate.amount}
                </dd>
              </div>
            )}
            {mandate.frequency && (
              <div className="flex justify-between gap-4">
                <dt className="text-zinc-400">Frequency</dt>
                <dd className="font-semibold text-amber-300">{mandate.frequency}</dd>
              </div>
            )}
          </dl>
        </div>

        {caps.platform === 'android' ? (
          <>
            <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-2xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-xs text-zinc-200">
              <input
                type="checkbox"
                checked={mandateAcknowledged}
                onChange={onAckMandate}
                className="h-5 w-5 accent-amber-400"
              />
              <span>I understand this creates a recurring AutoPay mandate.</span>
            </label>

            {mandateAcknowledged && (
              <button
                type="button"
                onClick={handleMandateOpen}
                className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl border border-amber-400/60 bg-amber-500/20 text-sm font-bold text-amber-200 transition active:scale-95"
              >
                <ExternalLink className="h-4 w-4" />
                Open Mandate in UPI App
              </button>
            )}
          </>
        ) : (
          <p className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3 text-xs text-zinc-300">
            For safety, FlipScan does not launch recurring AutoPay mandates from iPhone/desktop browsers. Manage subscriptions directly inside your UPI app.
          </p>
        )}
      </div>

      <div className="mx-auto mt-4 w-full max-w-md">
        <button
          type="button"
          onClick={onScanNext}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-zinc-100 text-base font-bold text-zinc-950 transition active:scale-[0.98] hover:bg-white"
        >
          <RefreshCw className="h-5 w-5" />
          Cancel &amp; Scan Another QR
        </button>
      </div>
    </div>
  );
}
