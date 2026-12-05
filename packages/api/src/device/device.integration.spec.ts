import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createMethods, createModels } from '@librechat/data-schemas';
import type { Request, Response, NextFunction } from 'express';
import type { DeviceAuthConfig } from './config';
import { createDeviceBearerAuth, DEVICE_AUTH_STRATEGY } from './auth';
import { createDeviceApprovalHandlers } from './approval';
import { createDeviceOAuthHandlers } from './oauth';

/**
 * The device flow end to end against real data-schemas methods: start, approve in the browser,
 * poll, call protected routes with the token, rotate, revoke, and the account events that end a grant.
 */

let mongoServer: MongoMemoryServer;
let methods: ReturnType<typeof createMethods>;
let deviceAuth: Partial<DeviceAuthConfig> | undefined;

const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createModels(mongoose);
  await Promise.all([
    mongoose.models.DeviceAuthorization.syncIndexes(),
    mongoose.models.DeviceSession.syncIndexes(),
  ]);
  methods = createMethods(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(() => {
  deviceAuth = { enabled: true, pollIntervalSeconds: 1 };
});

afterEach(async () => {
  await Promise.all([
    mongoose.models.DeviceAuthorization.deleteMany({}),
    mongoose.models.DeviceSession.deleteMany({}),
    mongoose.models.User.deleteMany({}),
  ]);
});

async function createUser(): Promise<string> {
  const doc = await mongoose.models.User.create({
    email: `device-${new mongoose.Types.ObjectId().toString()}@example.com`,
    provider: 'local',
    role: 'USER',
  });
  return doc._id.toString();
}

function buildApp() {
  const getConfig = async () => deviceAuth;
  const grantDeps = {
    findUser: (query: { _id: string }) => methods.findUser(query),
    isPrincipalActive: (userId: string) => methods.isAgentTriggerPrincipalActive(userId),
    getConfig,
  };
  const tokenDeps = {
    ...grantDeps,
    findDeviceSessionByAccessToken: methods.findDeviceSessionByAccessToken,
  };
  const oauth = createDeviceOAuthHandlers({
    ...grantDeps,
    methods,
    verificationUri: 'https://chat.example.com/device',
  });
  const approval = createDeviceApprovalHandlers({ methods, getConfig });

  /** Stands in for `requireJwtAuth` with a browser session (or a device token, when asked). */
  const fakeSession = (req: Request, _res: Response, next: NextFunction) => {
    const authed = req as Request & { user?: { id: string }; authStrategy?: string };
    authed.user = { id: String(req.headers['x-test-user']) };
    authed.authStrategy =
      req.headers['x-test-strategy'] === 'device' ? DEVICE_AUTH_STRATEGY : 'jwt';
    next();
  };

  const whoAmI = (req: Request, res: Response) => {
    const authed = req as Request & { user?: { id: string }; authStrategy?: string };
    res.json({ id: authed.user?.id, strategy: authed.authStrategy });
  };

  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.post('/oauth/device/code', oauth.deviceCode);
  app.post('/oauth/token', oauth.token);
  app.post('/oauth/refresh', oauth.refresh);
  app.post('/oauth/revoke', oauth.revoke);
  app.get('/api/device/authorizations/:userCode', fakeSession, approval.getAuthorization);
  app.post('/api/device/authorizations/:userCode', fakeSession, approval.decideAuthorization);
  app.get('/api/device/sessions', fakeSession, approval.listSessions);
  app.delete('/api/device/sessions/:id', fakeSession, approval.deleteSession);
  app.get('/api/me', createDeviceBearerAuth(tokenDeps, { envelope: 'flat' }), whoAmI);
  app.get('/v1/me', createDeviceBearerAuth(tokenDeps, { envelope: 'nested' }), whoAmI);
  return app;
}

async function signIn(app: express.Express, userId: string) {
  const start = await request(app)
    .post('/oauth/device/code')
    .send({ client_id: 'lcc', scope: 'openid email' });
  expect(start.status).toBe(200);
  await request(app)
    .post(`/api/device/authorizations/${start.body.user_code}`)
    .set('x-test-user', userId)
    .send({ approve: true })
    .expect(200);
  const token = await request(app)
    .post('/oauth/token')
    .send({ grant_type: DEVICE_GRANT, device_code: start.body.device_code, client_id: 'lcc' });
  expect(token.status).toBe(200);
  return token.body as { access_token: string; refresh_token: string };
}

describe('device authorization grant', () => {
  it('signs a CLI in as the approving user and lets it call protected routes', async () => {
    const app = buildApp();
    const userId = await createUser();

    const start = await request(app)
      .post('/oauth/device/code')
      .send({ client_id: 'lcc', scope: 'openid email' });
    expect(start.status).toBe(200);
    expect(start.headers['cache-control']).toBe('no-store');
    expect(start.body).toMatchObject({
      user_code: expect.stringMatching(/^[A-Z]{4}-[A-Z]{4}$/),
      verification_uri: 'https://chat.example.com/device',
      expires_in: 900,
      interval: 1,
    });
    expect(start.body.verification_uri_complete).toBe(
      `https://chat.example.com/device?user_code=${start.body.user_code}`,
    );

    const pending = await request(app)
      .post('/oauth/token')
      .send({ grant_type: DEVICE_GRANT, device_code: start.body.device_code, client_id: 'lcc' });
    expect(pending.status).toBe(400);
    expect(pending.body).toEqual({ error: 'authorization_pending' });

    const tooFast = await request(app)
      .post('/oauth/token')
      .send({ grant_type: DEVICE_GRANT, device_code: start.body.device_code, client_id: 'lcc' });
    expect(tooFast.body).toEqual({ error: 'slow_down' });

    const lookup = await request(app)
      .get(`/api/device/authorizations/${start.body.user_code.toLowerCase()}`)
      .set('x-test-user', userId);
    expect(lookup.status).toBe(200);
    expect(lookup.body).toMatchObject({
      userCode: start.body.user_code,
      clientId: 'lcc',
      clientName: 'lcc CLI',
      scopes: ['openid', 'email'],
    });

    await request(app)
      .post(`/api/device/authorizations/${start.body.user_code}`)
      .set('x-test-user', userId)
      .send({ approve: true })
      .expect(200, { status: 'approved' });

    /** Form encoding is what RFC 8628 clients send; JSON is accepted too. */
    const token = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({ grant_type: DEVICE_GRANT, device_code: start.body.device_code, client_id: 'lcc' });
    expect(token.status).toBe(200);
    expect(token.body).toMatchObject({
      access_token: expect.stringMatching(/^lcat_/),
      refresh_token: expect.stringMatching(/^lcrt_/),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'openid email',
    });

    const reuse = await request(app)
      .post('/oauth/token')
      .send({ grant_type: DEVICE_GRANT, device_code: start.body.device_code, client_id: 'lcc' });
    expect(reuse.body).toEqual({ error: 'invalid_grant' });

    const me = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${token.body.access_token}`);
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ id: userId, strategy: 'device' });

    const remote = await request(app)
      .get('/v1/me')
      .set('Authorization', `Bearer ${token.body.access_token}`);
    expect(remote.status).toBe(200);

    const sessions = await request(app).get('/api/device/sessions').set('x-test-user', userId);
    expect(sessions.body).toEqual([
      expect.objectContaining({ clientName: 'lcc CLI', scopes: ['openid', 'email'] }),
    ]);
  });

  it('rotates tokens on refresh and retires the previous pair', async () => {
    const app = buildApp();
    const userId = await createUser();
    const first = await signIn(app, userId);

    const refreshed = await request(app)
      .post('/oauth/refresh')
      .send({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: 'lcc' });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.refresh_token).not.toBe(first.refresh_token);

    await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${first.access_token}`)
      .expect(401);
    await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${refreshed.body.access_token}`)
      .expect(200);

    const replay = await request(app)
      .post('/oauth/token')
      .send({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: 'lcc' });
    expect(replay.body).toEqual({ error: 'invalid_grant' });
  });

  it('revokes through the OAuth endpoint and from the settings list', async () => {
    const app = buildApp();
    const userId = await createUser();
    const a = await signIn(app, userId);
    const b = await signIn(app, userId);

    await request(app).post('/oauth/revoke').send({ token: a.access_token }).expect(200);
    await request(app).post('/oauth/revoke').send({ token: 'unknown' }).expect(200);
    await request(app).get('/api/me').set('Authorization', `Bearer ${a.access_token}`).expect(401);

    const [listed] = (await request(app).get('/api/device/sessions').set('x-test-user', userId))
      .body as Array<{ id: string }>;
    const otherUser = await createUser();
    await request(app)
      .delete(`/api/device/sessions/${listed.id}`)
      .set('x-test-user', otherUser)
      .expect(404);
    await request(app)
      .delete(`/api/device/sessions/${listed.id}`)
      .set('x-test-user', userId)
      .expect(204);
    const after = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${b.access_token}`);
    expect(after.status).toBe(401);
  });

  it('reports denial to the polling client', async () => {
    const app = buildApp();
    const userId = await createUser();
    const start = await request(app).post('/oauth/device/code').send({ client_id: 'lcc' });
    await request(app)
      .post(`/api/device/authorizations/${start.body.user_code}`)
      .set('x-test-user', userId)
      .send({ approve: false })
      .expect(200, { status: 'denied' });
    const token = await request(app)
      .post('/oauth/token')
      .send({ grant_type: DEVICE_GRANT, device_code: start.body.device_code, client_id: 'lcc' });
    expect(token.body).toEqual({ error: 'access_denied' });
  });

  it('never lets a device token approve another device or manage sessions', async () => {
    const app = buildApp();
    const userId = await createUser();
    const start = await request(app).post('/oauth/device/code').send({ client_id: 'lcc' });
    for (const call of [
      request(app).get(`/api/device/authorizations/${start.body.user_code}`),
      request(app)
        .post(`/api/device/authorizations/${start.body.user_code}`)
        .send({ approve: true }),
      request(app).get('/api/device/sessions'),
    ]) {
      const res = await call.set('x-test-user', userId).set('x-test-strategy', 'device');
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ code: 'device_token_not_allowed' });
    }
  });

  it('rejects unknown clients, malformed scopes and unsupported grants', async () => {
    const app = buildApp();
    expect(
      (await request(app).post('/oauth/device/code').send({ client_id: 'evil' })).body,
    ).toEqual({ error: 'invalid_client' });
    expect(
      (
        await request(app)
          .post('/oauth/device/code')
          .send({ client_id: 'lcc', scope: 'ok <script>' })
      ).body,
    ).toEqual({ error: 'invalid_scope' });
    expect((await request(app).post('/oauth/token').send({ grant_type: 'password' })).body).toEqual(
      { error: 'unsupported_grant_type' },
    );
    expect(
      (await request(app).get('/api/device/authorizations/BCDF-GHJK').set('x-test-user', 'x')).body,
    ).toEqual({ code: 'device_code_not_found' });
  });

  it('answers 401 with the right envelope for a bad token', async () => {
    const app = buildApp();
    const flat = await request(app).get('/api/me').set('Authorization', 'Bearer lcat_nope');
    expect(flat.status).toBe(401);
    expect(flat.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
    expect(flat.body).toEqual({
      message: 'Invalid or expired access token',
      code: 'invalid_token',
    });

    const nested = await request(app).get('/v1/me').set('Authorization', 'Bearer lcat_nope');
    expect(nested.status).toBe(401);
    expect(nested.body.error).toMatchObject({
      code: 'invalid_token',
      type: 'invalid_request_error',
    });
  });

  it('ends the grant after a password reset, on both access and refresh', async () => {
    const app = buildApp();
    const userId = await createUser();
    const tokens = await signIn(app, userId);
    await mongoose.models.User.updateOne(
      { _id: userId },
      { $set: { credentialsChangedAt: new Date(Date.now() + 1000) } },
    );

    await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${tokens.access_token}`)
      .expect(401);
    const refreshed = await request(app)
      .post('/oauth/refresh')
      .send({ refresh_token: tokens.refresh_token, client_id: 'lcc' });
    expect(refreshed.body).toEqual({ error: 'invalid_grant' });
    expect(await mongoose.models.DeviceSession.countDocuments({})).toBe(0);
  });

  it('stops honouring tokens and new sign-ins once the grant is disabled', async () => {
    const app = buildApp();
    const userId = await createUser();
    const tokens = await signIn(app, userId);
    deviceAuth = { enabled: false };

    await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${tokens.access_token}`)
      .expect(401);
    const start = await request(app).post('/oauth/device/code').send({ client_id: 'lcc' });
    expect(start.status).toBe(404);
    expect(start.body).toEqual({ error: 'device_authorization_disabled' });
  });

  it('signs devices out with the rest of the user sessions', async () => {
    const app = buildApp();
    const userId = await createUser();
    const tokens = await signIn(app, userId);
    await methods.deleteAllUserSessions({ userId });
    const after = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${tokens.access_token}`);
    expect(after.status).toBe(401);
    expect(await mongoose.models.DeviceSession.countDocuments({})).toBe(0);
  });
});
