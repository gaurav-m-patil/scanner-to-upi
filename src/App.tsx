import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { FallbackScreen } from './components/FallbackScreen';
import { MultiQrPicker } from './components/MultiQrPicker';
import { PayeeSheet } from './components/PayeeSheet';
import { SettingsSheet } from './components/SettingsSheet';
import { SwUpdateToast } from './components/SwUpdateToast';
import { ThreatGate } from './components/ThreatGate';
import { Viewfinder } from './components/Viewfinder';
import { getNextDeviceId } from './lib/cameraPolicy';
import { detectCapabilities } from './lib/capabilities';
import { buildCooldownKey, createCooldownGuard } from './lib/cooldown';
import { createFeedbackEngine, type FeedbackTone } from './lib/feedback';
import { loadPreferences, resetPreferences, savePreferences } from './lib/preferences';
import { parseQrPayload } from './lib/upiParser';
import { createCameraController } from './scanner/cameraController';
import { createHybridDecoder } from './scanner/hybridDecoder';
import { initialScannerState, scannerReducer } from './state/scannerMachine';
import type { DetectedQr, FlipScanPrefs, UpiAppId } from './types/flipscan';

interface AppProps {
  swUpdateReady?: boolean;
  onApplySwUpdate?: () => void;
  onDismissSwUpdate?: () => void;
}

