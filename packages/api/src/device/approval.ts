import { logger } from '@librechat/data-schemas';
import type { DeviceAuthMethods } from '@librechat/data-schemas';
import type { Request, Response } from 'express';
import type { DeviceAuthConfig } from './config';
import { resolveDeviceAuthConfig, findDeviceClient, formatUserCode, parseScope } from './config';
import { getSafeErrorMetadata } from '~/utils/errors';
import { DEVICE_AUTH_STRATEGY } from './auth';

export interface DeviceApprovalDeps {
  methods: Pick<
    DeviceAuthMethods,
    | 'getPendingDeviceAuthorization'
    | 'decideDeviceAuthorization'
    | 'listDeviceSessions'
    | 'deleteDeviceSession'
  >;
  /** Resolves `deviceAuth` for the signed-in user's tenant. */
  getConfig: (req: Request) => Promise<Partial<DeviceAuthConfig> | undefined>;
}

type ApprovalRequest = Request & {
  user?: { id?: string; tenantId?: string };
  authStrategy?: string;
};

type ErrorCode =
  | 'device_authorization_disabled'
  | 'device_code_not_found'
  | 'device_session_not_found'
  | 'device_token_not_allowed'
  | 'invalid_request'
  | 'internal_error';

function fail(res: Response, status: number, code: ErrorCode): void {
  res.status(status).json({ code });
}

function clientName(config: DeviceAuthConfig | null, clientId: string): string {
  return (config && findDeviceClient(config, clientId)?.name) || clientId;
}

/**
 * A device token must never approve another device or manage device sessions, or one leaked
 * CLI token could mint more. Only a first-party browser session may.
 */
function rejectDeviceToken(req: ApprovalRequest, res: Response): boolean {
  if (req.authStrategy === DEVICE_AUTH_STRATEGY) {
    fail(res, 403, 'device_token_not_allowed');
    return true;
  }
  return false;
}

export function createDeviceApprovalHandlers(deps: DeviceApprovalDeps): {
  getAuthorization: (req: Request, res: Response) => Promise<void>;
  decideAuthorization: (req: Request, res: Response) => Promise<void>;
  listSessions: (req: Request, res: Response) => Promise<void>;
  deleteSession: (req: Request, res: Response) => Promise<void>;
} {
  async function getAuthorization(baseReq: Request, res: Response): Promise<void> {
    const req = baseReq as ApprovalRequest;
    if (rejectDeviceToken(req, res)) {
      return;
    }
    try {
      const config = resolveDeviceAuthConfig(await deps.getConfig(req));
      if (!config) {
        fail(res, 404, 'device_authorization_disabled');
        return;
      }
      const pending = await deps.methods.getPendingDeviceAuthorization(String(req.params.userCode));
      if (!pending || !findDeviceClient(config, pending.clientId)) {
        fail(res, 404, 'device_code_not_found');
        return;
      }
      res.status(200).json({
        userCode: formatUserCode(
          String(req.params.userCode)
            .toUpperCase()
            .replace(/[^A-Z]/g, ''),
        ),
        clientId: pending.clientId,
        clientName: clientName(config, pending.clientId),
        scopes: parseScope(pending.scope) ?? [],
        expiresAt: pending.expiresAt.toISOString(),
      });
    } catch (error) {
      logger.error('[deviceApproval] Failed to load authorization', getSafeErrorMetadata(error));
      fail(res, 500, 'internal_error');
    }
  }

  async function decideAuthorization(baseReq: Request, res: Response): Promise<void> {
    const req = baseReq as ApprovalRequest;
    if (rejectDeviceToken(req, res)) {
      return;
    }
    const approve = (req.body as { approve?: unknown } | undefined)?.approve;
    if (typeof approve !== 'boolean' || !req.user?.id) {
      fail(res, 400, 'invalid_request');
      return;
    }
    try {
      const config = resolveDeviceAuthConfig(await deps.getConfig(req));
      if (!config) {
        fail(res, 404, 'device_authorization_disabled');
        return;
      }
      const decided = await deps.methods.decideDeviceAuthorization({
        userCode: String(req.params.userCode),
        userId: req.user.id,
        tenantId: req.user.tenantId,
        approve,
      });
      if (!decided) {
        fail(res, 404, 'device_code_not_found');
        return;
      }
      res.status(200).json({ status: approve ? 'approved' : 'denied' });
    } catch (error) {
      logger.error('[deviceApproval] Failed to record decision', getSafeErrorMetadata(error));
      fail(res, 500, 'internal_error');
    }
  }

  /** Listing and revoking stay available when the grant is disabled, so users can clean up. */
  async function listSessions(baseReq: Request, res: Response): Promise<void> {
    const req = baseReq as ApprovalRequest;
    if (rejectDeviceToken(req, res)) {
      return;
    }
    try {
      const [rawConfig, sessions] = await Promise.all([
        deps.getConfig(req),
        deps.methods.listDeviceSessions(String(req.user?.id)),
      ]);
      const config = resolveDeviceAuthConfig(rawConfig);
      res.status(200).json(
        sessions.map((session) => ({
          id: session.id,
          clientId: session.clientId,
          clientName: clientName(config, session.clientId),
          scopes: parseScope(session.scope) ?? [],
          grantedAt: session.grantedAt.toISOString(),
          lastUsedAt: session.lastUsedAt?.toISOString(),
          expiresAt: session.refreshExpiresAt.toISOString(),
        })),
      );
    } catch (error) {
      logger.error('[deviceApproval] Failed to list sessions', getSafeErrorMetadata(error));
      fail(res, 500, 'internal_error');
    }
  }

  async function deleteSession(baseReq: Request, res: Response): Promise<void> {
    const req = baseReq as ApprovalRequest;
    if (rejectDeviceToken(req, res)) {
      return;
    }
    try {
      const deleted = await deps.methods.deleteDeviceSession(
        String(req.params.id),
        String(req.user?.id),
      );
      if (!deleted) {
        fail(res, 404, 'device_session_not_found');
        return;
      }
      res.status(204).end();
    } catch (error) {
      logger.error('[deviceApproval] Failed to revoke session', getSafeErrorMetadata(error));
      fail(res, 500, 'internal_error');
    }
  }

  return { getAuthorization, decideAuthorization, listSessions, deleteSession };
}
