const express = require('express');
const { adminLogService } = require('@librechat/api');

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

        results.push({ type: violationType, count });
      } catch {
        results.push({ type: violationType, count: 0 });
      }
    }

    res.status(200).json(results.sort((a, b) => b.count - a.count));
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
