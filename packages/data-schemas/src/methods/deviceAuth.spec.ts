import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createDeviceAuthMethods, normalizeUserCode } from './deviceAuth';
import { tenantStorage } from '~/config/tenantContext';
import { createModels } from '~/models';

let mongoServer: MongoMemoryServer;
let methods: ReturnType<typeof createDeviceAuthMethods>;
const userId = new mongoose.Types.ObjectId().toString();
const lifetimes = { accessTtlMs: 60_000, refreshTtlMs: 600_000 };

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createModels(mongoose);
  await mongoose.models.DeviceAuthorization.syncIndexes();
  await mongoose.models.DeviceSession.syncIndexes();
  methods = createDeviceAuthMethods(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await mongoose.models.DeviceAuthorization.deleteMany({});
  await mongoose.models.DeviceSession.deleteMany({});
});

const createAuthorization = (overrides: { interval?: number; expiresAt?: Date } = {}) =>
  methods.createDeviceAuthorization({
    clientId: 'lcc',
    scope: 'openid email',
    interval: overrides.interval ?? 0,
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60_000),
  });

describe('normalizeUserCode', () => {
  it('treats case and separators as presentation only', () => {
    expect(normalizeUserCode('bcdf-ghjk')).toBe('BCDFGHJK');
    expect(normalizeUserCode(' BCDF GHJK ')).toBe('BCDFGHJK');
  });
});

