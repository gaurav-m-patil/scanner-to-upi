export type FeedbackTone = 'safe' | 'warn' | 'blocked';

export interface FeedbackEngine {
  unlockAudio(): void;
  playTone(tone: FeedbackTone): void;
  triggerHaptic(tone?: FeedbackTone): void;
  triggerLockNudge(tone: FeedbackTone, opts: { audio: boolean; haptic: boolean; tts: boolean; speech?: string }): void;
  speakPayee(text: string): void;
  dispose(): void;
}

export function createFeedbackEngine(): FeedbackEngine {
  let ctx: AudioContext | null = null;

  function ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(tone: FeedbackTone) {
    const audio = ensureContext();
    if (!audio) return;
    try {
      const now = audio.currentTime;
      // Distinct, unmistakable patterns tuned to cut through outdoor street noise
      const spec =
        tone === 'safe'
          ? { freqs: [880, 1174.66, 1567.98], wave: 'triangle' as OscillatorType, gap: 0.08, dur: 0.14, peak: 0.28 }
          : tone === 'warn'
            ? { freqs: [659.25, 523.25, 659.25], wave: 'triangle' as OscillatorType, gap: 0.11, dur: 0.15, peak: 0.26 }
            : { freqs: [220, 165], wave: 'sawtooth' as OscillatorType, gap: 0.16, dur: 0.2, peak: 0.16 };

      spec.freqs.forEach((freq, idx) => {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        const start = now + idx * spec.gap;
        osc.type = spec.wave;
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(spec.peak, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + spec.dur);
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(start);
        osc.stop(start + spec.dur + 0.02);
      });
    } catch {
      // Ignore audio errors on locked devices
    }
  }

  function triggerHaptic(tone: FeedbackTone = 'safe') {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        if (tone === 'blocked') {
          navigator.vibrate([200, 70, 200, 70, 260]);
        } else if (tone === 'warn') {
          navigator.vibrate([120, 60, 120, 60, 120]);
        } else {
          // Strong eyes-free double-nudge pulse felt clearly through a phone case
          navigator.vibrate([110, 55, 180]);
        }
      }
    } catch {
      // Ignore unsupported browsers
    }
  }

  function speakPayee(text: string) {
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const clean = text.trim().slice(0, 80);
      if (!clean) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.rate = 1.08;
      utter.pitch = 1;
      utter.volume = 0.95;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore TTS failures
    }
  }

  return {
    unlockAudio() {
      ensureContext();
    },
    playTone,
    triggerHaptic,
    triggerLockNudge(tone, opts) {
      if (opts.audio) playTone(tone);
      if (opts.haptic) triggerHaptic(tone);
      if (opts.tts && opts.speech) speakPayee(opts.speech);
    },
    speakPayee,
    dispose() {
      if (ctx) {
        void ctx.close().catch(() => {});
        ctx = null;
      }
    },
  };
}
