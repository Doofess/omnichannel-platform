import { z } from 'zod';

// Device push tokens (plan 4, plan 26). A device registers one token per installation under one transport: `expo` for
// the Expo apps, `fcm` for the native Android app. The token's shape must match its transport.

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const DEVICE_PLATFORMS = ['android', 'ios'] as const;
export const DEVICE_TRANSPORTS = ['expo', 'fcm'] as const;
export const PERMISSION_STATES = ['granted', 'denied', 'unknown'] as const;
export const DEVICE_STATES = ['active', 'revoked', 'invalid'] as const;

export const PUSH_TOKEN_SHAPES: Record<'expo' | 'fcm', RegExp> = {
  expo: /^ExponentPushToken\[[A-Za-z0-9_-]+\]$/,
  fcm: /^[A-Za-z0-9_:.-]{32,512}$/,
};

export function isPushTokenValid(transport: 'expo' | 'fcm', token: string): boolean {
  return PUSH_TOKEN_SHAPES[transport].test(token);
}

export const RegisterDeviceBody = z.strictObject({
  platform: z.enum(DEVICE_PLATFORMS),
  transport: z.enum(DEVICE_TRANSPORTS),
  token: z.string().min(1).max(512),
  permission_state: z.enum(PERMISSION_STATES),
  expected_version: z.number().int().min(1).optional(),
});
export type RegisterDeviceBody = z.output<typeof RegisterDeviceBody>;

export const RevokeDeviceBody = z.strictObject({ expected_version: z.number().int().min(1) });
export type RevokeDeviceBody = z.output<typeof RevokeDeviceBody>;

export const DeviceRegistered = z.object({
  device_id: z.string(),
  state: open(DEVICE_STATES),
  version: z.number().int(),
});
export type DeviceRegistered = z.output<typeof DeviceRegistered>;

export const DeviceRevoked = z.object({
  id: z.string(),
  state: open(DEVICE_STATES),
  version: z.number().int(),
});
export type DeviceRevoked = z.output<typeof DeviceRevoked>;

export const Device = z.object({
  id: z.string(),
  installation_id: z.string(),
  platform: open(DEVICE_PLATFORMS),
  transport: open(DEVICE_TRANSPORTS),
  permission_state: open(PERMISSION_STATES),
  state: open(DEVICE_STATES),
  last_seen_at: z.string().nullable(),
  created_at: z.string(),
  revoked_at: z.string().nullable(),
  version: z.number().int(),
});
export type Device = z.output<typeof Device>;
