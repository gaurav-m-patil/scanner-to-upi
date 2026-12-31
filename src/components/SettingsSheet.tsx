import { Ban, Check, RotateCcw, ShieldCheck, Volume2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { UPI_APPS } from '../lib/upiApps';
import type { DeviceCapabilities, FlipScanPrefs, UpiAppId } from '../types/flipscan';

interface SettingsSheetProps {
  prefs: FlipScanPrefs;
  caps: DeviceCapabilities;
  devices: MediaDeviceInfo[];
  onChange: (next: FlipScanPrefs) => void;
  onTestNudge: () => { vibrated: boolean };
  onReset: () => void;
  onClose: () => void;
}

const COOLDOWN_OPTIONS = [
  { value: 0, label: 'Off' },
  { value: 60, label: '60s' },
  { value: 120, label: '2m' },
  { value: 300, label: '5m' },
];

export function SettingsSheet({
  prefs,
  caps,
  devices,
  onChange,
  onTestNudge,
  onReset,
  onClose,
}: SettingsSheetProps) {
  const [nudgeStatus, setNudgeStatus] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const targetPlatform = caps.platform === 'desktop' ? 'android' : caps.platform;
  const availableApps = UPI_APPS.filter((a) => a.platforms.includes(targetPlatform));

  function toggleBlocked(deviceId: string) {
    const blocked = new Set(prefs.blockedDeviceIds);
    if (blocked.has(deviceId)) {
      blocked.delete(deviceId);
    } else {
      // Prevent blocking every usable camera on the device
      const remainingUnblocked = devices.filter((d) => d.deviceId !== deviceId && !blocked.has(d.deviceId));
      if (devices.length > 0 && remainingUnblocked.length === 0) return;
      blocked.add(deviceId);
    }
    const nextPinned =
      prefs.preferredDeviceId === deviceId && blocked.has(deviceId) ? null : prefs.preferredDeviceId;
    onChange({
      ...prefs,
      preferredDeviceId: nextPinned,
      blockedDeviceIds: Array.from(blocked),
    });
  }

  function toggleApp(appId: UpiAppId) {
    const set = new Set(prefs.enabledAppIds);
    if (set.has(appId)) {
      // Check visible count for the CURRENT platform (not hidden Android-only IDs on iOS!)
      const visibleEnabledCount = availableApps.filter((a) => set.has(a.id)).length;
      if (visibleEnabledCount <= 1) return;
      set.delete(appId);
    } else {
      set.add(appId);
    }
    onChange({ ...prefs, enabledAppIds: Array.from(set) });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="FlipScan settings"
      className="fixed inset-0 z-50 flex flex-col bg-zinc-950 text-zinc-50"
    >
      <header className="safe-top flex items-center justify-between border-b border-zinc-800 px-4 pb-3">
        <h2 className="text-lg font-extrabold text-white">Settings</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-900 text-zinc-100 ring-1 ring-zinc-700 transition active:scale-95"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto flex max-w-md flex-col gap-5 pb-8">
          {/* Default Lens */}
          <section className="flex flex-col gap-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Default Camera
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {(['user', 'environment'] as const).map((facing) => (
                <button
                  key={facing}
                  type="button"
                  onClick={() =>
                    onChange({ ...prefs, preferredFacing: facing, preferredDeviceId: null })
                  }
                  className={`flex h-12 items-center justify-center gap-2 rounded-2xl border text-xs font-bold transition ${
                    prefs.preferredFacing === facing && !prefs.preferredDeviceId
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                  }`}
                >
                  {facing === 'user' ? 'Front (Selfie)' : 'Rear (Back)'}
                </button>
              ))}
            </div>

            {devices.length > 0 && (
              <div className="flex flex-col gap-2 rounded-2xl border border-zinc-800 bg-zinc-900 p-3">
                <p className="text-[11px] font-semibold text-zinc-400">
                  Pin a working lens or mark broken sensors to skip them:
                </p>
                {devices.map((d, idx) => {
                  const isPinned = prefs.preferredDeviceId === d.deviceId;
                  const isBlocked = prefs.blockedDeviceIds.includes(d.deviceId);
                  const isOnlyUnblocked =
                    !isBlocked &&
                    devices.filter((x) => !prefs.blockedDeviceIds.includes(x.deviceId)).length <= 1;
                  return (
                    <div
                      key={d.deviceId || idx}
                      className="flex items-center justify-between gap-2 rounded-xl bg-zinc-950 p-2.5"
                    >
                      <button
                        type="button"
                        disabled={isBlocked}
                        onClick={() => onChange({ ...prefs, preferredDeviceId: d.deviceId })}
                        className="flex min-h-[44px] flex-1 items-center gap-2 text-left text-xs disabled:opacity-40"
                      >
                        <Check
                          className={`h-4 w-4 shrink-0 ${
                            isPinned ? 'text-emerald-400' : 'text-transparent'
                          }`}
                        />
                        <span className="truncate font-medium text-zinc-100">
                          {d.label || `Camera ${idx + 1}`}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isOnlyUnblocked}
                        onClick={() => toggleBlocked(d.deviceId)}
                        className={`flex h-11 items-center gap-1 rounded-xl px-3 text-[11px] font-semibold disabled:opacity-40 ${
                          isBlocked
                            ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
                            : 'bg-zinc-900 text-zinc-400 ring-1 ring-zinc-700'
                        }`}
                      >
                        <Ban className="h-3.5 w-3.5" />
                        {isBlocked ? 'Broken' : 'Skip'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Eyes-Free Feedback */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Eyes-Free Front-Cam Nudge
              </h3>
              <button
                type="button"
                onClick={() => {
                  const res = onTestNudge();
                  if (!prefs.hapticCue) {
                    setNudgeStatus('Loud scanner beep previewed (vibration toggle is off).');
                  } else if (res.vibrated) {
                    setNudgeStatus(
                      `Fired loud beep + ${prefs.hapticStrength === 'max' ? '2.2s MAX' : '1s strong'} vibration!`,
                    );
                  } else {
                    setNudgeStatus(
                      'Loud beep played — browser/OS blocked vibration (iPhone Safari, Battery Saver, or System Haptics off).',
                    );
                  }
                }}
                className="flex h-11 items-center gap-1.5 rounded-xl bg-emerald-500/20 px-3 text-[11px] font-bold text-emerald-200 ring-1 ring-emerald-400/40 transition active:scale-95"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Test Nudge
              </button>
            </div>
            {nudgeStatus && (
              <p role="status" className="rounded-xl bg-zinc-900 px-3 py-2 text-[11px] font-medium text-emerald-200 ring-1 ring-zinc-800">
                {nudgeStatus}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {(['strong', 'max'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => onChange({ ...prefs, hapticStrength: level })}
                  className={`flex h-11 items-center justify-center rounded-2xl border text-xs font-bold ${
                    prefs.hapticStrength === level
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                  }`}
                >
                  {level === 'strong' ? 'Strong Vibrate (1s)' : 'Max Vibrate (2.2s)'}
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-snug text-zinc-400">
              Uses Media Playback audio to bypass iPhone&apos;s mute switch (keep Media Volume up). On Android, turn off Battery Saver if vibration feels weak.
            </p>
            <div className="flex flex-col divide-y divide-zinc-800 rounded-2xl border border-zinc-800 bg-zinc-900">
              {(
                [
                  ['mirrorPreview', 'Mirror camera preview', 'Easier alignment facing QR (visual only)'],
                  ['audioCue', 'Lock confirmation chime', 'Distinct tone for safe / warning / blocked QR'],
                  ['hapticCue', 'Vibrate on lock', 'Android haptic pulse (where supported)'],
                  ['ttsReadout', 'Speak payee / alert (TTS)', 'Reads scanned name or warning aloud eyes-free'],
                ] as const
              ).map(([key, label, sub]) => (
                <label
                  key={key}
                  className="flex min-h-[56px] cursor-pointer items-center justify-between gap-3 px-3.5 py-2"
                >
                  <div>
                    <p className="text-sm font-semibold text-white">{label}</p>
                    <p className="text-[11px] text-zinc-400">{sub}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs[key]}
                    onChange={(e) => onChange({ ...prefs, [key]: e.target.checked })}
                    className="h-5 w-5 accent-emerald-400"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* Cooldown */}
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Duplicate-Scan Guard (RAM Only)
            </h3>
            <div className="grid grid-cols-4 gap-2">
              {COOLDOWN_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChange({ ...prefs, cooldownSeconds: opt.value })}
                  className={`flex h-12 items-center justify-center rounded-2xl border text-xs font-bold ${
                    prefs.cooldownSeconds === opt.value
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </section>

          {/* Visible UPI Apps */}
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              UPI Apps Shown
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {availableApps.map((app) => {
                const enabled = prefs.enabledAppIds.includes(app.id);
                return (
                  <button
                    key={app.id}
                    type="button"
                    aria-pressed={enabled}
                    onClick={() => toggleApp(app.id)}
                    className={`flex h-12 items-center justify-between rounded-2xl border px-3 text-xs font-bold ${
                      enabled
                        ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-500'
                    }`}
                  >
                    <span>{app.label}</span>
                    {enabled && <Check className="h-4 w-4 text-emerald-400" />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Privacy guarantee */}
          <section className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-100">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
              <div className="leading-relaxed">
                <p className="font-bold text-white">Zero History · 100% On-Device</p>
                <p className="text-emerald-200/85">
                  FlipScan never stores scanned UPI IDs, amounts, names, or images, and sends zero data over the internet. Duplicate alerts live only in memory until this tab closes.
                </p>
              </div>
            </div>
          </section>

          <button
            type="button"
            onClick={onReset}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-900 text-xs font-bold text-zinc-200 transition active:scale-95 hover:bg-zinc-800"
          >
            <RotateCcw className="h-4 w-4" />
            Reset All Settings
          </button>
        </div>
      </main>
    </div>
  );
}
