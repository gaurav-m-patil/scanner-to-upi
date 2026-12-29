export interface FeedbackEngine {
  unlockAudio(): void;
  playLockChime(): void;
  triggerHaptic(): void;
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
    playLockChime() {
      const audio = ensureContext();
      if (!audio) return;
      try {
        const now = audio.currentTime;
        const notes = [880, 1318.51]; // Crisp A5 -> E6 double confirmation chime
        notes.forEach((freq, idx) => {
          const osc = audio.createOscillator();
          const gain = audio.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.085);
          gain.gain.setValueAtTime(0.0001, now + idx * 0.085);
          gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.085 + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.14);
          osc.connect(gain);
          gain.connect(audio.destination);
          osc.start(now + idx * 0.085);
          osc.stop(now + idx * 0.085 + 0.16);
        });
      } catch {
        // Ignore audio errors on locked devices
      }
    },
    triggerHaptic() {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([55, 35, 110]);
        }
      } catch {
        // Ignore unsupported browsers
      }
    },
    speakPayee(text: string) {
      try {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
        const clean = text.trim().slice(0, 60);
        if (!clean) return;
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(`Scanned ${clean}`);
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
