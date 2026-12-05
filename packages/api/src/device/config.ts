import { getTenantId } from '@librechat/data-schemas';
import { deviceAuthConfigSchema } from 'librechat-data-provider';
import type { TDeviceAuthConfig } from 'librechat-data-provider';

export type DeviceAuthConfig = TDeviceAuthConfig;

/** Returns the effective config when the grant is enabled, otherwise `null`. */
export function resolveDeviceAuthConfig(
  config: Partial<DeviceAuthConfig> | undefined,
): DeviceAuthConfig | null {
  if (config?.enabled !== true) {
    return null;
  }
  return deviceAuthConfigSchema.parse(config);
}

export function findDeviceClient(
  config: DeviceAuthConfig,
  clientId: unknown,
): DeviceAuthConfig['clients'][number] | undefined {
  if (typeof clientId !== 'string') {
    return undefined;
  }
  return config.clients.find((client) => client.id === clientId);
}

const SCOPE_TOKEN = /^[\w:.-]{1,64}$/;
const MAX_SCOPES = 20;

/** Splits, validates and de-duplicates an OAuth scope string; `null` when it is malformed. */
export function parseScope(scope: unknown): string[] | null {
  if (scope == null || scope === '') {
    return [];
  }
  if (typeof scope !== 'string') {
    return null;
  }
  const scopes = [...new Set(scope.trim().split(/\s+/).filter(Boolean))];
  if (scopes.length > MAX_SCOPES || !scopes.every((item) => SCOPE_TOKEN.test(item))) {
    return null;
  }
  return scopes;
}

/** `ABCDEFGH` -> `ABCD-EFGH`, the form RFC 8628 recommends showing to the user. */
export function formatUserCode(userCode: string): string {
  return `${userCode.slice(0, 4)}-${userCode.slice(4)}`;
}

type LoadAppConfig = (options: {
  tenantId?: string;
  baseOnly?: boolean;
}) => Promise<{ deviceAuth?: Partial<DeviceAuthConfig> } | undefined>;

/**
 * Loads `deviceAuth` for an explicit tenant, else for the request's pre-auth tenant context,
 * else from the base YAML config.
 */
export function createDeviceConfigLoader(
  getAppConfig: LoadAppConfig,
): (tenantId?: string) => Promise<Partial<DeviceAuthConfig> | undefined> {
  return async (tenantId) => {
    const scope = tenantId ?? getTenantId();
    const config = await getAppConfig(scope ? { tenantId: scope } : { baseOnly: true });
    return config?.deviceAuth;
  };
}
