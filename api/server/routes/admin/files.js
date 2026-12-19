const express = require('express');
const { logger } = require('@librechat/data-schemas');
const { FileSources } = require('librechat-data-provider');
const { adminFileService, requireAdmin, resolveDownloadPath } = require('@librechat/api');
const { getStrategyFunctions } = require('~/server/services/Files/strategies');
const { getContentDisposition } = require('~/server/utils/files');
const { getAppConfig } = require('~/server/services/Config');
const { findFileById } = require('~/models');

const router = express.Router();

router.get('/stats', async (req, res) => {
  try {
    const stats = await adminFileService.getFileStats();
    res.status(200).json(stats);
  } catch {
    res.status(500).json({ message: 'Error fetching file stats' });
  }
});

router.get('/', async (req, res) => {
  try {
    const params = {
      search: req.query.search,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      cursor: req.query.cursor,
      userId: req.query.userId,
    };
    const result = await adminFileService.listFiles(params);
    res.status(200).json(result);
  } catch {
    res.status(500).json({ message: 'Error listing files' });
  }
});

/** Types the admin pages may show inline; anything else arrives as a download. */
const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
]);

/**
 * The bytes of any user's file, for the ADMIN role, so the admin pages can show what a user
 * uploaded or generated. The chat serves a file only to its owner, so this is the admin's way in.
 */
router.get('/:fileId/content', requireAdmin, async (req, res) => {
  try {
    const file = await findFileById(req.params.fileId);
    if (!file) {
      return res.status(404).json({ message: 'File not found' });
    }
    const inline = INLINE_TYPES.has(file.type) && req.query.download !== '1';
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader(
      'Content-Disposition',
      inline ? 'inline' : getContentDisposition(file.filename || file.file_id),
    );
    if (file.source === FileSources.text) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.send(file.text ?? '');
    }
    const { getDownloadStream } = getStrategyFunctions(file.source);
    if (!getDownloadStream) {
      return res.status(501).json({ message: 'This file cannot be streamed' });
    }
    req.config ??= await getAppConfig({ baseOnly: true });
    const stream = await getDownloadStream(req, resolveDownloadPath(file));
    stream.on('error', (error) => {
      logger.error(`[admin] Streaming file ${file.file_id} failed: ${error.message}`);
      if (!res.headersSent) {
        res.status(404).json({ message: 'File content not found' });
      } else {
        res.destroy();
      }
    });
    res.setHeader('Content-Type', inline ? file.type : 'application/octet-stream');
    stream.pipe(res);
  } catch (error) {
    logger.error(`[admin] Reading file ${req.params.fileId} failed: ${error.message}`);
    if (!res.headersSent) {
      res.status(500).json({ message: 'Error reading file' });
    }
  }
});

router.delete('/:fileId', async (req, res) => {
  try {
    const result = await adminFileService.deleteFile(req.params.fileId);
    res.status(200).json(result);
  } catch (error) {
    res.status(500).json({ message: error.message || 'Error deleting file' });
  }
});

module.exports = router;
