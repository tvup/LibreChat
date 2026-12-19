const express = require('express');
const { adminLogService, isEnabled } = require('@librechat/api');

const router = express.Router();

// Temporary debug endpoint - REMOVE AFTER DEBUGGING
router.get('/debug-stores', async (req, res) => {
  try {
    const getLogStores = require('~/cache/getLogStores');
    const { ViolationTypes } = require('librechat-data-provider');
    const debug = {};

    for (const vt of Object.values(ViolationTypes)) {
      try {
        const store = getLogStores(vt);
        const inner = store.opts?.store;
        debug[vt] = {
          storeType: inner?.constructor?.name,
          hasSize: typeof inner?.size,
          sizeValue: inner?.size,
          hasKeys: typeof inner?.keys,
          storeKeys:
            inner && typeof inner.keys === 'function' ? Array.from(inner.keys()).slice(0, 5) : [],
          optsKeys: Object.keys(store.opts || {}),
        };
      } catch (e) {
        debug[vt] = { error: e.message };
      }
    }
    res.json(debug);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/** Iterates a Keyv store, yielding [key, value] with the namespace prefix removed. */
async function* iterateStore(store) {
  if (typeof store.iterator === 'function') {
    yield* store.iterator();
    return;
  }
  const innerStore = store.opts?.store;
  if (innerStore && typeof innerStore.iterator === 'function') {
    yield* innerStore.iterator(store.opts?.namespace);
  }
}

/**
 * Violation stores hold numeric scores per user. Some share their namespace with
 * non-violation data (e.g. convo_access caches "authorized" access markers), so
 * only finite numbers count as violations.
 */
const isViolationScore = (value) =>
  value !== null &&
  value !== '' &&
  Number.isFinite(typeof value === 'number' ? value : Number(value));

/** Strips a `type:` prefix (used when USE_REDIS is enabled) from a violation key. */
const keyToUserId = (key, type) => {
  let str = String(key);
  const prefix = `${type}:`;
  if (str.startsWith(prefix)) {
    str = str.slice(prefix.length);
  }
  return str.replace(/^:+/, '').split(':')[0];
};

/**
 * Where each violation type gets the score it adds toward a ban, mirroring the
 * logViolation call sites. A type logged from several places lists one getter per
 * place; `undefined` means logViolation's default score of 1.
 */
const SCORE_SOURCES = {
  logins: [
    (e) => e.LOGIN_VIOLATION_SCORE,
    (e) => e.TWO_FACTOR_TEMP_VIOLATION_SCORE ?? e.LOGIN_VIOLATION_SCORE,
    (e) =>
      e.TWO_FACTOR_SETUP_VIOLATION_SCORE ??
      e.TWO_FACTOR_TEMP_VIOLATION_SCORE ??
      e.LOGIN_VIOLATION_SCORE,
  ],
  registrations: [(e) => e.REGISTRATION_VIOLATION_SCORE],
  reset_password_limit: [
    (e) => e.RESET_PASSWORD_VIOLATION_SCORE,
    (e) => e.RESET_PASSWORD_SUBMISSION_VIOLATION_SCORE,
  ],
  verify_email_limit: [
    (e) => e.VERIFY_EMAIL_VIOLATION_SCORE,
    (e) => e.VERIFY_EMAIL_SUBMISSION_VIOLATION_SCORE,
    (e) => e.EMAIL_CHANGE_VIOLATION_SCORE,
    (e) => e.EMAIL_CHANGE_SUBMISSION_IP_VIOLATION_SCORE,
  ],
  concurrent: [(e) => e.CONCURRENT_VIOLATION_SCORE],
  non_browser: [(e) => e.NON_BROWSER_VIOLATION_SCORE ?? 20],
  message_limit: [(e) => e.MESSAGE_VIOLATION_SCORE],
  token_balance: [() => 0],
  tts_limit: [(e) => e.TTS_VIOLATION_SCORE],
  stt_limit: [(e) => e.STT_VIOLATION_SCORE],
  convo_access: [(e) => e.CONVO_ACCESS_VIOLATION_SCORE ?? 0],
  share_limit: [(e) => e.SHARE_VIOLATION_SCORE ?? 0],
  tool_call_limit: [(e) => e.TOOL_CALL_VIOLATION_SCORE],
  file_upload_limit: [
    (e) => e.FILE_UPLOAD_VIOLATION_SCORE,
    (e) => e.FORK_VIOLATION_SCORE,
    (e) => e.IMPORT_VIOLATION_SCORE,
  ],
  illegal_model_request: [(e) => e.ILLEGAL_MODEL_REQ_SCORE ?? 1],
};

/** Highest score a violation type can add, or null for types that are not scored (general, ban). */
const getViolationScore = (type) => {
  const sources = SCORE_SOURCES[type];
  if (!sources) {
    return null;
  }
  return Math.max(
    ...sources.map((get) => {
      const raw = get(process.env);
      const score = raw === undefined ? 1 : Number(raw);
      return Number.isFinite(score) ? score : 1;
    }),
  );
};

router.get('/violations', async (req, res) => {
  try {
    const getLogStores = require('~/cache/getLogStores');
    const { ViolationTypes } = require('librechat-data-provider');
    const results = [];

    for (const violationType of Object.values(ViolationTypes)) {
      try {
        let count = 0;
        for await (const [, value] of iterateStore(getLogStores(violationType))) {
          if (violationType === ViolationTypes.GENERAL || isViolationScore(value)) {
            count++;
          }
        }

        results.push({ type: violationType, count, score: getViolationScore(violationType) });
      } catch {
        results.push({ type: violationType, count: 0, score: getViolationScore(violationType) });
      }
    }

    const banEnabled = isEnabled(process.env.BAN_VIOLATIONS);
    res
      .status(200)
      .json(
        results
          .map((r) => ({ ...r, banRelevant: banEnabled && r.score !== null && r.score > 0 }))
          .sort((a, b) => b.count - a.count),
      );
  } catch {
    res.status(500).json({ message: 'Error fetching violation logs' });
  }
});

router.get('/violations/:type', async (req, res) => {
  try {
    const getLogStores = require('~/cache/getLogStores');
    const { ViolationTypes } = require('librechat-data-provider');
    const { type } = req.params;

    if (!Object.values(ViolationTypes).includes(type)) {
      return res.status(400).json({ message: 'Unknown violation type' });
    }

    const counts = new Map();
    if (type !== ViolationTypes.GENERAL) {
      try {
        for await (const [key, value] of iterateStore(getLogStores(type))) {
          if (!isViolationScore(value)) {
            continue;
          }
          const count = Number(value);
          const userId = keyToUserId(key, type);
          counts.set(userId, (counts.get(userId) ?? 0) + count);
        }
      } catch {
        /* store not iterable — counts stay empty */
      }
    }

    const entries = [];
    for await (const [key, value] of iterateStore(getLogStores(ViolationTypes.GENERAL))) {
      if (!Array.isArray(value)) {
        continue;
      }
      const userId = keyToUserId(keyToUserId(key, 'violations'), type);
      for (const entry of value) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        if (type !== ViolationTypes.GENERAL && entry.type !== type) {
          continue;
        }
        entries.push({ ...entry, userId });
      }
    }
    entries.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));

    const userIds = new Set([...counts.keys(), ...entries.map((e) => e.userId)]);
    const mongoose = require('mongoose');
    const validIds = [...userIds].filter((id) => mongoose.Types.ObjectId.isValid(id));
    const users = validIds.length
      ? await mongoose.models.User.find({ _id: { $in: validIds } })
          .select('name username email')
          .lean()
      : [];
    const userMap = new Map(
      users.map((u) => [
        u._id.toString(),
        { name: u.name ?? null, username: u.username ?? null, email: u.email ?? null },
      ]),
    );

    const userSummaries = [...userIds]
      .map((userId) => ({
        userId,
        user: userMap.get(userId) ?? null,
        count: counts.get(userId) ?? null,
        entries: entries.filter((e) => e.userId === userId).length,
        lastDate: entries.find((e) => e.userId === userId)?.date ?? null,
      }))
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || b.entries - a.entries);

    res.status(200).json({
      type,
      users: userSummaries,
      entries: entries.map((e) => ({ ...e, user: userMap.get(e.userId) ?? null })),
    });
  } catch {
    res.status(500).json({ message: 'Error fetching violation details' });
  }
});

router.get('/system-info', async (req, res) => {
  try {
    const info = adminLogService.getSystemInfo();
    res.status(200).json(info);
  } catch {
    res.status(500).json({ message: 'Error fetching system info' });
  }
});

module.exports = router;
