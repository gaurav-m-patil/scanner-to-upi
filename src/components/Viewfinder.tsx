import { FlipHorizontal2, ImagePlus, Play, RefreshCw, Settings, Sun, Volume2, VolumeX, Zap } from 'lucide-react';
import type { RefObject } from 'react';
import type { FlipScanPrefs } from '../types/flipscan';

interface ViewfinderProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  isLive: boolean;
  isRequesting: boolean;
  playBlocked: boolean;
  nudgeArmed: boolean;
  transientNotice: string | null;
  prefs: FlipScanPrefs;
  torchAvailable: boolean;
  torchOn: boolean;
  fillLightOn: boolean;
  onArmNudge: () => void;
  onResumePlay: () => void;
  onToggleMirror: () => void;
  onToggleAudio: () => void;
  onToggleLight: () => void;
  onSwitchLens: () => void;
  onPickImage: () => void;
  onOpenSettings: () => void;
  hasMultipleLenses: boolean;
}

export function Viewfinder({
  videoRef,
  isLive,
  isRequesting,
  playBlocked,
  nudgeArmed,
  transientNotice,
  prefs,
  torchAvailable,
  torchOn,
  fillLightOn,
  onArmNudge,
  onResumePlay,
  onToggleMirror,
  onToggleAudio,
  onToggleLight,
  onSwitchLens,
  onPickImage,
  onOpenSettings,
  hasMultipleLenses,
}: ViewfinderProps) {
  const lightActive = torchAvailable ? torchOn : fillLightOn;
  const facingLabel = prefs.preferredFacing === 'user' ? 'Front Cam' : 'Rear Cam';

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-zinc-950">
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        aria-label="Live QR code camera preview"
        className={`absolute inset-0 h-full w-full object-cover transition-transform duration-150 ${
          prefs.mirrorPreview ? '-scale-x-100' : ''
        } ${isLive ? 'opacity-100' : 'opacity-0'}`}
      />

      {/* White-ring Screen Fill-Light rendered ABOVE <video> so it actually illuminates the QR */}
      {fillLightOn && (
        <div
          aria-hidden="true"
          data-testid="screen-fill-light"
          className="torch-frame pointer-events-none absolute inset-0 z-10"
        />
      )}

      {!fillLightOn && (
        <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-b from-zinc-950/75 via-transparent to-zinc-950/88" />
      )}

      {/* Top HUD */}
      <header className="safe-top relative z-20 flex items-center justify-between px-4">
        <div className="flex items-center gap-2 rounded-full border border-white/15 bg-zinc-950/80 px-3.5 py-2 backdrop-blur-md">
          <span
            className={`h-2 w-2 rounded-full ${
              isLive ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400 animate-pulse'
            }`}
          />
          <span className="text-xs font-semibold tracking-wide text-zinc-100">
            FlipScan · {facingLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-zinc-950/80 text-zinc-100 backdrop-blur-md transition active:scale-95 hover:bg-zinc-900"
        >
          <Settings className="h-5 w-5" />
        </button>
      </header>

      {/* Wide full-screen scan zone — signals QR works anywhere on screen */}
      <div className="relative z-20 flex flex-1 flex-col items-center justify-center px-4 py-3">
        <div className="relative h-full max-h-[420px] w-full">
          <span className="absolute left-0 top-0 h-10 w-10 rounded-tl-3xl border-l-4 border-t-4 border-emerald-400/90" />
          <span className="absolute right-0 top-0 h-10 w-10 rounded-tr-3xl border-r-4 border-t-4 border-emerald-400/90" />
          <span className="absolute bottom-0 left-0 h-10 w-10 rounded-bl-3xl border-b-4 border-l-4 border-emerald-400/90" />
          <span className="absolute bottom-0 right-0 h-10 w-10 rounded-br-3xl border-b-4 border-r-4 border-emerald-400/90" />

          {isLive && !playBlocked && (
            <div className="pointer-events-none absolute inset-x-3 inset-y-3 overflow-hidden">
              <div className="scan-line h-0.5 w-full rounded-full bg-gradient-to-r from-transparent via-emerald-300 to-transparent shadow-[0_0_12px_#34d399]" />
            </div>
          )}

          {isRequesting && !isLive && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-3xl bg-zinc-950/70">
              <RefreshCw className="h-6 w-6 animate-spin text-emerald-400" />
              <span className="text-xs font-medium text-zinc-200">Starting camera…</span>
            </div>
          )}

          {playBlocked && isLive && (
            <button
              type="button"
              onClick={onResumePlay}
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-3xl bg-zinc-950/80 text-emerald-200"
            >
              <Play className="h-8 w-8" />
              <span className="text-xs font-bold">Tap to Start Camera Preview</span>
            </button>
          )}
        </div>

        <div className="mt-2.5 flex flex-col items-center gap-1 text-center">
          <span className="rounded-full bg-zinc-950/85 px-3.5 py-1 text-xs font-semibold text-zinc-100 ring-1 ring-white/15 backdrop-blur-md">
            {prefs.preferredFacing === 'user'
              ? 'QR anywhere on screen · 25–40 cm away'
              : 'QR anywhere on screen'}
          </span>
          {!nudgeArmed && (prefs.audioCue || prefs.hapticCue) ? (
            <button
              type="button"
              onClick={onArmNudge}
              className="rounded-full bg-amber-400 px-3.5 py-1.5 text-[11px] font-extrabold text-zinc-950 shadow-lg transition active:scale-95"
            >
              Tap once to arm LOUD beep &amp; vibration
            </button>
          ) : (
            prefs.preferredFacing === 'user' && (prefs.audioCue || prefs.hapticCue) && (
              <span className="rounded-full bg-zinc-950/75 px-3 py-0.5 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/20 backdrop-blur-sm">
                Armed: {[prefs.audioCue ? 'Loud beep' : null, prefs.hapticCue ? `Vibrate (${prefs.hapticStrength === 'max' ? '2.2s' : '1s'})` : null, 'Flash'].filter(Boolean).join(' + ')}
              </span>
            )
          )}
          {transientNotice && (
            <span
              role="status"
              aria-live="polite"
              className="rounded-full bg-amber-950/90 px-3 py-0.5 text-[11px] font-semibold text-amber-200 ring-1 ring-amber-400/40"
            >
              {transientNotice}
            </span>
          )}
        </div>
      </div>

      {/* Bottom Thumb-Zone Controls */}
      <footer className="safe-bottom relative z-20 flex flex-col items-center gap-2 px-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleAudio}
            aria-pressed={prefs.audioCue}
            className={`flex h-11 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold backdrop-blur-md transition active:scale-95 ${
              prefs.audioCue
                ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-100'
                : 'border-white/15 bg-zinc-950/80 text-zinc-300'
            }`}
          >
            {prefs.audioCue ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            {prefs.audioCue ? 'Sound On' : 'Muted'}
          </button>
          <button
            type="button"
            onClick={onToggleMirror}
            aria-pressed={prefs.mirrorPreview}
            className={`flex h-11 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold backdrop-blur-md transition active:scale-95 ${
              prefs.mirrorPreview
                ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-100'
                : 'border-white/15 bg-zinc-950/80 text-zinc-300'
            }`}
          >
            <FlipHorizontal2 className="h-4 w-4" />
            Mirror {prefs.mirrorPreview ? 'On' : 'Off'}
          </button>
        </div>

        <div className="grid w-full max-w-sm grid-cols-3 gap-2 rounded-3xl border border-white/15 bg-zinc-950/90 p-1.5 backdrop-blur-md">
          <button
            type="button"
            onClick={onToggleLight}
            aria-pressed={lightActive}
            className={`flex h-13 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-semibold transition active:scale-95 ${
              lightActive
                ? 'bg-zinc-50 text-zinc-950 shadow-[0_0_20px_rgba(255,255,255,0.45)]'
                : 'bg-zinc-900/90 text-zinc-100 hover:bg-zinc-800'
            }`}
          >
            {torchAvailable ? <Zap className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
            {torchAvailable ? (torchOn ? 'Flash On' : 'Flash') : fillLightOn ? 'Light On' : 'Screen Light'}
          </button>

          <button
            type="button"
            onClick={onPickImage}
            className="flex h-13 flex-col items-center justify-center gap-0.5 rounded-2xl bg-zinc-900/90 text-[11px] font-semibold text-zinc-100 transition active:scale-95 hover:bg-zinc-800"
          >
            <ImagePlus className="h-5 w-5 text-emerald-400" />
            Import QR
          </button>

          <button
            type="button"
            onClick={onSwitchLens}
            className="flex h-13 flex-col items-center justify-center gap-0.5 rounded-2xl bg-zinc-900/90 text-[11px] font-semibold text-zinc-100 transition active:scale-95 hover:bg-zinc-800"
          >
            <RefreshCw className="h-5 w-5 text-sky-300" />
            {hasMultipleLenses ? 'Switch Lens' : 'Flip Cam'}
          </button>
        </div>
      </footer>
    </div>
  );
}
