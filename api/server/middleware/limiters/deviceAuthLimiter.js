const rateLimit = require('express-rate-limit');
const { limiterCache, removePorts } = require('@librechat/api');

/** Generous enough for RFC 8628 polling (one request per `interval`), tight enough to bound code minting. */
const { DEVICE_AUTH_WINDOW = 5, DEVICE_AUTH_MAX = 200 } = process.env;
const windowMs = DEVICE_AUTH_WINDOW * 60 * 1000;

const deviceAuthLimiter = rateLimit({
  windowMs,
  max: DEVICE_AUTH_MAX,
  keyGenerator: removePorts,
  store: limiterCache('device_auth_limiter'),
  handler: (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(429).json({ error: 'slow_down', error_description: 'Too many requests' });
  },
});

module.exports = deviceAuthLimiter;
