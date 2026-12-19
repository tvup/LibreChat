import { logger } from '@librechat/data-schemas';
import type { DeviceAuthMethods, DeviceTokenGrant } from '@librechat/data-schemas';
import type { Request, Response } from 'express';
import type { DeviceGrantCheckDeps } from './auth';
import type { DeviceAuthConfig } from './config';
import { resolveDeviceAuthConfig, findDeviceClient, formatUserCode, parseScope } from './config';
import { getSafeErrorMetadata } from '~/utils/errors';
import { checkDeviceGrant } from './auth';

export const DEVICE_CODE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code';
export const REFRESH_TOKEN_GRANT_TYPE = 'refresh_token';

export interface DeviceOAuthDeps extends DeviceGrantCheckDeps {
  methods: Pick<
    DeviceAuthMethods,
    | 'createDeviceAuthorization'
    | 'pollDeviceAuthorization'
    | 'createDeviceSession'
    | 'rotateDeviceSession'
    | 'revokeDeviceSessionByToken'
  >;
  /** Absolute URL of the approval page, e.g. `${DOMAIN_CLIENT}/device`. */
  verificationUri: string;
}

type OAuthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'invalid_scope'
  | 'unsupported_grant_type'
  | 'authorization_pending'
  | 'slow_down'
  | 'access_denied'
  | 'expired_token'
  | 'server_error'
  | 'device_authorization_disabled';

type Body = Record<string, unknown>;

/** RFC 6749 §5.1: token responses must not be cached. */
function noStore(res: Response): Response {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  return res;
}

function oauthError(
  res: Response,
  status: number,
  error: OAuthErrorCode,
  description?: string,
): void {
  noStore(res)
    .status(status)
    .json(description ? { error, error_description: description } : { error });
}

function readBody(req: Request): Body {
  return req.body && typeof req.body === 'object' ? (req.body as Body) : {};
}

function readString(body: Body, key: string): string | undefined {
  const value = body[key];
  return typeof value === 'string' && value.length > 0 && value.length <= 512 ? value : undefined;
}

function sendTokens(res: Response, grant: DeviceTokenGrant): void {
  const now = Date.now();
  noStore(res)
    .status(200)
    .json({
      access_token: grant.accessToken,
      refresh_token: grant.refreshToken,
      token_type: 'Bearer',
      expires_in: Math.max(0, Math.round((grant.accessExpiresAt.getTime() - now) / 1000)),
      refresh_token_expires_in: Math.max(
        0,
        Math.round((grant.refreshExpiresAt.getTime() - now) / 1000),
      ),
      ...(grant.scope ? { scope: grant.scope } : {}),
    });
}

function lifetimes(config: DeviceAuthConfig) {
  return {
    accessTtlMs: config.accessTokenTtlSeconds * 1000,
    refreshTtlMs: config.refreshTokenTtlSeconds * 1000,
  };
}

