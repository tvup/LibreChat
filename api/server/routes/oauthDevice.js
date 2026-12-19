const express = require('express');
const { deviceOAuthHandlers } = require('~/server/services/DeviceAuth');
const deviceAuthLimiter = require('~/server/middleware/limiters/deviceAuthLimiter');

/**
 * OAuth 2.0 Device Authorization Grant (RFC 8628) for CLI clients.
 * Mounted at `/oauth` ahead of the social-login router so polling is not counted as login attempts.
 */
const router = express.Router();

router.use(deviceAuthLimiter);
router.post('/device/code', deviceOAuthHandlers.deviceCode);
router.post('/token', deviceOAuthHandlers.token);
router.post('/refresh', deviceOAuthHandlers.refresh);
router.post('/revoke', deviceOAuthHandlers.revoke);

module.exports = router;
