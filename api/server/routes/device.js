const express = require('express');
const { deviceApprovalHandlers } = require('~/server/services/DeviceAuth');
const { requireJwtAuth } = require('~/server/middleware');

const router = express.Router();

router.use(requireJwtAuth);
router.get('/authorizations/:userCode', deviceApprovalHandlers.getAuthorization);
router.post('/authorizations/:userCode', deviceApprovalHandlers.decideAuthorization);
router.get('/sessions', deviceApprovalHandlers.listSessions);
router.delete('/sessions/:id', deviceApprovalHandlers.deleteSession);

module.exports = router;
