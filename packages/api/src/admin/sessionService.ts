import mongoose from 'mongoose';
import { logger } from '@librechat/data-schemas';

import type { AdminActiveSession } from 'librechat-data-provider';

interface SessionAggregateResult {
  _id: mongoose.Types.ObjectId;
  sessionCount: number;
  lastActive: Date;
}

interface RawUser {
  _id: mongoose.Types.ObjectId;
  name?: string;
  email: string;
}

export async function getActiveSessions(): Promise<AdminActiveSession[]> {
  const Session = mongoose.models.Session;
  const User = mongoose.models.User;

  const sessionAgg = (await Session.aggregate([
    { $match: { expiration: { $gt: new Date() } } },
    {
      $group: {
        _id: '$user',
        sessionCount: { $sum: 1 },
        lastActive: { $max: '$expiration' },
      },
    },
    { $sort: { lastActive: -1 } },
  ])) as SessionAggregateResult[];

  const userIds = sessionAgg.map((s) => s._id);
  const users = (await User.find({ _id: { $in: userIds } })
    .select('_id name email')
    .lean()
    .exec()) as unknown as RawUser[];

  const userMap = new Map<string, { name?: string; email: string }>();
  for (const u of users) {
    userMap.set(String(u._id), { name: u.name, email: u.email });
  }

  return sessionAgg.map((s) => {
    const userInfo = userMap.get(String(s._id));
    return {
      _id: String(s._id),
      name: userInfo?.name,
      email: userInfo?.email ?? 'Unknown',
      sessionCount: s.sessionCount,
      lastActive: s.lastActive.toISOString(),
    };
  });
}

export async function revokeUserSessions(userId: string): Promise<{ message: string }> {
  const Session = mongoose.models.Session;

  const result = await Session.deleteMany({ user: new mongoose.Types.ObjectId(userId) });

  logger.info(`[Admin] Revoked ${result.deletedCount} sessions for user ${userId}`);
  return { message: `Revoked ${result.deletedCount} sessions` };
}

/** One of a user's live sessions; `device` is a Device Flow client such as lc. */
export interface AdminSessionDetail {
  _id: string;
  kind: 'browser' | 'device';
  createdAt: string;
  expiresAt: string;
  /** The sign-in or the latest token refresh the session remembers. */
  lastActive: string;
  clientId?: string;
}

/** One user's live sessions, newest activity first; null for an invalid user id. */
export async function getUserSessions(userId: string): Promise<AdminSessionDetail[] | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return null;
  }
  const id = new mongoose.Types.ObjectId(userId);
  const now = new Date();
  const { Session, DeviceSession } = mongoose.models;
  const [browser, device] = await Promise.all([
    Session.find({ user: id, expiration: { $gt: now } })
      .select('expiration previousRefreshTokens.rotatedAt')
      .lean<
        Array<{
          _id: mongoose.Types.ObjectId;
          expiration: Date;
          previousRefreshTokens?: Array<{ rotatedAt?: Date }>;
        }>
      >(),
    /** Device sessions exist only while the device-flow feature is applied. */
    DeviceSession
      ? DeviceSession.find({ userId: id, refreshExpiresAt: { $gt: now } })
          .select('clientId grantedAt lastUsedAt refreshExpiresAt')
          .lean<
            Array<{
              _id: mongoose.Types.ObjectId;
              clientId: string;
              grantedAt: Date;
              lastUsedAt?: Date;
              refreshExpiresAt: Date;
            }>
          >()
      : [],
  ]);
  const sessions: AdminSessionDetail[] = [
    ...browser.map((s) => {
      const created = s._id.getTimestamp();
      const rotated = (s.previousRefreshTokens ?? []).map((t) => t.rotatedAt?.getTime() ?? 0);
      return {
        _id: String(s._id),
        kind: 'browser' as const,
        createdAt: created.toISOString(),
        expiresAt: s.expiration.toISOString(),
        lastActive: new Date(Math.max(created.getTime(), ...rotated)).toISOString(),
      };
    }),
    ...device.map((s) => ({
      _id: String(s._id),
      kind: 'device' as const,
      createdAt: s.grantedAt.toISOString(),
      expiresAt: s.refreshExpiresAt.toISOString(),
      lastActive: (s.lastUsedAt ?? s.grantedAt).toISOString(),
      clientId: s.clientId,
    })),
  ];
  return sessions.sort((a, b) => b.lastActive.localeCompare(a.lastActive));
}
