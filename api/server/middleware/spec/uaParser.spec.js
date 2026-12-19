const { DEVICE_ACCESS_TOKEN_PREFIX } = require('@librechat/data-schemas');

jest.mock('../../../cache', () => ({ logViolation: jest.fn() }));

const { logViolation } = require('../../../cache');
const uaParser = require('../uaParser');

const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const CLI = 'lc (LibreChat Code)';

const run = async ({ agent, authorization, user }) => {
  const req = { headers: { 'user-agent': agent, authorization }, user };
  const res = {
    status: jest.fn().mockReturnThis(),
    setHeader: jest.fn(),
    write: jest.fn(),
    end: jest.fn(),
  };
  const next = jest.fn();
  await uaParser(req, res, next);
  return { next, res };
};

describe('uaParser', () => {
  beforeEach(() => jest.clearAllMocks());

  it('lets a browser through', async () => {
    const { next } = await run({ agent: BROWSER, user: { id: 'u1' } });
    expect(next).toHaveBeenCalled();
    expect(logViolation).not.toHaveBeenCalled();
  });

  it('lets an authenticated device-flow client through', async () => {
    const { next } = await run({
      agent: CLI,
      authorization: `Bearer ${DEVICE_ACCESS_TOKEN_PREFIX}abc`,
      user: { id: 'u1' },
    });
    expect(next).toHaveBeenCalled();
    expect(logViolation).not.toHaveBeenCalled();
  });

  it('refuses a device-looking token that no auth accepted', async () => {
    const { next } = await run({
      agent: CLI,
      authorization: `Bearer ${DEVICE_ACCESS_TOKEN_PREFIX}forged`,
    });
    expect(next).not.toHaveBeenCalled();
    expect(logViolation).toHaveBeenCalled();
  });

  it('refuses a non-browser client with an ordinary JWT', async () => {
    const { next } = await run({
      agent: 'curl/8.5.0',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.sig',
      user: { id: 'u1' },
    });
    expect(next).not.toHaveBeenCalled();
    expect(logViolation).toHaveBeenCalled();
  });
});
