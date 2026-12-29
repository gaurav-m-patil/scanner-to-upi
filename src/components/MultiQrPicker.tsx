import { AlertTriangle, ChevronRight, RefreshCw } from 'lucide-react';
import { useEffect } from 'react';
import type { MultiQrCandidate } from '../types/flipscan';

interface MultiQrPickerProps {
  candidates: MultiQrCandidate[];
  onPick: (id: string) => void;
  onScanNext: () => void;
}

export function MultiQrPicker({ candidates, onPick, onScanNext }: MultiQrPickerProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onScanNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onScanNext]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Multiple UPI QR codes detected"
      className="flex h-dvh w-full flex-col justify-between bg-zinc-950 p-5 text-zinc-50 safe-top safe-bottom"
    >
      <div className="mx-auto mt-6 flex w-full max-w-md flex-col gap-4 overflow-y-auto">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
            Multiple QRs Detected
          </p>
          <h1 className="mt-1 text-2xl font-extrabold text-white">
            Which one do you want to pay?
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            More than one UPI QR was visible in the frame. Choose carefully to avoid paying the wrong account.
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          {candidates.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onPick(c.id)}
              className="flex min-h-[72px] w-full items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-4 text-left transition active:scale-[0.98] hover:border-emerald-400/50 hover:bg-zinc-800/80"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-base font-bold text-white">
                    {c.parsed.payeeName ?? 'Unnamed Payee'}
                  </p>
                  {c.parsed.status === 'warn' && (
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-label="Has warning" />
                  )}
                </div>
                <p className="mt-0.5 truncate font-mono text-xs text-emerald-300">
                  {c.parsed.vpa}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {c.parsed.amount && (
                  <span className="tabular-nums rounded-xl bg-amber-500/20 px-2.5 py-1 text-xs font-bold text-amber-200">
                    {c.parsed.currency === 'INR' ? '₹' : `${c.parsed.currency} `}
                    {c.parsed.amount}
                  </span>
                )}
                <ChevronRight className="h-5 w-5 text-zinc-400" />
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="mx-auto mt-4 w-full max-w-md">
        <button
          type="button"
          onClick={onScanNext}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-zinc-900 text-sm font-bold text-zinc-100 ring-1 ring-zinc-700 transition active:scale-95 hover:bg-zinc-800"
        >
          <RefreshCw className="h-4 w-4" />
          Rescan Instead
        </button>
      </div>
    </div>
  );
}
