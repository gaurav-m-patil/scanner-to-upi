import { Component, StrictMode, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import './index.css';

// Hard clickjacking defense (meta CSP ignores frame-ancestors on GitHub Pages)
let isFramed = false;
if (typeof window !== 'undefined' && window.top && window.top !== window.self) {
  isFramed = true;
  try {
    window.top.location.replace(window.self.location.href);
  } catch {
    // Stay blocked inside sandboxed/cross-origin iframe
  }
}

class RootErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="flex h-dvh flex-col items-center justify-center gap-4 bg-zinc-950 p-6 text-center text-zinc-50">
          <h1 className="text-xl font-bold">Something went wrong</h1>
          <p className="max-w-xs text-sm text-zinc-400">
            Reload FlipScan to reset cleanly. No payment data was saved.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-12 rounded-2xl bg-emerald-500 px-6 text-sm font-bold text-zinc-950"
          >
            Reload FlipScan
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}

function Boot() {
  const [swUpdateReady, setSwUpdateReady] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    updateSwRef.current = registerSW({
      immediate: true,
      onNeedRefresh() {
        setSwUpdateReady(true);
      },
    });
  }, []);

  return (
    <App
      swUpdateReady={swUpdateReady}
      onApplySwUpdate={() => {
        if (updateSwRef.current) void updateSwRef.current(true);
      }}
      onDismissSwUpdate={() => setSwUpdateReady(false)}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isFramed ? (
      <main className="flex h-dvh flex-col items-center justify-center gap-4 bg-zinc-950 p-6 text-center text-zinc-50">
        <h1 className="text-xl font-extrabold text-white">Open FlipScan in its own tab</h1>
        <p className="max-w-xs text-sm text-zinc-300">
          For your payment safety, FlipScan refuses to run embedded inside another page.
        </p>
        <a
          href={window.location.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-12 items-center justify-center rounded-2xl bg-emerald-500 px-6 text-sm font-bold text-zinc-950"
        >
          Open Standalone
        </a>
      </main>
    ) : (
      <RootErrorBoundary>
        <Boot />
      </RootErrorBoundary>
    )}
  </StrictMode>,
);