export function App({ swUpdateReady = false, onApplySwUpdate, onDismissSwUpdate }: AppProps) {
  const [state, dispatch] = useReducer(scannerReducer, initialScannerState);
  const [prefs, setPrefs] = useState<FlipScanPrefs>(() => loadPreferences());
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [camRestartSeq, setCamRestartSeq] = useState(0);
  const [flashKey, setFlashKey] = useState(0);
  const [nudgeArmed, setNudgeArmed] = useState(() => {
    if (typeof navigator === 'undefined') return false;
    const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
    return Boolean(ua?.hasBeenActive);
  });

  const caps = useMemo(() => detectCapabilities(), []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureInputRef = useRef<HTMLInputElement | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const lensDirtyRef = useRef(false);

  const cooldownRef = useRef(createCooldownGuard());
  const feedbackRef = useRef<ReturnType<typeof createFeedbackEngine> | null>(null);
  const decoderRef = useRef<ReturnType<typeof createHybridDecoder> | null>(null);
  const controllerRef = useRef<ReturnType<typeof createCameraController> | null>(null);

  const updatePrefs = useCallback((next: FlipScanPrefs) => {
    setPrefs(next);
    prefsRef.current = next;
    savePreferences(next);
  }, []);

  // Pure cooldown check/record executed OUTSIDE the reducer (StrictMode-safe!)
  const checkAndRecordCooldown = useCallback((vpa: string, amount: string | null): number | null => {
    const ttlMs = prefsRef.current.cooldownSeconds * 1000;
    const key = buildCooldownKey(vpa, amount);
    const now = Date.now();
    const prior = cooldownRef.current.check(key, now, ttlMs);
    cooldownRef.current.record(key, now);
    return prior;
  }, []);

  const handleDecodedBatch = useCallback(
    (qrs: DetectedQr[], snapshot: Blob | null) => {
      const items = qrs.map((q) => ({
        rawValue: q.rawValue,
        bbox: q.bbox,
        pass: q.pass,
        parsed: parseQrPayload(q.rawValue),
      }));

      // Differentiate eyes-free tone/haptics/TTS by risk outcome
      const upiPayItems = items.filter((i) => i.parsed.status === 'safe' || i.parsed.status === 'warn');
      const distinctVpas = new Set(
        upiPayItems.map((i) => (i.parsed.status === 'safe' || i.parsed.status === 'warn' ? i.parsed.vpa.toLowerCase() : '')),
      );
      const chosen =
        upiPayItems[0] ??
        items.find((i) => i.parsed.status === 'warn_mandate') ??
        items[0];

      let cooldownHitAt: number | null = null;
      let tone: FeedbackTone = 'blocked';
      let speechMsg = 'Unsafe QR code blocked.';

      if (distinctVpas.size > 1) {
        tone = 'warn';
        speechMsg = `Multiple UPI QRs detected. Check screen to choose.`;
      } else if (chosen && (chosen.parsed.status === 'safe' || chosen.parsed.status === 'warn')) {
        cooldownHitAt = checkAndRecordCooldown(chosen.parsed.vpa, chosen.parsed.amount);
        tone = chosen.parsed.status === 'safe' && cooldownHitAt === null ? 'safe' : 'warn';
        const name = chosen.parsed.payeeName ?? chosen.parsed.vpa;
        const amtText = chosen.parsed.amount
          ? ` for ${chosen.parsed.currency === 'INR' ? 'rupees ' : `${chosen.parsed.currency} `}${chosen.parsed.amount}`
          : '';
        speechMsg =
          cooldownHitAt !== null
            ? `Duplicate scan: ${name}${amtText}`
            : chosen.parsed.status === 'warn'
              ? `Caution: ${name}${amtText}. Check warnings on screen.`
              : `Scanned ${name}${amtText}`;
      } else if (chosen?.parsed.status === 'warn_mandate') {
        tone = 'warn';
        speechMsg = 'Warning: recurring AutoPay mandate, not a one-time payment.';
      }

      const fb = feedbackRef.current;
      if (fb && items.length > 0) {
        fb.triggerLockNudge(tone, {
          audio: prefsRef.current.audioCue,
          haptic: prefsRef.current.hapticCue,
          strength: prefsRef.current.hapticStrength,
          tts: prefsRef.current.ttsReadout,
          speech: speechMsg,
        });
        setFlashKey((k) => k + 1);
      }

      dispatch({
        type: 'QR_BATCH_DECODED',
        items,
        snapshot,
        cooldownHitAt,
      });
    },
    [checkAndRecordCooldown],
  );

  // Initialize singletons once
  useEffect(() => {
    const fb = createFeedbackEngine();
    const decoder = createHybridDecoder();
    const controller = createCameraController(decoder, {
      onLive({ deviceId, torchAvailable, devices: freshDevices, playBlocked }) {
        setDevices(freshDevices);
        dispatch({ type: 'CAM_LIVE', deviceId, torchAvailable, playBlocked });
      },
      onError(code, message) {
        dispatch({ type: 'CAM_ERROR', code, message });
      },
      onQrBatch(qrs, snapshot) {
        handleDecodedBatch(qrs, snapshot);
      },
      onTransientNotice(message) {
        dispatch({ type: 'TRANSIENT_NOTICE', message });
      },
    });
    feedbackRef.current = fb;
    decoderRef.current = decoder;
    controllerRef.current = controller;

    // Unlock AudioContext + Chrome sticky user-activation for navigator.vibrate() on first touch/click (once only)
    let armedOnce = false;
    const unlock = () => {
      if (armedOnce) return;
      armedOnce = true;
      fb.unlockAudio();
      if (prefsRef.current.hapticCue) fb.fireArmTick();
      setNudgeArmed(true);
    };
    window.addEventListener('touchend', unlock, { passive: true });
    window.addEventListener('click', unlock, { passive: true });

    if (caps.isInAppWebView) {
      dispatch({ type: 'INIT_WEBVIEW' });
    } else if (!caps.hasGetUserMedia || !caps.isSecureContext) {
      dispatch({
        type: 'CAM_ERROR',
        code: 'unsupported',
        message: 'Live camera requires HTTPS in Chrome or Safari. You can still import a QR screenshot below.',
      });
    } else {
      dispatch({ type: 'INIT_REQUEST_CAM' });
    }

    return () => {
      window.removeEventListener('touchend', unlock);
      window.removeEventListener('click', unlock);
      controller.stop();
      decoder.dispose();
      fb.dispose();
      controllerRef.current = null;
      decoderRef.current = null;
      feedbackRef.current = null;
    };
  }, [caps.hasGetUserMedia, caps.isInAppWebView, caps.isSecureContext, handleDecodedBatch]);

  // Drive camera lifecycle strictly from state machine + explicit restart signal
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (state.status === 'REQUESTING_CAM' && videoRef.current) {
      void controller.start(videoRef.current, prefsRef.current);
    } else if (state.status !== 'SCANNING' && state.status !== 'REQUESTING_CAM') {
      controller.stop();
    }
  }, [state.status, camRestartSeq]);

  // Pause camera on tab hide / iOS pagehide; resume cleanly on return / bfcache pageshow
  useEffect(() => {
    const onHide = () => {
      controllerRef.current?.stop();
      dispatch({ type: 'TAB_HIDDEN' });
    };
    const onShow = () => {
      dispatch({ type: 'TAB_VISIBLE' });
    };
    const onVisibility = () => {
      if (document.hidden) onHide();
      else onShow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
    };
  }, []);

  const decodeFile = useCallback(
    async (file: File | Blob) => {
      const decoder = decoderRef.current;
      if (!decoder) return;
      setSettingsOpen(false);
      controllerRef.current?.stop();
      dispatch({ type: 'START_IMAGE_DECODE' });
      try {
        const { qrs, snapshot } = await decoder.decodeImageFile(file);
        if (qrs.length === 0) {
          dispatch({
            type: 'IMAGE_DECODE_EMPTY',
            message: 'No QR code found in that image. Try cropping closer or checking brightness.',
          });
          return;
        }
        handleDecodedBatch(qrs, snapshot);
      } catch {
        dispatch({
          type: 'IMAGE_DECODE_EMPTY',
          message: 'Could not read that image file. Try a clear PNG or JPEG screenshot.',
        });
      }
    },
    [handleDecodedBatch],
  );

  // Global clipboard image paste support (Ctrl+V / paste screenshot)
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void decodeFile(file);
            return;
          }
        }
      }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [decodeFile]);

  const handleSwitchLens = useCallback(() => {
    const usableDevices = devices.filter((d) => !prefs.blockedDeviceIds.includes(d.deviceId));
    if (usableDevices.length > 1) {
      const nextId = getNextDeviceId(devices, state.activeDeviceId, prefs.blockedDeviceIds);
      const nextDevice = devices.find((d) => d.deviceId === nextId);
      const looksFront = Boolean(nextDevice && /front|user|selfie|facetime/i.test(nextDevice.label));
      const looksRear = Boolean(nextDevice && /back|rear|environment/i.test(nextDevice.label));
      const nextFacing = looksRear ? 'environment' : looksFront ? 'user' : prefs.preferredFacing;
      updatePrefs({
        ...prefs,
        preferredDeviceId: nextId,
        preferredFacing: nextFacing,
        mirrorPreview: looksFront ? true : looksRear ? false : prefs.mirrorPreview,
      });
    } else {
      const nextFacing = prefs.preferredFacing === 'user' ? 'environment' : 'user';
      updatePrefs({
        ...prefs,
        preferredDeviceId: null,
        preferredFacing: nextFacing,
        mirrorPreview: nextFacing === 'user',
      });
    }
    dispatch({ type: 'REQUEST_CAM' });
    setCamRestartSeq((n) => n + 1);
  }, [devices, prefs, state.activeDeviceId, updatePrefs]);

  const handleToggleLight = useCallback(() => {
    if (state.torchAvailable) {
      const next = !state.torchOn;
      void controllerRef.current?.setTorch(next).then((ok) => {
        if (ok) dispatch({ type: 'TOGGLE_TORCH', on: next });
        else dispatch({ type: 'TOGGLE_FILL_LIGHT', on: !state.fillLightOn });
      });
    } else {
      dispatch({ type: 'TOGGLE_FILL_LIGHT', on: !state.fillLightOn });
    }
  }, [state.fillLightOn, state.torchAvailable, state.torchOn]);

  const handlePrefsChange = useCallback(
    (next: FlipScanPrefs) => {
      const lensChanged =
        next.preferredDeviceId !== prefs.preferredDeviceId ||
        next.preferredFacing !== prefs.preferredFacing ||
        next.blockedDeviceIds.join('|') !== prefs.blockedDeviceIds.join('|');
      if (lensChanged) lensDirtyRef.current = true;
      updatePrefs(next);
    },
    [prefs, updatePrefs],
  );

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
    if (lensDirtyRef.current) {
      lensDirtyRef.current = false;
      if (state.status === 'SCANNING' || state.status === 'REQUESTING_CAM' || state.status === 'FALLBACK_NO_CAM') {
        dispatch({ type: 'REQUEST_CAM' });
        setCamRestartSeq((n) => n + 1);
      }
    }
  }, [state.status]);

  const handleResetSettings = useCallback(() => {
    lensDirtyRef.current = true;
    cooldownRef.current.clear();
    updatePrefs(resetPreferences());
  }, [updatePrefs]);

  const handlePickCandidate = useCallback(
    (id: string) => {
      const picked = state.candidates.find((c) => c.id === id);
      const hit = picked ? checkAndRecordCooldown(picked.parsed.vpa, picked.parsed.amount) : null;
      dispatch({ type: 'PICK_CANDIDATE', candidateId: id, cooldownHitAt: hit });
    },
    [checkAndRecordCooldown, state.candidates],
  );

  const handleAppLaunched = useCallback((method: 'intent' | 'copy' | 'share_qr', appId: UpiAppId | null) => {
    dispatch({ type: 'APP_LAUNCHED', method, appId });
  }, []);

  const showSwToast =
    swUpdateReady &&
    (state.status === 'SCANNING' || state.status === 'PERMISSION_PRIMER' || state.status === 'FALLBACK_NO_CAM');

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-zinc-950">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="Import QR image"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void decodeFile(f);
        }}
      />
      <input
        ref={captureInputRef}
        type="file"
        accept="image/*"
        capture={prefs.preferredFacing}
        className="hidden"
        aria-label="Take QR photo"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void decodeFile(f);
        }}
      />

      {showSwToast && onApplySwUpdate && onDismissSwUpdate && (
        <SwUpdateToast onUpdate={onApplySwUpdate} onDismiss={onDismissSwUpdate} />
      )}

      {/* Full-screen visual confirmation pulse visible even in peripheral vision when screen faces QR */}
      {flashKey > 0 && state.lockFlashTone && (
        <div
          key={flashKey}
          aria-hidden="true"
          data-testid="lock-flash-overlay"
          className={`lock-flash pointer-events-none fixed inset-0 z-50 border-[14px] ${
            state.lockFlashTone === 'safe'
              ? 'border-emerald-400 bg-emerald-400/20'
              : state.lockFlashTone === 'warn'
                ? 'border-amber-400 bg-amber-400/20'
                : 'border-rose-500 bg-rose-500/25'
          }`}
        />
      )}

      {(state.status === 'BOOTING' ||
        state.status === 'REQUESTING_CAM' ||
        state.status === 'SCANNING' ||
        state.status === 'PAUSED_HIDDEN') && (
        <Viewfinder
          videoRef={videoRef}
          isLive={state.status === 'SCANNING'}
          isRequesting={state.status === 'REQUESTING_CAM' || state.status === 'BOOTING'}
          playBlocked={state.playBlocked}
          nudgeArmed={nudgeArmed}
          transientNotice={state.transientNotice}
          prefs={prefs}
          torchAvailable={state.torchAvailable}
          torchOn={state.torchOn}
          fillLightOn={state.fillLightOn}
          hasMultipleLenses={devices.filter((d) => !prefs.blockedDeviceIds.includes(d.deviceId)).length > 1}
          onArmNudge={() => {
            feedbackRef.current?.unlockAudio();
            if (prefsRef.current.hapticCue) feedbackRef.current?.fireArmTick();
            setNudgeArmed(true);
          }}
          onResumePlay={() => {
            void controllerRef.current?.resumePlayback().then((ok) => {
              if (ok) dispatch({ type: 'CAM_PLAY_RESUMED' });
            });
          }}
          onToggleMirror={() => updatePrefs({ ...prefs, mirrorPreview: !prefs.mirrorPreview })}
          onToggleAudio={() => updatePrefs({ ...prefs, audioCue: !prefs.audioCue })}
          onToggleLight={handleToggleLight}
          onSwitchLens={handleSwitchLens}
          onPickImage={() => fileInputRef.current?.click()}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {(state.status === 'WEBVIEW_BLOCKED' ||
        state.status === 'PERMISSION_PRIMER' ||
        state.status === 'FALLBACK_NO_CAM' ||
        state.status === 'DECODING_IMAGE') && (
        <FallbackScreen
          status={state.status}
          caps={caps}
          errorCode={state.errorCode}
          errorMessage={state.errorMessage}
          onEnableCamera={() => {
            dispatch({ type: 'REQUEST_CAM' });
            setCamRestartSeq((n) => n + 1);
          }}
          onPickImage={() => fileInputRef.current?.click()}
          onCapturePhoto={() => captureInputRef.current?.click()}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {state.status === 'MULTI_QR_PICK' && (
        <MultiQrPicker
          candidates={state.candidates}
          onPick={handlePickCandidate}
          onScanNext={() => dispatch({ type: 'DISMISS_TO_SCAN' })}
        />
      )}

      {state.status === 'LOCKED_READY' &&
        state.parsed &&
        (state.parsed.status === 'safe' || state.parsed.status === 'warn') && (
          <div className="h-dvh w-full" onPointerDown={() => feedbackRef.current?.cancelNudge()}>
            <PayeeSheet
              parsed={state.parsed}
              snapshot={state.snapshot}
              bbox={state.bbox}
              matchedPass={state.matchedPass}
              caps={caps}
              prefs={prefs}
              cooldownHitAt={state.cooldownHitAt}
              returnRecovery={state.returnRecovery}
              onAppLaunched={handleAppLaunched}
              onDismissCooldown={() => dispatch({ type: 'DISMISS_COOLDOWN' })}
              onScanNext={() => dispatch({ type: 'DISMISS_TO_SCAN' })}
            />
          </div>
        )}

      {(state.status === 'REJECTED_BLOCKED' || state.status === 'WARNING_GATE') &&
        state.parsed &&
        (state.parsed.status === 'blocked' || state.parsed.status === 'warn_mandate') && (
          <div className="h-dvh w-full" onPointerDown={() => feedbackRef.current?.cancelNudge()}>
            <ThreatGate
              parsed={state.parsed}
              caps={caps}
              mandateAcknowledged={state.mandateAcknowledged}
              onAckMandate={() => dispatch({ type: 'ACK_MANDATE' })}
              onScanNext={() => dispatch({ type: 'DISMISS_TO_SCAN' })}
            />
          </div>
        )}

      {settingsOpen && (
        <SettingsSheet
          prefs={prefs}
          caps={caps}
          devices={devices}
          onChange={handlePrefsChange}
          onTestNudge={() => {
            feedbackRef.current?.unlockAudio();
            setNudgeArmed(true);
            return (
              feedbackRef.current?.triggerLockNudge('safe', {
                audio: prefsRef.current.audioCue,
                haptic: prefsRef.current.hapticCue,
                strength: prefsRef.current.hapticStrength,
                tts: prefsRef.current.ttsReadout,
                speech: 'FlipScan loud nudge ready',
              }) ?? { vibrated: false, sounded: false }
            );
          }}
          onReset={handleResetSettings}
          onClose={handleCloseSettings}
        />
      )}
    </div>
  );
}
