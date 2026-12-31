import { describe, expect, it, vi } from 'vitest';
import { buildScannerBeepWav, createFeedbackEngine, getHapticPattern } from '../src/lib/feedback';

function totalMs(pattern: number[]): number {
  return pattern.reduce((sum, n) => sum + n, 0);
}

describe('feedback', () => {
  it('uses unmistakable >= 2s heavy triple-pulse haptic pattern at max default and >= 1s at strong', () => {
    const strong = getHapticPattern('safe', 'strong');
    const max = getHapticPattern('safe', 'max');
    expect(totalMs(strong)).toBeGreaterThanOrEqual(1000);
    expect(totalMs(max)).toBeGreaterThanOrEqual(2100);
    expect(totalMs(max)).toBeGreaterThan(totalMs(strong));
    expect(getHapticPattern('blocked', 'max')[0]).toBeGreaterThanOrEqual(500);
  });

  it('builds valid 16-bit mono RIFF/WAVE PCM scanner-beep WAV offline with loud peak amplitude', () => {
    const wav = buildScannerBeepWav('safe');
    expect(wav.byteLength).toBeGreaterThan(44 + 8000);
    const header = String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!);
    const wave = String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!);
    expect(header).toBe('RIFF');
    expect(wave).toBe('WAVE');

    // Verify peak PCM amplitude reaches >= 85% full scale (-1.4 dBFS)
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    let peak = 0;
    for (let offset = 44; offset + 1 < wav.byteLength; offset += 2) {
      const sample = Math.abs(view.getInt16(offset, true));
      if (sample > peak) peak = sample;
    }
    expect(peak).toBeGreaterThan(28_000);
  });

  it('reports vibrated boolean accurately and stops active vibration via cancelNudge', () => {
    const vibrate = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    const fb = createFeedbackEngine();
    const res = fb.triggerLockNudge('safe', {
      audio: false,
      haptic: true,
      strength: 'max',
      tts: false,
    });
    expect(res.vibrated).toBe(true);
    expect(vibrate).toHaveBeenCalledWith(getHapticPattern('safe', 'max'));

    fb.cancelNudge();
    expect(vibrate).toHaveBeenLastCalledWith(0);

    vibrate.mockReturnValue(false);
    expect(fb.triggerHaptic('safe', 'max')).toBe(false);
    fb.dispose();
  });
});
