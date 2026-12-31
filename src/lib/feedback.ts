import type { HapticStrength } from '../types/flipscan';

export type FeedbackTone = 'safe' | 'warn' | 'blocked';

export interface FeedbackEngine {
  unlockAudio(): void;
  fireArmTick(): boolean;
  playTone(tone: FeedbackTone): boolean;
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
  ): { vibrated: boolean; sounded: boolean };
  cancelNudge(): void;
  speakPayee(text: string): void;
  dispose(): void;
}

/**
 * Unmistakable vibration patterns tuned for thick phone cases & outdoor walking.
 * Android Chrome executes navigator.vibrate() on Vibrate/Silent modes once the page
 * has sticky user activation (unless OS Battery Saver / DND / system haptics block it).
 */
export function getHapticPattern(
  tone: FeedbackTone,
  strength: HapticStrength = 'max',
): number[] {
  const max = strength === 'max';
  if (tone === 'blocked') {
    return max ? [550, 100, 550, 100, 750] : [350, 90, 350, 90, 450];
  }
  if (tone === 'warn') {
    return max ? [400, 90, 400, 90, 400, 90, 500] : [200, 80, 200, 80, 200, 80, 280];
  }
  // Safe lock: heavy 2.18s triple-pulse rumble at Max (default), 1.06s at Strong
  return max ? [600, 90, 600, 90, 800] : [260, 80, 260, 80, 380];
}

interface BeepSegment {
  freq: number;
  durMs: number;
  gapMs: number;
  harmonics: number;
}

function getToneSegments(tone: FeedbackTone): BeepSegment[] {
  // 1800–3000 Hz hits the human ear's peak sensitivity band (cuts through traffic / street chatter)
  if (tone === 'safe') {
    return [
      { freq: 1850, durMs: 115, gapMs: 55, harmonics: 0.35 },
      { freq: 2450, durMs: 115, gapMs: 55, harmonics: 0.35 },
      { freq: 3000, durMs: 190, gapMs: 0, harmonics: 0.3 },
    ];
  }
  if (tone === 'warn') {
    return [
      { freq: 1550, durMs: 130, gapMs: 65, harmonics: 0.45 },
      { freq: 1050, durMs: 130, gapMs: 65, harmonics: 0.45 },
      { freq: 1550, durMs: 130, gapMs: 65, harmonics: 0.45 },
      { freq: 1050, durMs: 190, gapMs: 0, harmonics: 0.45 },
    ];
  }
  return [
    { freq: 520, durMs: 220, gapMs: 80, harmonics: 0.65 },
    { freq: 340, durMs: 320, gapMs: 0, harmonics: 0.65 },
  ];
}

/**
 * Generates a normalized 16-bit mono PCM WAV (~0.94 peak = -0.5 dBFS) completely offline.
 * Playing via HTMLAudioElement + audioSession="playback" bypasses iOS Safari's hardware
 * Silent/Mute switch on iOS 17+ (routes to Media Playback channel instead of Ambient).
 */
export function buildScannerBeepWav(tone: FeedbackTone, sampleRate = 22050): Uint8Array {
  const segments = getToneSegments(tone);
  const totalMs = segments.reduce((sum, s) => sum + s.durMs + s.gapMs, 0);
  const numSamples = Math.max(1, Math.round((totalMs / 1000) * sampleRate));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let cursor = 0;
  for (const seg of segments) {
    const segSamples = Math.round((seg.durMs / 1000) * sampleRate);
    const gapSamples = Math.round((seg.gapMs / 1000) * sampleRate);
    const attack = Math.max(1, Math.round(sampleRate * 0.004));
    const release = Math.max(1, Math.round(sampleRate * 0.012));

    for (let i = 0; i < segSamples && cursor < numSamples; i++, cursor++) {
      const t = i / sampleRate;
      const fundamental = Math.sin(2 * Math.PI * seg.freq * t);
      const oddHarmonic = Math.sin(2 * Math.PI * seg.freq * 3 * t) / 3;
      const raw = fundamental + seg.harmonics * oddHarmonic;
      // Normalized soft-clip drive hits true -0.5 dBFS loudness (>92% full scale) with crisp harmonic punch
      const shaped = Math.tanh(raw * 2.2) / Math.tanh(2.2);
      const env =
        i < attack ? i / attack : i > segSamples - release ? (segSamples - i) / release : 1;
      const sample = Math.max(-1, Math.min(1, shaped * env * 0.95));
      view.setInt16(44 + cursor * 2, Math.round(sample * 32767), true);
    }

    cursor = Math.min(numSamples, cursor + gapSamples);
  }

  return new Uint8Array(buffer);
}

function buildTinySilentWav(): Uint8Array {
  // Minimal 1-sample silent WAV used to unlock HTMLAudioElement playback inside a user gesture
  const buffer = new ArrayBuffer(46);
  const view = new DataView(buffer);
  const writeAscii = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 38, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, 2, true);
  view.setInt16(44, 0, true);
  return new Uint8Array(buffer);
}

