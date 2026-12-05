const {
  createDeviceBearerAuth,
  createDeviceConfigLoader,
  createDeviceOAuthHandlers,
  createDeviceApprovalHandlers,
} = require('@librechat/api');
const { getAppConfig } = require('~/server/services/Config');
const db = require('~/models');

const getDeviceAuthConfig = createDeviceConfigLoader(getAppConfig);

const grantDeps = {
  findUser: db.findUser,
  isPrincipalActive: db.isAgentTriggerPrincipalActive,
  getConfig: getDeviceAuthConfig,
};

const tokenAuthDeps = {
  ...grantDeps,
  findDeviceSessionByAccessToken: db.findDeviceSessionByAccessToken,
};

/** For `requireJwtAuth` routes: `{ message, code }` errors. */
const deviceBearerAuth = createDeviceBearerAuth(tokenAuthDeps, { envelope: 'flat' });
/** For the OpenAI-compatible Remote Agents API: `{ error: { message, type, code } }` errors. */
const remoteDeviceBearerAuth = createDeviceBearerAuth(tokenAuthDeps, { envelope: 'nested' });

const deviceOAuthHandlers = createDeviceOAuthHandlers({
  ...grantDeps,
  methods: db,
  verificationUri: `${(process.env.DOMAIN_CLIENT || '').replace(/\/+$/, '')}/device`,
});

const deviceApprovalHandlers = createDeviceApprovalHandlers({
  methods: db,
  getConfig: (req) => getDeviceAuthConfig(req.user?.tenantId),
});

module.exports = {
  deviceBearerAuth,
  remoteDeviceBearerAuth,
  deviceOAuthHandlers,
  deviceApprovalHandlers,
};
