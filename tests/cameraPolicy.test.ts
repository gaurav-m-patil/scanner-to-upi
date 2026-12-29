import { describe, expect, it } from 'vitest';
import { classifyCameraError, resolveCameraPlan } from '../src/lib/cameraPolicy';
import { DEFAULT_PREFS } from '../src/lib/preferences';

function fakeDevice(deviceId: string, label: string): MediaDeviceInfo {
  return {
    deviceId,
    label,
    kind: 'videoinput',
    groupId: 'g1',
    toJSON: () => ({}),
  };
}

describe('cameraPolicy', () => {
  it('defaults to front/selfie facingMode when no deviceId is pinned', () => {
    const plan = resolveCameraPlan([], DEFAULT_PREFS);
    expect(plan.facingMode).toBe('user');
    expect(plan.selectedDeviceId).toBeNull();
    expect((plan.constraints.video as MediaTrackConstraints).facingMode).toEqual({ ideal: 'user' });
  });

  it('pins preferredDeviceId when present and not blocked', () => {
    const devices = [fakeDevice('rear-0', 'Back Camera'), fakeDevice('front-1', 'Front Camera')];
    const plan = resolveCameraPlan(devices, { ...DEFAULT_PREFS, preferredDeviceId: 'front-1' });
    expect(plan.selectedDeviceId).toBe('front-1');
    expect((plan.constraints.video as MediaTrackConstraints).deviceId).toEqual({ exact: 'front-1' });
  });

  it('skips blockedDeviceIds and falls back to another working lens', () => {
    const devices = [fakeDevice('rear-0', 'Back Camera'), fakeDevice('front-1', 'Front Camera')];
    const plan = resolveCameraPlan(devices, {
      ...DEFAULT_PREFS,
      preferredDeviceId: 'rear-0',
      blockedDeviceIds: ['rear-0'],
    });
    expect(plan.selectedDeviceId).toBe('front-1');
    expect(plan.usedFallbackFromBlocked).toBe(true);
  });

  it('classifies standard MediaDevices DOMException names cleanly', () => {
    expect(classifyCameraError({ name: 'NotAllowedError' })).toBe('permission_denied');
    expect(classifyCameraError({ name: 'PermissionDeniedError' })).toBe('permission_denied');
    expect(classifyCameraError({ name: 'NotFoundError' })).toBe('not_found');
    expect(classifyCameraError({ name: 'NotReadableError' })).toBe('in_use');
    expect(classifyCameraError({ name: 'OverconstrainedError' })).toBe('overconstrained');
    expect(classifyCameraError(new Error('boom'))).toBe('unknown');
  });
});