function forcePlaybackAudioSession() {
  try {
    if (typeof navigator !== 'undefined' && 'audioSession' in navigator) {
      const session = (navigator as Navigator & { audioSession?: { type?: string } }).audioSession;
      if (session) session.type = 'playback';
    }
  } catch {
    // Ignore unsupported browsers
  }
}

export function createFeedbackEngine(): FeedbackEngine {
  let ctx: AudioContext | null = null;
  let audioEl: HTMLAudioElement | null = null;
  let silentUrl: string | null = null;
  const toneUrls = new Map<FeedbackTone, string>();

  function getToneUrl(tone: FeedbackTone): string | null {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
    const cached = toneUrls.get(tone);
    if (cached) return cached;
    try {
      const bytes = buildScannerBeepWav(tone);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const url = URL.createObjectURL(new Blob([copy], { type: 'audio/wav' }));
      toneUrls.set(tone, url);
      return url;
    } catch {
      return null;
    }
  }

  function ensureAudioElement(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    if (!audioEl) {
      try {
        audioEl = new Audio();
        audioEl.preload = 'auto';
        audioEl.volume = 1;
      } catch {
        return null;
      }
    }
    return audioEl;
  }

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

  function playWebAudioFallback(tone: FeedbackTone): boolean {
    const audio = ensureContext();
    if (!audio) return false;
    try {
      const now = audio.currentTime;
      const compressor = audio.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-6, now);
      compressor.knee.setValueAtTime(6, now);
      compressor.ratio.setValueAtTime(8, now);
      compressor.connect(audio.destination);

      let offset = 0;
      for (const seg of getToneSegments(tone)) {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        const start = now + offset;
        const dur = seg.durMs / 1000;
        osc.type = tone === 'safe' ? 'square' : 'sawtooth';
        osc.frequency.setValueAtTime(seg.freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.92, start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(gain);
        gain.connect(compressor);
        osc.start(start);
        osc.stop(start + dur + 0.02);
        offset += (seg.durMs + seg.gapMs) / 1000;
      }
      return true;
    } catch {
      return false;
    }
  }

  function playTone(tone: FeedbackTone): boolean {
    forcePlaybackAudioSession();
    const el = ensureAudioElement();
    const url = getToneUrl(tone);
    if (el && url) {
      try {
        el.pause();
        el.src = url;
        el.currentTime = 0;
        el.volume = 1;
        const p = el.play();
        if (p && typeof p.catch === 'function') {
          void p.catch(() => {
            playWebAudioFallback(tone);
          });
        }
        return true;
      } catch {
        // Fall through to Web Audio synthesizer
      }
    }
    return playWebAudioFallback(tone);
  }

  function triggerHaptic(tone: FeedbackTone = 'safe', strength: HapticStrength = 'max'): boolean {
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
        return navigator.vibrate(45);
      }
      return false;
    } catch {
      return false;
    }
  }

  function cancelNudge() {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(0);
      }
    } catch {
      // Ignore
    }
    if (audioEl) {
      try {
        audioEl.pause();
      } catch {
        // Ignore
      }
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
      utter.volume = 1;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore TTS failures
    }
  }

  return {
    unlockAudio() {
      forcePlaybackAudioSession();
      ensureContext();
      // Unlock HTMLAudioElement with a 1-sample silent WAV inside user gesture so later async QR lock plays aloud
      const el = ensureAudioElement();
      if (el && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          if (!silentUrl) {
            const bytes = buildTinySilentWav();
            const copy = new Uint8Array(bytes.byteLength);
            copy.set(bytes);
            silentUrl = URL.createObjectURL(new Blob([copy], { type: 'audio/wav' }));
          }
          el.src = silentUrl;
          const p = el.play();
          if (p && typeof p.then === 'function') {
            void p.then(() => el.pause()).catch(() => {});
          }
        } catch {
          // Ignore
        }
      }
    },
    fireArmTick,
    playTone,
    triggerHaptic,
    triggerLockNudge(tone, opts) {
      const sounded = opts.audio ? playTone(tone) : false;
      const vibrated = opts.haptic ? triggerHaptic(tone, opts.strength ?? 'max') : false;
      if (opts.tts && opts.speech) speakPayee(opts.speech);
      return { vibrated, sounded };
    },
    cancelNudge,
    speakPayee,
    dispose() {
      cancelNudge();
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        for (const [, url] of toneUrls) {
          URL.revokeObjectURL(url);
        }
        toneUrls.clear();
        if (silentUrl) {
          URL.revokeObjectURL(silentUrl);
          silentUrl = null;
        }
      }
      if (ctx) {
        void ctx.close().catch(() => {});
        ctx = null;
      }
      audioEl = null;
    },
  };
}
