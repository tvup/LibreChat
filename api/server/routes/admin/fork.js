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

/** What users wrote, and the logs that echo it, are for the ADMIN role only: other admin roles
 *  (such as JUNIOR_ADMIN) see the counts in `/stats` but not a title, a message or a log entry. */
const requireAdminUnlessStats = (req, res, next) =>
  req.path === '/stats' ? next() : requireAdmin(req, res, next);

const router = express.Router();

/** Redeeming an impersonation code and returning from one happen on the chat origin, signed out
 *  of the admin's session; each proves itself (see ./impersonate). */
router.use('/impersonate', require('./impersonate').router);

/** The fork's user administration; it gates itself (READ_USERS to read, ADMIN to change). */
router.use('/users', require('./accounts'));

/** The fork's own admin routes: readable with ACCESS_ADMIN, writable by the ADMIN role only. */
router.use(middleware.requireJwtAuth);
router.use(requireForkAdmin);

router.use('/dashboard', require('./dashboard'));
router.use('/banners', require('./banners'));
router.use('/conversations', requireAdminUnlessStats, require('./conversations'));
router.use('/files', require('./files'));
router.use('/sessions', require('./sessions'));
router.use('/logs', requireAdmin, require('./logs'));
router.use('/endpoints', require('./endpoints'));
router.use('/mcp', require('./mcp'));
router.use('/transactions', require('./transactions'));
router.use('/social-mappings', require('./socialMappings'));

module.exports = router;