describe('device authorization', () => {
  it('stays pending until approved, then hands the approval out exactly once', async () => {
    const { deviceCode, userCode } = await createAuthorization();
    expect(userCode).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{8}$/);
    expect(await methods.pollDeviceAuthorization(deviceCode, 'lcc')).toEqual({
      status: 'pending',
    });

    const pending = await methods.getPendingDeviceAuthorization(
      `${userCode.slice(0, 4).toLowerCase()}-${userCode.slice(4)}`,
    );
    expect(pending).toMatchObject({ clientId: 'lcc', scope: 'openid email' });

    expect(
      await methods.decideDeviceAuthorization({ userCode, userId, tenantId: 't1', approve: true }),
    ).toBe(true);
    expect(await methods.getPendingDeviceAuthorization(userCode)).toBeNull();
    /** A second decision cannot flip an already-decided code. */
    expect(await methods.decideDeviceAuthorization({ userCode, userId, approve: false })).toBe(
      false,
    );

    const [first, second] = await Promise.all([
      methods.pollDeviceAuthorization(deviceCode, 'lcc'),
      methods.pollDeviceAuthorization(deviceCode, 'lcc'),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual(['approved', 'invalid']);
    const approved = first.status === 'approved' ? first : second;
    expect(approved).toEqual({
      status: 'approved',
      userId,
      tenantId: 't1',
      clientId: 'lcc',
      scope: 'openid email',
    });
  });

  it('rejects a device code presented by another client', async () => {
    const { deviceCode } = await createAuthorization();
    expect(await methods.pollDeviceAuthorization(deviceCode, 'other')).toEqual({
      status: 'invalid',
    });
    expect(await methods.pollDeviceAuthorization('unknown', 'lcc')).toEqual({ status: 'invalid' });
  });

  it('reports denial and expiry', async () => {
    const denied = await createAuthorization();
    await methods.decideDeviceAuthorization({ userCode: denied.userCode, userId, approve: false });
    expect(await methods.pollDeviceAuthorization(denied.deviceCode, 'lcc')).toEqual({
      status: 'denied',
    });

    const expired = await createAuthorization({ expiresAt: new Date(Date.now() - 1000) });
    expect(await methods.pollDeviceAuthorization(expired.deviceCode, 'lcc')).toEqual({
      status: 'expired',
    });
    expect(await methods.getPendingDeviceAuthorization(expired.userCode)).toBeNull();
    expect(
      await methods.decideDeviceAuthorization({
        userCode: expired.userCode,
        userId,
        approve: true,
      }),
    ).toBe(false);
  });

  it('asks a client that polls faster than the interval to slow down', async () => {
    const { deviceCode } = await createAuthorization({ interval: 60 });
    expect((await methods.pollDeviceAuthorization(deviceCode, 'lcc')).status).toBe('pending');
    expect((await methods.pollDeviceAuthorization(deviceCode, 'lcc')).status).toBe('slow_down');
  });
});

describe('device sessions', () => {
  it('resolves an access token to its user and never stores tokens in clear', async () => {
    const grant = await methods.createDeviceSession({
      userId,
      tenantId: 't1',
      clientId: 'lcc',
      scope: 'openid',
      ...lifetimes,
    });
    expect(grant.accessToken).toMatch(/^lcat_[a-f0-9]{64}$/);
    expect(grant.refreshToken).toMatch(/^lcrt_[a-f0-9]{64}$/);

    const raw = await mongoose.connection.collection('devicesessions').findOne({});
    expect(JSON.stringify(raw)).not.toContain(grant.accessToken);
    expect(JSON.stringify(raw)).not.toContain(grant.refreshToken);

    const principal = await methods.findDeviceSessionByAccessToken(grant.accessToken);
    expect(principal).toMatchObject({ userId, tenantId: 't1', clientId: 'lcc' });
    expect(await methods.findDeviceSessionByAccessToken(grant.refreshToken)).toBeNull();
    expect(await methods.findDeviceSessionByAccessToken('lcat_unknown')).toBeNull();
  });

  it('rejects an expired access token', async () => {
    const grant = await methods.createDeviceSession({
      userId,
      clientId: 'lcc',
      scope: '',
      accessTtlMs: -1,
      refreshTtlMs: 600_000,
    });
    expect(await methods.findDeviceSessionByAccessToken(grant.accessToken)).toBeNull();
  });

  it('rotates both tokens and makes the old refresh token single-use', async () => {
    const grant = await methods.createDeviceSession({
      userId,
      clientId: 'lcc',
      scope: 'openid',
      ...lifetimes,
    });
    const rotated = await methods.rotateDeviceSession(grant.refreshToken, 'lcc', lifetimes);
    expect(rotated).not.toBeNull();
    expect(rotated?.sessionId).toBe(grant.sessionId);
    expect(rotated?.accessToken).not.toBe(grant.accessToken);

    expect(await methods.findDeviceSessionByAccessToken(grant.accessToken)).toBeNull();
    expect(await methods.findDeviceSessionByAccessToken(rotated!.accessToken)).not.toBeNull();
    expect(await methods.rotateDeviceSession(grant.refreshToken, 'lcc', lifetimes)).toBeNull();
    expect(await methods.rotateDeviceSession(rotated!.refreshToken, 'other', lifetimes)).toBeNull();
  });

  it('revokes by either token and lists/deletes per user within the tenant', async () => {
    const a = await methods.createDeviceSession({
      userId,
      tenantId: 't1',
      clientId: 'lcc',
      scope: '',
      ...lifetimes,
    });
    const b = await methods.createDeviceSession({
      userId,
      tenantId: 't1',
      clientId: 'lcc',
      scope: '',
      ...lifetimes,
    });

    expect(await methods.revokeDeviceSessionByToken(a.refreshToken)).toBe(true);
    expect(await methods.findDeviceSessionByAccessToken(a.accessToken)).toBeNull();
    expect(await methods.revokeDeviceSessionByToken('garbage')).toBe(false);

    const otherTenant = await tenantStorage.run({ tenantId: 't2' }, async () =>
      methods.listDeviceSessions(userId),
    );
    expect(otherTenant).toEqual([]);

    const listed = await tenantStorage.run({ tenantId: 't1' }, async () =>
      methods.listDeviceSessions(userId),
    );
    expect(listed.map((item) => item.id)).toEqual([b.sessionId]);

    const otherUser = new mongoose.Types.ObjectId().toString();
    expect(await methods.deleteDeviceSession(b.sessionId, otherUser)).toBe(false);
    expect(await methods.deleteDeviceSession('not-an-id', userId)).toBe(false);
    expect(await methods.deleteDeviceSession(b.sessionId, userId)).toBe(true);
    expect(await methods.findDeviceSessionByAccessToken(b.accessToken)).toBeNull();
  });
});