export function createDeviceOAuthHandlers(deps: DeviceOAuthDeps): {
  deviceCode: (req: Request, res: Response) => Promise<void>;
  token: (req: Request, res: Response) => Promise<void>;
  refresh: (req: Request, res: Response) => Promise<void>;
  revoke: (req: Request, res: Response) => Promise<void>;
} {
  /** Pre-auth endpoints only know the request's tenant (from `preAuthTenantMiddleware`), if any. */
  async function loadConfig(res: Response): Promise<DeviceAuthConfig | null> {
    const config = resolveDeviceAuthConfig(await deps.getConfig());
    if (!config) {
      oauthError(res, 404, 'device_authorization_disabled');
    }
    return config;
  }

  async function deviceCode(req: Request, res: Response): Promise<void> {
    try {
      const config = await loadConfig(res);
      if (!config) {
        return;
      }
      const body = readBody(req);
      const client = findDeviceClient(config, body.client_id);
      if (!client) {
        oauthError(res, 401, 'invalid_client');
        return;
      }
      const scopes = parseScope(body.scope);
      if (!scopes) {
        oauthError(res, 400, 'invalid_scope');
        return;
      }
      const expiresAt = new Date(Date.now() + config.codeTtlSeconds * 1000);
      const created = await deps.methods.createDeviceAuthorization({
        clientId: client.id,
        scope: scopes.join(' '),
        interval: config.pollIntervalSeconds,
        expiresAt,
      });
      const userCode = formatUserCode(created.userCode);
      const complete = new URL(deps.verificationUri);
      complete.searchParams.set('user_code', userCode);
      noStore(res).status(200).json({
        device_code: created.deviceCode,
        user_code: userCode,
        verification_uri: deps.verificationUri,
        verification_uri_complete: complete.toString(),
        expires_in: config.codeTtlSeconds,
        interval: config.pollIntervalSeconds,
      });
    } catch (error) {
      logger.error(
        '[deviceOAuth] Failed to start device authorization',
        getSafeErrorMetadata(error),
      );
      oauthError(res, 500, 'server_error');
    }
  }

  async function exchangeDeviceCode(
    res: Response,
    body: Body,
    config: DeviceAuthConfig,
  ): Promise<void> {
    const client = findDeviceClient(config, body.client_id);
    if (!client) {
      oauthError(res, 401, 'invalid_client');
      return;
    }
    const code = readString(body, 'device_code');
    if (!code) {
      oauthError(res, 400, 'invalid_request', 'device_code is required');
      return;
    }
    const result = await deps.methods.pollDeviceAuthorization(code, client.id);
    switch (result.status) {
      case 'pending':
        oauthError(res, 400, 'authorization_pending');
        return;
      case 'slow_down':
        oauthError(res, 400, 'slow_down');
        return;
      case 'denied':
        oauthError(res, 400, 'access_denied');
        return;
      case 'expired':
        oauthError(res, 400, 'expired_token');
        return;
      case 'invalid':
        oauthError(res, 400, 'invalid_grant');
        return;
    }
    const grantedAt = new Date();
    const check = await checkDeviceGrant(deps, { ...result, grantedAt });
    if (!check.ok) {
      oauthError(res, 400, 'invalid_grant');
      return;
    }
    const grant = await deps.methods.createDeviceSession({
      userId: result.userId,
      tenantId: result.tenantId,
      clientId: result.clientId,
      scope: result.scope,
      ...lifetimes(config),
    });
    sendTokens(res, grant);
  }

  async function exchangeRefreshToken(
    res: Response,
    body: Body,
    config: DeviceAuthConfig,
  ): Promise<void> {
    const client = findDeviceClient(config, body.client_id);
    if (!client) {
      oauthError(res, 401, 'invalid_client');
      return;
    }
    const refreshToken = readString(body, 'refresh_token');
    if (!refreshToken) {
      oauthError(res, 400, 'invalid_request', 'refresh_token is required');
      return;
    }
    const grant = await deps.methods.rotateDeviceSession(
      refreshToken,
      client.id,
      lifetimes(config),
    );
    if (!grant) {
      oauthError(res, 400, 'invalid_grant');
      return;
    }
    const check = await checkDeviceGrant(deps, grant);
    if (!check.ok) {
      /** The grant outlived its user's consent (password reset, deletion): end it rather than keep rotating. */
      await deps.methods.revokeDeviceSessionByToken(grant.refreshToken);
      oauthError(res, 400, 'invalid_grant');
      return;
    }
    sendTokens(res, grant);
  }

  async function token(req: Request, res: Response): Promise<void> {
    try {
      const config = await loadConfig(res);
      if (!config) {
        return;
      }
      const body = readBody(req);
      if (body.grant_type === DEVICE_CODE_GRANT_TYPE) {
        await exchangeDeviceCode(res, body, config);
        return;
      }
      if (body.grant_type === REFRESH_TOKEN_GRANT_TYPE) {
        await exchangeRefreshToken(res, body, config);
        return;
      }
      oauthError(res, 400, 'unsupported_grant_type');
    } catch (error) {
      logger.error('[deviceOAuth] Token exchange failed', getSafeErrorMetadata(error));
      oauthError(res, 500, 'server_error');
    }
  }

  async function refresh(req: Request, res: Response): Promise<void> {
    try {
      const config = await loadConfig(res);
      if (!config) {
        return;
      }
      const body = readBody(req);
      if (body.grant_type != null && body.grant_type !== REFRESH_TOKEN_GRANT_TYPE) {
        oauthError(res, 400, 'unsupported_grant_type');
        return;
      }
      await exchangeRefreshToken(res, body, config);
    } catch (error) {
      logger.error('[deviceOAuth] Token refresh failed', getSafeErrorMetadata(error));
      oauthError(res, 500, 'server_error');
    }
  }

  /** RFC 7009: answer 200 whether or not the token existed, so revocation leaks nothing. */
  async function revoke(req: Request, res: Response): Promise<void> {
    try {
      const token = readString(readBody(req), 'token');
      if (!token) {
        oauthError(res, 400, 'invalid_request', 'token is required');
        return;
      }
      await deps.methods.revokeDeviceSessionByToken(token);
      noStore(res).status(200).json({});
    } catch (error) {
      logger.error('[deviceOAuth] Token revocation failed', getSafeErrorMetadata(error));
      oauthError(res, 500, 'server_error');
    }
  }

  return { deviceCode, token, refresh, revoke };
}
