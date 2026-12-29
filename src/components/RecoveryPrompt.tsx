import { Check, Copy, Download, LifeBuoy, Share2 } from 'lucide-react';

interface RecoveryPromptProps {
  vpa: string;
  copied: boolean;
  exporting: boolean;
  hasSnapshot: boolean;
  onCopy: () => void;
  onShareQr: () => void;
  onSaveQr: () => void;
}

export function RecoveryPrompt({
  vpa,
  copied,
  exporting,
  hasSnapshot,
  onCopy,
  onShareQr,
  onSaveQr,
}: RecoveryPromptProps) {
  return (
    <section
      aria-label="Payment fallback options"
      className="rounded-2xl border border-sky-400/40 bg-sky-500/10 p-3.5 text-sky-100"
    >
      <div className="flex items-start gap-2.5">
        <LifeBuoy className="mt-0.5 h-5 w-5 shrink-0 text-sky-300" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-white">
            App didn&apos;t open or blocked for security?
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-sky-200/90">
            Some UPI apps reject web-launched links on unverified QRs. Copy <span className="font-mono font-semibold">{vpa}</span> or use Share/Save QR (max ₹2,000 gallery limit).
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onCopy}
              className="flex h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-bold text-zinc-950 transition active:scale-95"
            >
              {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied!' : 'Copy UPI ID'}
            </button>
            {hasSnapshot && (
              <>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={onShareQr}
                  className="flex h-11 items-center gap-1.5 rounded-xl bg-sky-500/25 px-3 text-xs font-semibold text-sky-100 ring-1 ring-sky-400/40 transition active:scale-95"
                >
                  <Share2 className="h-4 w-4" />
                  Share QR
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={onSaveQr}
                  className="flex h-11 items-center gap-1.5 rounded-xl bg-zinc-900 px-3 text-xs font-semibold text-zinc-100 ring-1 ring-zinc-700 transition active:scale-95"
                >
                  <Download className="h-4 w-4" />
                  Save PNG
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
