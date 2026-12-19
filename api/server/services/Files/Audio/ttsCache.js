const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Transform, pipeline } = require('stream');
const { logger } = require('@librechat/data-schemas');

/**
 * Fork: a server-side cache of read-aloud audio, so the same text in the same voice is paid for
 * once. Upstream's `cacheMaxEntries` keeps recordings only in a browser tab; this one keeps them
 * on disk for every user, for `speech.tts.cacheMaxAgeDays` days after their last use (30 when
 * unset, 0 turns it off).
 *
 * It wraps `TTSService.prototype.ttsRequest` instead of editing upstream's TTSService, so that
 * file stays upstream's. Only complete streams are stored: one that fails or is cut off is not.
 */
const DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const defaultDir = () =>
  path.resolve(process.env.TTS_CACHE_DIR || path.join(process.cwd(), 'data', 'tts-cache'));

function createTtsCache({ dir = defaultDir(), getDays }) {
  const fsp = fs.promises;

  const maxAgeMs = async () => {
    const days = await getDays();
    return (typeof days === 'number' && days >= 0 ? days : DEFAULT_DAYS) * DAY_MS;
  };

  const fileFor = (provider, voice, input) =>
    path.join(
      dir,
      `${crypto.createHash('sha256').update(`${provider}:${voice}:${input}`).digest('hex')}.mp3`,
    );

  /** A fresh recording as a stream, or null; a hit counts as a use and restarts its age. */
  async function read(file, maxAge) {
    try {
      const stats = await fsp.stat(file);
      if (Date.now() - stats.mtimeMs > maxAge) {
        await fsp.unlink(file).catch(() => {});
        return null;
      }
      const now = new Date();
      await fsp.utimes(file, now, now).catch(() => {});
      return fs.createReadStream(file);
    } catch {
      return null;
    }
  }

  /** Passes the audio through and stores it once the stream has ended. */
  function recorder(file) {
    const chunks = [];
    return new Transform({
      transform(chunk, _encoding, callback) {
        chunks.push(chunk);
        callback(null, chunk);
      },
      flush(callback) {
        const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
        fsp
          .mkdir(dir, { recursive: true })
          .then(() => fsp.writeFile(temp, Buffer.concat(chunks)))
          .then(() => fsp.rename(temp, file))
          .catch((error) => {
            logger.error(`[TTS Cache] Write failed: ${error.message}`);
            return fsp.unlink(temp).catch(() => {});
          });
        callback();
      },
    });
  }

  /** Removes recordings unused for longer than the configured age. */
  async function cleanup() {
    const maxAge = await maxAgeMs();
    let files;
    try {
      files = await fsp.readdir(dir);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return 0;
      }
      throw error;
    }
    let removed = 0;
    for (const name of files) {
      const file = path.join(dir, name);
      const stats = await fsp.stat(file).catch(() => null);
      if (stats && (maxAge === 0 || Date.now() - stats.mtimeMs > maxAge)) {
        await fsp.unlink(file).catch(() => {});
        removed++;
      }
    }
    if (removed > 0) {
      logger.info(`[TTS Cache] Removed ${removed} expired recordings`);
    }
    return removed;
  }

  /** Wraps `ttsRequest` on the given class; returns false when there is nothing to wrap. */
  function install(TTSService) {
    const original = TTSService?.prototype?.ttsRequest;
    if (typeof original !== 'function') {
      logger.warn('[TTS Cache] TTSService.prototype.ttsRequest not found; the cache is off');
      return false;
    }
    TTSService.prototype.ttsRequest = async function (provider, schema, params, ...rest) {
      const { input, voice, stream = true } = params ?? {};
      const maxAge = await maxAgeMs().catch(() => DEFAULT_DAYS * DAY_MS);
      if (maxAge === 0 || typeof input !== 'string' || !input) {
        return original.call(this, provider, schema, params, ...rest);
      }
      const file = fileFor(provider, voice, input);
      const cached = await read(file, maxAge);
      if (cached) {
        logger.debug(`[TTS Cache] Hit (${input.length} characters)`);
        return { data: cached };
      }
      const response = await original.call(this, provider, schema, params, ...rest);
      if (stream && typeof response?.data?.pipe === 'function') {
        /* pipeline, not pipe: a provider error must still reach the listener, and a listener
         * that goes away must still end the provider's stream. */
        response.data = pipeline(response.data, recorder(file), () => {});
      }
      return response;
    };
    return true;
  }

  return { install, cleanup, dir };
}

/** Installs the cache on upstream's TTSService and tidies the directory daily. */
function installTtsCache({ TTSService, getAppConfig }) {
  const cache = createTtsCache({
    getDays: async () => (await getAppConfig({ baseOnly: true }))?.speech?.tts?.cacheMaxAgeDays,
  });
  if (!cache.install(TTSService)) {
    return null;
  }
  const tidy = () =>
    cache.cleanup().catch((error) => logger.warn(`[TTS Cache] Cleanup failed: ${error.message}`));
  tidy();
  setInterval(tidy, DAY_MS).unref();
  return cache;
}

module.exports = { createTtsCache, installTtsCache };
