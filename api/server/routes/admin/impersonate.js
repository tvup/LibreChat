const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const { standardCache } = require('@librechat/api');
const { logger } = require('@librechat/data-schemas');
const { SystemRoles } = require('librechat-data-provider');
const { setAuthTokens } = require('~/server/services/AuthService');

/**
 * Impersonation across origins. The admin GUI runs on its own subdomain, and a site cannot set
 * cookies for another, so the admin's request only issues a one-time code. The browser then
 * opens `/api/admin/impersonate/:code` on the chat origin, which redeems the code and sets the
 * impersonated user's session there.
 *
 * Returning takes a second one-time value, set as a cookie at redemption and held on the server
 * like the code, never a bare user id a client could write itself.
 */
const CODE_TTL = 60 * 1000;
const RETURN_TTL = 24 * 60 * 60;
const RETURN_COOKIE = 'impersonate_return';
const LEGACY_COOKIE = 'impersonate_admin_id';

const codes = standardCache('FORK_IMPERSONATE_CODES', CODE_TTL);

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
};

/** Stores who may become whom for one use within `ttl`; returns the value that redeems it. */
async function store(entry, ttl) {
  const code = crypto.randomBytes(32).toString('base64url');
  await codes.set(code, entry, ttl);
  return code;
}

/** A code for the chat origin to redeem, issued to an admin who impersonates `userId`. */
const issue = (adminId, userId) => store({ adminId, userId, returning: false }, CODE_TTL);

/**
 * Takes a value once: a second use, one after it expired, or a code offered where a return is
 * expected (or the reverse) finds nothing, and the last leaves the value in place.
 */
async function take(code, returning) {
  if (typeof code !== 'string' || !/^[\w-]{43}$/.test(code)) {
    return null;
  }
  const entry = await codes.get(code);
  if (!entry || entry.returning !== returning || !(await codes.delete(code))) {
    return null;
  }
  return entry;
}

async function isAdmin(id) {
  const user = await mongoose.models.User.findById(id, { role: 1 }).lean();
  return user?.role === SystemRoles.ADMIN;
}

const router = express.Router();

/** Ends an impersonation on this origin: the admin's own session is restored. */
router.get('/return', async (req, res) => {
  res.clearCookie(LEGACY_COOKIE);
  try {
    const entry = await take(req.cookies?.[RETURN_COOKIE], true);
    res.clearCookie(RETURN_COOKIE);
    if (!entry || !(await isAdmin(entry.adminId))) {
      return res.redirect('/');
    }
    await setAuthTokens(entry.adminId, res, null, req);
    logger.info(`[impersonate] ${entry.adminId} returned from ${entry.userId}`);
    return res.redirect('/');
  } catch (error) {
    logger.error('[impersonate] Return failed', error);
    return res.status(500).send('Returning from impersonation failed.');
  }
});

/** Redeems a code: the browser carries the impersonated user's session on this origin. */
router.get('/:code', async (req, res) => {
  try {
    const entry = await take(req.params.code, false);
    if (!entry || !(await isAdmin(entry.adminId))) {
      return res.status(410).send('This impersonation link has expired or was already used.');
    }
    await setAuthTokens(entry.userId, res, null, req);
    const proof = await store({ ...entry, returning: true }, RETURN_TTL * 1000);
    res.clearCookie(LEGACY_COOKIE);
    res.cookie(RETURN_COOKIE, proof, { ...cookieOptions, maxAge: RETURN_TTL * 1000 });
    logger.info(`[impersonate] ${entry.adminId} is impersonating ${entry.userId}`);
    return res.redirect('/');
  } catch (error) {
    logger.error('[impersonate] Redemption failed', error);
    return res.status(500).send('Impersonation failed.');
  }
});

module.exports = { router, issue };
