const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { createTtsCache } = require('./ttsCache');

jest.mock('@librechat/data-schemas', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const read = async (stream) => {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString();
};

/** Waits for the recording the cache writes after a stream ends. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** A provider that answers every request with `audio:<input>` and counts the requests. */
function fakeService(fail = false) {
  class Service {
    async ttsRequest(provider, schema, { input }) {
      Service.calls++;
      if (fail) {
        return {
          data: new Readable({
            read() {
              this.destroy(new Error('provider dropped the stream'));
            },
          }),
        };
      }
      return { data: Readable.from([Buffer.from('audio:'), Buffer.from(input)]) };
    }
  }
  Service.calls = 0;
  return Service;
}

describe('ttsCache', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-cache-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const request = (service, input, voice = 'v1', provider = 'elevenlabs') =>
    new service().ttsRequest(provider, {}, { input, voice, stream: true }, [], {});

  it('asks the provider once for the same text and voice, then plays it from disk', async () => {
    const Service = fakeService();
    createTtsCache({ dir, getDays: async () => 30 }).install(Service);

    expect(await read((await request(Service, 'hej')).data)).toBe('audio:hej');
    await settle();
    expect(await read((await request(Service, 'hej')).data)).toBe('audio:hej');
    expect(Service.calls).toBe(1);
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });

  it('keeps recordings apart by text, voice and provider', async () => {
    const Service = fakeService();
    createTtsCache({ dir, getDays: async () => 30 }).install(Service);

    for (const [input, voice, provider] of [
      ['hej', 'v1', 'elevenlabs'],
      ['hej', 'v2', 'elevenlabs'],
      ['hej', 'v1', 'openai'],
      ['farvel', 'v1', 'elevenlabs'],
    ]) {
      await read((await request(Service, input, voice, provider)).data);
      await settle();
    }
    expect(Service.calls).toBe(4);
    expect(fs.readdirSync(dir)).toHaveLength(4);
  });

  it('stores nothing and asks every time when the age is 0', async () => {
    const Service = fakeService();
    createTtsCache({ dir, getDays: async () => 0 }).install(Service);

    await read((await request(Service, 'hej')).data);
    await settle();
    await read((await request(Service, 'hej')).data);
    expect(Service.calls).toBe(2);
    expect(fs.readdirSync(dir)).toHaveLength(0);
  });

  it('uses 30 days when the age is not configured', async () => {
    const Service = fakeService();
    createTtsCache({ dir, getDays: async () => undefined }).install(Service);

    await read((await request(Service, 'hej')).data);
    await settle();
    await read((await request(Service, 'hej')).data);
    expect(Service.calls).toBe(1);
  });

  it('does not store a stream that fails', async () => {
    const Service = fakeService(true);
    createTtsCache({ dir, getDays: async () => 30 }).install(Service);

    await expect(read((await request(Service, 'hej')).data)).rejects.toThrow('dropped');
    await settle();
    expect(fs.readdirSync(dir)).toHaveLength(0);
  });

  it('removes recordings unused for longer than the age', async () => {
    const cache = createTtsCache({ dir, getDays: async () => 1 });
    const old = path.join(dir, 'old.mp3');
    const fresh = path.join(dir, 'fresh.mp3');
    fs.writeFileSync(old, 'x');
    fs.writeFileSync(fresh, 'x');
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    fs.utimesSync(old, twoDaysAgo, twoDaysAgo);

    expect(await cache.cleanup()).toBe(1);
    expect(fs.readdirSync(dir)).toEqual(['fresh.mp3']);
  });

  it('reports false and leaves the class alone when there is no ttsRequest', () => {
    class Renamed {}
    expect(createTtsCache({ dir, getDays: async () => 30 }).install(Renamed)).toBe(false);
    expect(Renamed.prototype.ttsRequest).toBeUndefined();
  });
});
