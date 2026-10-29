import { describe, expect, it } from 'vitest';
import { DeviceRegistered, RegisterDeviceBody, isPushTokenValid } from '../src/devices.js';

describe('device schemas', () => {
  it('accepts an expo token only for transport expo and an fcm token only for transport fcm', () => {
    expect(isPushTokenValid('expo', 'ExponentPushToken[abc_-1]')).toBe(true);
    expect(isPushTokenValid('fcm', 'ExponentPushToken[abc_-1]')).toBe(false);
    expect(isPushTokenValid('fcm', 'c'.repeat(40) + ':APA91b-' + 'x'.repeat(120))).toBe(true);
    expect(isPushTokenValid('expo', 'c'.repeat(40) + ':APA91b')).toBe(false);
    expect(isPushTokenValid('fcm', 'short')).toBe(false);
    expect(isPushTokenValid('fcm', 'a b' + 'c'.repeat(40))).toBe(false);
  });
  it('RegisterDeviceBody rejects unknown transports and extra keys', () => {
    expect(
      RegisterDeviceBody.safeParse({ platform: 'android', transport: 'apns', token: 't'.repeat(40), permission_state: 'granted' })
        .success,
    ).toBe(false);
    expect(
      RegisterDeviceBody.safeParse({
        platform: 'android',
        transport: 'fcm',
        token: 't'.repeat(40),
        permission_state: 'granted',
        extra: 1,
      }).success,
    ).toBe(false);
  });
  it('DeviceRegistered tolerates an unknown state', () => {
    expect(DeviceRegistered.parse({ device_id: 'd', state: 'paused', version: 1 }).state).toBe('paused');
  });
});
