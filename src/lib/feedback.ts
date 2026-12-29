export type FeedbackTone = 'safe' | 'warn' | 'blocked';

export interface FeedbackEngine {
  unlockAudio(): void;
  playTone(tone: FeedbackTone): void;
  triggerHaptic(tone?: FeedbackTone): void;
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

  return {
    unlockAudio() {
      ensureContext();
    },
    playTone(tone) {
      const audio = ensureContext();
      if (!audio) return;
      try {
        const now = audio.currentTime;
        const spec =
          tone === 'safe'
            ? { freqs: [880, 1318.51], wave: 'sine' as OscillatorType, gap: 0.085, dur: 0.14 }
            : tone === 'warn'
              ? { freqs: [659.25, 587.33], wave: 'triangle' as OscillatorType, gap: 0.12, dur: 0.16 }
              : { freqs: [220, 185], wave: 'sawtooth' as OscillatorType, gap: 0.14, dur: 0.18 };

        spec.freqs.forEach((freq, idx) => {
          const osc = audio.createOscillator();
          const gain = audio.createGain();
          const start = now + idx * spec.gap;
          osc.type = spec.wave;
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.exponentialRampToValueAtTime(tone === 'blocked' ? 0.12 : 0.18, start + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + spec.dur);
          osc.connect(gain);
          gain.connect(audio.destination);
          osc.start(start);
          osc.stop(start + spec.dur + 0.02);
        });
      } catch {
        // Ignore audio errors on locked devices
      }
    },
    triggerHaptic(tone = 'safe') {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          if (tone === 'blocked') {
            navigator.vibrate([160, 80, 160, 80, 220]);
          } else if (tone === 'warn') {
            navigator.vibrate([90, 60, 90]);
          } else {
            navigator.vibrate([55, 35, 110]);
          }
        }
      } catch {
        // Ignore unsupported browsers
      }
    },
    speakPayee(text: string) {
      try {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
        const clean = text.trim().slice(0, 80);
        if (!clean) return;
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(clean);
        utter.rate = 1.08;
        utter.pitch = 1;
        utter.volume = 0.9;
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore TTS failures
      }
    },
    dispose() {
      if (ctx) {
        void ctx.close().catch(() => {});
        ctx = null;
      }
    },
  };
}
