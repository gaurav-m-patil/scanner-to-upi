import type { HapticStrength } from '../types/flipscan';

export type FeedbackTone = 'safe' | 'warn' | 'blocked';

export interface FeedbackEngine {
  unlockAudio(): void;
  fireArmTick(): boolean;
  playTone(tone: FeedbackTone): void;
  triggerHaptic(tone?: FeedbackTone, strength?: HapticStrength): boolean;
  triggerLockNudge(
    tone: FeedbackTone,
    opts: {
      audio: boolean;
      haptic: boolean;
      strength?: HapticStrength;
      tts: boolean;
      speech?: string;
    },
  ): { vibrated: boolean };
  speakPayee(text: string): void;
  dispose(): void;
}

export function getHapticPattern(
  tone: FeedbackTone,
  strength: HapticStrength = 'strong',
): number[] {
  const max = strength === 'max';
  if (tone === 'blocked') {
    return max ? [420, 90, 420, 90, 540] : [350, 90, 350, 90, 450];
  }
  if (tone === 'warn') {
    return max ? [240, 80, 240, 80, 240, 80, 340] : [180, 70, 180, 70, 180, 70, 260];
  }
  // Safe lock: bold triple-thump clearly felt through a thick case / walking hand grip (~1.06s strong, ~1.46s max)
  return max ? [380, 90, 380, 90, 520] : [260, 80, 260, 80, 380];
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
      const spec =
        tone === 'safe'
          ? { freqs: [880, 1174.66, 1567.98], wave: 'triangle' as OscillatorType, gap: 0.085, dur: 0.16, peak: 0.3 }
          : tone === 'warn'
            ? { freqs: [659.25, 523.25, 659.25], wave: 'triangle' as OscillatorType, gap: 0.11, dur: 0.16, peak: 0.28 }
            : { freqs: [220, 165], wave: 'sawtooth' as OscillatorType, gap: 0.16, dur: 0.22, peak: 0.18 };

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

  function triggerHaptic(tone: FeedbackTone = 'safe', strength: HapticStrength = 'strong'): boolean {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        return navigator.vibrate(getHapticPattern(tone, strength));
      }
      return false;
    } catch {
      return false;
    }
  }

  function fireArmTick(): boolean {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        return navigator.vibrate(35);
      }
      return false;
    } catch {
      return false;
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
    fireArmTick,
    playTone,
    triggerHaptic,
    triggerLockNudge(tone, opts) {
      if (opts.audio) playTone(tone);
      const vibrated = opts.haptic ? triggerHaptic(tone, opts.strength ?? 'strong') : false;
      if (opts.tts && opts.speech) speakPayee(opts.speech);
      return { vibrated };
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
