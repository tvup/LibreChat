import { randomInt } from 'crypto';
import type {
  DeviceAuthorizationCreateResult,
  DeviceAuthorizationCreateData,
  DeviceAuthorizationDecision,
  DeviceSessionCreateData,
  DeviceSessionLifetimes,
  DeviceSessionPrincipal,
  DeviceSessionListItem,
  IDeviceAuthorization,
  DeviceAuthorizationInfo,
  DevicePollResult,
  DeviceTokenGrant,
  IDeviceSession,
} from '~/types';
import { hashToken, getRandomValues } from '~/crypto';
import { runAsSystem } from '~/config/tenantContext';
import logger from '~/config/winston';

export const DEVICE_ACCESS_TOKEN_PREFIX = 'lcat_';
export const DEVICE_REFRESH_TOKEN_PREFIX = 'lcrt_';
/** RFC 8628 §6.1: consonants only, so codes never spell words and avoid look-alike characters. */
const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
const USER_CODE_LENGTH = 8;
const TOKEN_BYTES = 32;
const MAX_CODE_ATTEMPTS = 5;
/** `lastUsedAt` is informational; write it at most this often per session. */
const LAST_USED_RESOLUTION_MS = 60_000;

/** Uppercases and strips separators so `abcd-efgh`, `ABCD EFGH` and `ABCDEFGH` are one code. */
export function normalizeUserCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z]/g, '');
}

function generateUserCode(): string {
  let code = '';
  for (let i = 0; i < USER_CODE_LENGTH; i++) {
    code += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)];
  }
  return code;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

async function mintTokens(lifetimes: DeviceSessionLifetimes, now: Date) {
  const [accessRandom, refreshRandom] = await Promise.all([
    getRandomValues(TOKEN_BYTES),
    getRandomValues(TOKEN_BYTES),
  ]);
  const accessToken = `${DEVICE_ACCESS_TOKEN_PREFIX}${accessRandom}`;
  const refreshToken = `${DEVICE_REFRESH_TOKEN_PREFIX}${refreshRandom}`;
  const [accessTokenHash, refreshTokenHash] = await Promise.all([
    hashToken(accessToken),
    hashToken(refreshToken),
  ]);
  return {
    accessToken,
    refreshToken,
    accessTokenHash,
    refreshTokenHash,
    accessExpiresAt: new Date(now.getTime() + lifetimes.accessTtlMs),
    refreshExpiresAt: new Date(now.getTime() + lifetimes.refreshTtlMs),
  };
}

