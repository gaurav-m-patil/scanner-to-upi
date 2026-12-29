import { RefreshCw } from 'lucide-react';

interface SwUpdateToastProps {
  onUpdate: () => void;
  onDismiss: () => void;
}

export function SwUpdateToast({ onUpdate, onDismiss }: SwUpdateToastProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-4 top-[calc(max(env(safe-area-inset-top),0.75rem)+3.75rem)] z-40 mx-auto flex max-w-sm items-center justify-between gap-2 rounded-2xl border border-emerald-400/40 bg-zinc-900/95 px-3.5 py-2 text-xs text-zinc-100 shadow-2xl backdrop-blur-md"
    >
      <span className="font-medium">Update ready</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[44px] rounded-xl px-3 text-zinc-300 hover:bg-zinc-800"
        >
          Later
        </button>
        <button
          type="button"
          onClick={onUpdate}
          className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 font-bold text-zinc-950"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Reload
        </button>
      </div>
    </div>
  );
}
