import { describe, expect, it, vi } from 'vitest';
import { createFeedbackEngine, getHapticPattern } from '../src/lib/feedback';

function totalMs(pattern: number[]): number {
  return pattern.reduce((sum, n) => sum + n, 0);
}

describe('feedback', () => {
  it('uses unmistakable >= 1s triple-thump haptic patterns for strong and max strength', () => {
    const strong = getHapticPattern('safe', 'strong');
    const max = getHapticPattern('safe', 'max');
    expect(totalMs(strong)).toBeGreaterThanOrEqual(1000);
    expect(totalMs(max)).toBeGreaterThan(totalMs(strong));
    expect(strong.length).toBeGreaterThanOrEqual(5);
    expect(getHapticPattern('blocked', 'strong')[0]).toBeGreaterThanOrEqual(300);
  });

  it('reports vibrated boolean accurately from navigator.vibrate', () => {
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

    vibrate.mockReturnValue(false);
    expect(fb.triggerHaptic('safe', 'strong')).toBe(false);
    fb.dispose();
  });
});
