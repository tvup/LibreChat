const express = require('express');
const { requireAdmin } = require('@librechat/api');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const middleware = require('~/server/middleware');

const requireAdminAccess = requireCapability(SystemCapabilities.ACCESS_ADMIN);
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Any role with ACCESS_ADMIN may view the fork's admin pages; changing anything takes ADMIN. */
const requireForkAdmin = (req, res, next) =>
  READ_METHODS.has(req.method) ? requireAdminAccess(req, res, next) : requireAdmin(req, res, next);

const router = express.Router();

// Auth routes (some don't require admin, e.g. login)
router.use('/', require('./auth'));

// Return from impersonation — requires JWT but NOT admin (since the impersonated user isn't admin)
router.post('/impersonate/return', middleware.requireJwtAuth, async (req, res) => {
  try {
    const adminUserId = req.cookies?.impersonate_admin_id;
    if (!adminUserId) {
      return res.status(400).json({ message: 'No active impersonation session' });
    }

    const User = require('mongoose').models.User;
    const { SystemRoles } = require('librechat-data-provider');
    const adminUser = await User.findById(adminUserId).lean();
    if (!adminUser || adminUser.role !== SystemRoles.ADMIN) {
      return res.status(403).json({ message: 'Invalid admin user' });
    }

    const { setAuthTokens } = require('~/server/services/AuthService');
    const token = await setAuthTokens(adminUserId, res);

    res.clearCookie('impersonate_admin_id');
    res.status(200).json({ token });
  } catch {
    res.status(500).json({ message: 'Error returning from impersonation' });
  }
});

/**
 * Upstream's admin routes authenticate and gate themselves with capabilities, so a role granted
 * those capabilities can use them without being ADMIN.
 */
router.use('/users', require('./users'));
router.use('/roles', require('./roles'));
router.use('/config', require('./config'));
router.use('/grants', require('./grants'));
router.use('/groups', require('./groups'));
router.use('/skills', require('./skills'));
router.use('/code-environments', require('./code'));
router.use('/langfuse', require('./langfuse'));
router.use('/audit-log', require('./audit'));
router.use('/events', require('./events'));

/** The fork's own admin routes: readable with ACCESS_ADMIN, writable by the ADMIN role only. */
router.use(middleware.requireJwtAuth);
router.use(requireForkAdmin);

router.use('/dashboard', require('./dashboard'));
router.use('/banners', require('./banners'));
router.use('/conversations', require('./conversations'));
router.use('/files', require('./files'));
router.use('/sessions', require('./sessions'));
router.use('/logs', require('./logs'));
router.use('/endpoints', require('./endpoints'));
router.use('/mcp', require('./mcp'));
router.use('/transactions', require('./transactions'));
router.use('/social-mappings', require('./socialMappings'));
router.use('/models', require('./models'));

module.exports = router;
