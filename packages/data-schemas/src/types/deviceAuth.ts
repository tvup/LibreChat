import type { Document, Types } from 'mongoose';

export type DeviceAuthorizationStatus = 'pending' | 'approved' | 'denied';

/** A pending RFC 8628 device authorization: the CLI holds the device code, the user types the user code. */
export interface IDeviceAuthorization extends Document {
  deviceCodeHash: string;
  /** Normalized (uppercase, no separator) user code. */
  userCode: string;
  clientId: string;
  scope: string;
  status: DeviceAuthorizationStatus;
  userId?: Types.ObjectId;
  tenantId?: string;
  interval: number;
  lastPolledAt?: Date;
  expiresAt: Date;
  createdAt: Date;
}

/** A device session issued from an approved device authorization; tokens are stored hashed. */
export interface IDeviceSession extends Document {
  userId: Types.ObjectId;
  tenantId?: string;
  clientId: string;
  scope: string;
  accessTokenHash: string;
  accessExpiresAt: Date;
  refreshTokenHash: string;
  refreshExpiresAt: Date;
  /** When the user approved the device; refreshes keep it so password resets retire the whole grant. */
  grantedAt: Date;
  lastUsedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface DeviceAuthorizationCreateData {
  clientId: string;
  scope: string;
  interval: number;
  expiresAt: Date;
}

export interface DeviceAuthorizationCreateResult {
  deviceCode: string;
  /** Normalized user code; callers format it for display. */
  userCode: string;
  expiresAt: Date;
}

export interface DeviceAuthorizationInfo {
  clientId: string;
  scope: string;
  expiresAt: Date;
}

export interface DeviceAuthorizationDecision {
  userCode: string;
  userId: string;
  tenantId?: string;
  approve: boolean;
}

export type DevicePollResult =
  | { status: 'pending' }
  | { status: 'slow_down' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'invalid' }
  | { status: 'approved'; userId: string; tenantId?: string; clientId: string; scope: string };

export interface DeviceSessionLifetimes {
  accessTtlMs: number;
  refreshTtlMs: number;
}

export interface DeviceSessionCreateData extends DeviceSessionLifetimes {
  userId: string;
  tenantId?: string;
  clientId: string;
  scope: string;
}

export interface DeviceTokenGrant {
  sessionId: string;
  userId: string;
  clientId: string;
  grantedAt: Date;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  scope: string;
}

export interface DeviceSessionPrincipal {
  sessionId: string;
  userId: string;
  tenantId?: string;
  clientId: string;
  scope: string;
  grantedAt: Date;
}

export interface DeviceSessionListItem {
  id: string;
  clientId: string;
  scope: string;
  grantedAt: Date;
  lastUsedAt?: Date;
  refreshExpiresAt: Date;
}