export function createDeviceAuthMethods(mongoose: typeof import('mongoose')): {
  createDeviceAuthorization: (
    data: DeviceAuthorizationCreateData,
  ) => Promise<DeviceAuthorizationCreateResult>;
  getPendingDeviceAuthorization: (userCode: string) => Promise<DeviceAuthorizationInfo | null>;
  decideDeviceAuthorization: (decision: DeviceAuthorizationDecision) => Promise<boolean>;
  pollDeviceAuthorization: (deviceCode: string, clientId: string) => Promise<DevicePollResult>;
  createDeviceSession: (data: DeviceSessionCreateData) => Promise<DeviceTokenGrant>;
  findDeviceSessionByAccessToken: (accessToken: string) => Promise<DeviceSessionPrincipal | null>;
  rotateDeviceSession: (
    refreshToken: string,
    clientId: string,
    lifetimes: DeviceSessionLifetimes,
  ) => Promise<DeviceTokenGrant | null>;
  revokeDeviceSessionByToken: (token: string) => Promise<boolean>;
  listDeviceSessions: (userId: string) => Promise<DeviceSessionListItem[]>;
  deleteDeviceSession: (sessionId: string, userId: string) => Promise<boolean>;
  deleteAllDeviceSessions: (userId: string) => Promise<number>;
} {
  const authorizations = () =>
    mongoose.models.DeviceAuthorization as import('mongoose').Model<IDeviceAuthorization>;
  const sessions = () => mongoose.models.DeviceSession as import('mongoose').Model<IDeviceSession>;

  async function createDeviceAuthorization(
    data: DeviceAuthorizationCreateData,
  ): Promise<DeviceAuthorizationCreateResult> {
    for (let attempt = 1; ; attempt++) {
      const deviceCode = await getRandomValues(TOKEN_BYTES);
      const userCode = generateUserCode();
      try {
        await authorizations().create({
          deviceCodeHash: await hashToken(deviceCode),
          userCode,
          clientId: data.clientId,
          scope: data.scope,
          interval: data.interval,
          expiresAt: data.expiresAt,
          status: 'pending',
        });
        return { deviceCode, userCode, expiresAt: data.expiresAt };
      } catch (error) {
        /** A user-code collision is the only expected duplicate; anything else is an outage. */
        if (isDuplicateKeyError(error) && attempt < MAX_CODE_ATTEMPTS) {
          continue;
        }
        throw error;
      }
    }
  }

  async function getPendingDeviceAuthorization(
    userCode: string,
  ): Promise<DeviceAuthorizationInfo | null> {
    const normalized = normalizeUserCode(userCode);
    if (normalized.length !== USER_CODE_LENGTH) {
      return null;
    }
    const doc = await authorizations()
      .findOne({ userCode: normalized, status: 'pending', expiresAt: { $gt: new Date() } })
      .select('clientId scope expiresAt')
      .lean<Pick<IDeviceAuthorization, 'clientId' | 'scope' | 'expiresAt'> | null>();
    if (!doc) {
      return null;
    }
    return { clientId: doc.clientId, scope: doc.scope, expiresAt: doc.expiresAt };
  }

  async function decideDeviceAuthorization(
    decision: DeviceAuthorizationDecision,
  ): Promise<boolean> {
    const normalized = normalizeUserCode(decision.userCode);
    if (normalized.length !== USER_CODE_LENGTH) {
      return false;
    }
    const result = await authorizations().updateOne(
      { userCode: normalized, status: 'pending', expiresAt: { $gt: new Date() } },
      {
        $set: {
          status: decision.approve ? 'approved' : 'denied',
          userId: new mongoose.Types.ObjectId(decision.userId),
          ...(decision.tenantId ? { tenantId: decision.tenantId } : {}),
        },
      },
    );
    return result.modifiedCount > 0;
  }

  async function pollDeviceAuthorization(
    deviceCode: string,
    clientId: string,
  ): Promise<DevicePollResult> {
    const now = new Date();
    const deviceCodeHash = await hashToken(deviceCode);
    const doc = await authorizations().findOne({ deviceCodeHash }).lean<IDeviceAuthorization>();
    if (!doc || doc.clientId !== clientId) {
      return { status: 'invalid' };
    }
    if (doc.expiresAt.getTime() <= now.getTime()) {
      return { status: 'expired' };
    }
    if (doc.status === 'denied') {
      await authorizations().deleteOne({ _id: doc._id });
      return { status: 'denied' };
    }
    if (doc.status === 'approved') {
      /** Consuming the approval atomically makes the device code single-use under concurrent polls. */
      const consumed = await authorizations()
        .findOneAndDelete({ _id: doc._id, status: 'approved' })
        .lean<IDeviceAuthorization | null>();
      if (!consumed || !consumed.userId) {
        return { status: 'invalid' };
      }
      return {
        status: 'approved',
        userId: consumed.userId.toString(),
        tenantId: consumed.tenantId || undefined,
        clientId: consumed.clientId,
        scope: consumed.scope,
      };
    }
    const earliestPoll = new Date(now.getTime() - doc.interval * 1000);
    const polled = await authorizations().updateOne(
      {
        _id: doc._id,
        status: 'pending',
        $or: [{ lastPolledAt: { $exists: false } }, { lastPolledAt: { $lte: earliestPoll } }],
      },
      { $set: { lastPolledAt: now } },
    );
    return polled.modifiedCount > 0 ? { status: 'pending' } : { status: 'slow_down' };
  }

  async function createDeviceSession(data: DeviceSessionCreateData): Promise<DeviceTokenGrant> {
    const now = new Date();
    const minted = await mintTokens(data, now);
    const created = await runAsSystem(async () =>
      sessions().create({
        userId: new mongoose.Types.ObjectId(data.userId),
        ...(data.tenantId ? { tenantId: data.tenantId } : {}),
        clientId: data.clientId,
        scope: data.scope,
        accessTokenHash: minted.accessTokenHash,
        accessExpiresAt: minted.accessExpiresAt,
        refreshTokenHash: minted.refreshTokenHash,
        refreshExpiresAt: minted.refreshExpiresAt,
        grantedAt: now,
      }),
    );
    return {
      sessionId: String(created._id),
      userId: data.userId,
      clientId: data.clientId,
      grantedAt: now,
      accessToken: minted.accessToken,
      refreshToken: minted.refreshToken,
      accessExpiresAt: minted.accessExpiresAt,
      refreshExpiresAt: minted.refreshExpiresAt,
      scope: data.scope,
    };
  }

  async function findDeviceSessionByAccessToken(
    accessToken: string,
  ): Promise<DeviceSessionPrincipal | null> {
    if (!accessToken.startsWith(DEVICE_ACCESS_TOKEN_PREFIX)) {
      return null;
    }
    const now = new Date();
    const accessTokenHash = await hashToken(accessToken);
    const doc = await runAsSystem(async () =>
      sessions()
        .findOne({ accessTokenHash, accessExpiresAt: { $gt: now } })
        .lean<IDeviceSession | null>(),
    );
    if (!doc) {
      return null;
    }
    if (!doc.lastUsedAt || now.getTime() - doc.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
      runAsSystem(async () =>
        sessions().updateOne({ _id: doc._id }, { $set: { lastUsedAt: now } }),
      ).catch((error: unknown) => {
        logger.warn('[findDeviceSessionByAccessToken] Failed to record lastUsedAt', error);
      });
    }
    return {
      sessionId: String(doc._id),
      userId: doc.userId.toString(),
      tenantId: doc.tenantId || undefined,
      clientId: doc.clientId,
      scope: doc.scope,
      grantedAt: doc.grantedAt,
    };
  }

  async function rotateDeviceSession(
    refreshToken: string,
    clientId: string,
    lifetimes: DeviceSessionLifetimes,
  ): Promise<DeviceTokenGrant | null> {
    if (!refreshToken.startsWith(DEVICE_REFRESH_TOKEN_PREFIX)) {
      return null;
    }
    const now = new Date();
    const [refreshTokenHash, minted] = await Promise.all([
      hashToken(refreshToken),
      mintTokens(lifetimes, now),
    ]);
    /** Matching on the old hash and replacing it in one write makes each refresh token single-use. */
    const doc = await runAsSystem(async () =>
      sessions()
        .findOneAndUpdate(
          { refreshTokenHash, clientId, refreshExpiresAt: { $gt: now } },
          {
            $set: {
              accessTokenHash: minted.accessTokenHash,
              accessExpiresAt: minted.accessExpiresAt,
              refreshTokenHash: minted.refreshTokenHash,
              refreshExpiresAt: minted.refreshExpiresAt,
              lastUsedAt: now,
            },
          },
          { new: true },
        )
        .lean<IDeviceSession | null>(),
    );
    if (!doc) {
      return null;
    }
    return {
      sessionId: String(doc._id),
      userId: doc.userId.toString(),
      clientId: doc.clientId,
      grantedAt: doc.grantedAt,
      accessToken: minted.accessToken,
      refreshToken: minted.refreshToken,
      accessExpiresAt: minted.accessExpiresAt,
      refreshExpiresAt: minted.refreshExpiresAt,
      scope: doc.scope,
    };
  }

  async function revokeDeviceSessionByToken(token: string): Promise<boolean> {
    const isAccess = token.startsWith(DEVICE_ACCESS_TOKEN_PREFIX);
    if (!isAccess && !token.startsWith(DEVICE_REFRESH_TOKEN_PREFIX)) {
      return false;
    }
    const tokenHash = await hashToken(token);
    const filter = isAccess ? { accessTokenHash: tokenHash } : { refreshTokenHash: tokenHash };
    const result = await runAsSystem(async () => sessions().deleteOne(filter));
    return result.deletedCount > 0;
  }

  async function listDeviceSessions(userId: string): Promise<DeviceSessionListItem[]> {
    const docs = await sessions()
      .find({ userId, refreshExpiresAt: { $gt: new Date() } })
      .sort({ grantedAt: -1 })
      .lean<IDeviceSession[]>();
    return docs.map((doc) => ({
      id: String(doc._id),
      clientId: doc.clientId,
      scope: doc.scope,
      grantedAt: doc.grantedAt,
      lastUsedAt: doc.lastUsedAt,
      refreshExpiresAt: doc.refreshExpiresAt,
    }));
  }

  async function deleteDeviceSession(sessionId: string, userId: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(sessionId)) {
      return false;
    }
    const result = await sessions().deleteOne({ _id: sessionId, userId });
    return result.deletedCount > 0;
  }

  async function deleteAllDeviceSessions(userId: string): Promise<number> {
    const result = await sessions().deleteMany({ userId });
    return result.deletedCount;
  }

  return {
    createDeviceAuthorization,
    getPendingDeviceAuthorization,
    decideDeviceAuthorization,
    pollDeviceAuthorization,
    createDeviceSession,
    findDeviceSessionByAccessToken,
    rotateDeviceSession,
    revokeDeviceSessionByToken,
    listDeviceSessions,
    deleteDeviceSession,
    deleteAllDeviceSessions,
  };
}

export type DeviceAuthMethods = ReturnType<typeof createDeviceAuthMethods>;
