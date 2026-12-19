import { logger, DEVICE_ACCESS_TOKEN_PREFIX } from '@librechat/data-schemas';
import { TWO_FACTOR_ENROLLMENT_REQUIRED_CODE } from 'librechat-data-provider';
import type { DeviceAuthMethods, DeviceSessionPrincipal, IUser } from '@librechat/data-schemas';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { DeviceAuthConfig } from './config';
import { isTokenRetired, isTwoFactorEnrollmentRequired } from '~/auth/twoFactor';
import { resolveDeviceAuthConfig, findDeviceClient } from './config';
import { getSafeErrorMetadata } from '~/utils/errors';
import { extractBearerToken } from '~/auth/oidc';

export const DEVICE_AUTH_STRATEGY = 'device';

export interface DeviceGrantCheckDeps {
  findUser: (query: { _id: string }) => Promise<IUser | null>;
  isPrincipalActive: (userId: string) => Promise<boolean>;
  /** Resolves `deviceAuth` for the user's tenant (or the base config when tenantless). */
  getConfig: (tenantId?: string) => Promise<Partial<DeviceAuthConfig> | undefined>;
  enrollmentRequired?: typeof isTwoFactorEnrollmentRequired;
  tokenRetired?: typeof isTokenRetired;
}

export interface DeviceTokenAuthDeps extends DeviceGrantCheckDeps {
  findDeviceSessionByAccessToken: DeviceAuthMethods['findDeviceSessionByAccessToken'];
}

export type DeviceGrantFailureCode =
  | 'invalid_token'
  | 'account_deletion_in_progress'
  | typeof TWO_FACTOR_ENROLLMENT_REQUIRED_CODE;

export type DeviceGrantCheck =
  | { ok: true; user: IUser & { id: string } }
  | { ok: false; error: { code: DeviceGrantFailureCode } };

export type DeviceTokenAuthResult =
  | { ok: true; user: IUser & { id: string }; session: DeviceSessionPrincipal }
  | { ok: false; error: { code: DeviceGrantFailureCode } };

interface DeviceGrant {
  userId: string;
  tenantId?: string;
  clientId: string;
  grantedAt: Date;
}

/**
 * Whether a device grant may still act for its user: the feature and client are still enabled,
 * the user exists and is not being deleted, and no password reset or 2FA enrollment postdates it.
 */
export async function checkDeviceGrant(
  deps: DeviceGrantCheckDeps,
  grant: DeviceGrant,
): Promise<DeviceGrantCheck> {
  const [user, active, rawConfig] = await Promise.all([
    deps.findUser({ _id: grant.userId }),
    deps.isPrincipalActive(grant.userId),
    deps.getConfig(grant.tenantId),
  ]);
  const config = resolveDeviceAuthConfig(rawConfig);
  if (!user || !config || !findDeviceClient(config, grant.clientId)) {
    return { ok: false, error: { code: 'invalid_token' } };
  }
  if (!active) {
    return { ok: false, error: { code: 'account_deletion_in_progress' } };
  }
  if ((deps.tokenRetired ?? isTokenRetired)({ issuedAtMs: grant.grantedAt.getTime() }, user)) {
    return { ok: false, error: { code: 'invalid_token' } };
  }
  if ((deps.enrollmentRequired ?? isTwoFactorEnrollmentRequired)(user)) {
    return { ok: false, error: { code: TWO_FACTOR_ENROLLMENT_REQUIRED_CODE } };
  }
  user.id = String(user._id);
  return { ok: true, user: user as IUser & { id: string } };
}

export function isDeviceAccessToken(token: string | null | undefined): token is string {
  return typeof token === 'string' && token.startsWith(DEVICE_ACCESS_TOKEN_PREFIX);
}

/** Cheap prefix check so JWT and API-key requests never pay for a device-session lookup. */
export function isDeviceAccessRequest(req: Pick<Request, 'headers'>): boolean {
  const header = req.headers.authorization;
  return isDeviceAccessToken(extractBearerToken(Array.isArray(header) ? header[0] : header));
}

export async function authenticateDeviceToken(
  deps: DeviceTokenAuthDeps,
  token: string,
): Promise<DeviceTokenAuthResult> {
  const session = await deps.findDeviceSessionByAccessToken(token);
  if (!session) {
    return { ok: false, error: { code: 'invalid_token' } };
  }
  const check = await checkDeviceGrant(deps, session);
  if (!check.ok) {
    return check;
  }
  return { ok: true, user: check.user, session };
}

const FAILURE_STATUS: Record<DeviceGrantFailureCode, number> = {
  invalid_token: 401,
  account_deletion_in_progress: 409,
  [TWO_FACTOR_ENROLLMENT_REQUIRED_CODE]: 403,
};

const FAILURE_MESSAGE: Record<DeviceGrantFailureCode, string> = {
  invalid_token: 'Invalid or expired access token',
  account_deletion_in_progress: 'Account deletion is in progress',
  [TWO_FACTOR_ENROLLMENT_REQUIRED_CODE]:
    'Two-factor authentication must be enabled for this account',
};

export interface DeviceBearerOptions {
  /**
   * `flat` matches `requireJwtAuth` (`{ message, code }`); `nested` matches the OpenAI-compatible
   * Remote Agents API (`{ error: { message, type, code } }`).
   */
  envelope: 'flat' | 'nested';
}

function sendFailure(
  res: Response,
  envelope: DeviceBearerOptions['envelope'],
  status: number,
  code: string,
  message: string,
): void {
  if (status === 401) {
    res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
  }
  if (envelope === 'nested') {
    let type = 'permission_error';
    if (status === 401) {
      type = 'invalid_request_error';
    } else if (status >= 500) {
      type = 'server_error';
    }
    res.status(status).json({ error: { message, type, code } });
    return;
  }
  res.status(status).json({ message, code });
}

/**
 * Authenticates a device access token from the `Authorization` header, sets `req.user` and
 * `req.authStrategy = 'device'`, then calls `next()`. Callers route here only when
 * `isDeviceAccessRequest` matched, so a failure is final rather than a fallthrough.
 */
export function createDeviceBearerAuth(
  deps: DeviceTokenAuthDeps,
  options: DeviceBearerOptions,
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!isDeviceAccessToken(token)) {
      sendFailure(res, options.envelope, 401, 'invalid_token', FAILURE_MESSAGE.invalid_token);
      return;
    }
    let result: DeviceTokenAuthResult;
    try {
      result = await authenticateDeviceToken(deps, token);
    } catch (error) {
      logger.error('[deviceBearerAuth] Error validating device token', getSafeErrorMetadata(error));
      sendFailure(
        res,
        options.envelope,
        500,
        'internal_error',
        'Internal server error during authentication',
      );
      return;
    }
    if (!result.ok) {
      const { code } = result.error;
      sendFailure(res, options.envelope, FAILURE_STATUS[code], code, FAILURE_MESSAGE[code]);
      return;
    }
    const authed = req as Request & { authStrategy?: string; deviceSessionId?: string };
    authed.user = result.user;
    authed.authStrategy = DEVICE_AUTH_STRATEGY;
    authed.deviceSessionId = result.session.sessionId;
    next();
  };
}
