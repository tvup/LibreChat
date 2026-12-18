import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TModelsConfig } from 'librechat-data-provider';
import type { ServerRequest } from '~/types';
import { setDisabledModels, withModelOverrides } from './modelOverrideService';

jest.mock('~/endpoints/config/defaults', () => ({
  loadDefaultEndpointModels: jest.fn(async () => ({ openAI: ['gpt-a', 'gpt-b'] })),
}));

let server: MongoMemoryServer;
const req = {} as ServerRequest;

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await server.stop();
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
});

describe('withModelOverrides', () => {
  const catalog: TModelsConfig = { openAI: ['gpt-a', 'gpt-b'], groq: ['llama'] };
  const loaders = () =>
    withModelOverrides({
      loadDefaultModels: jest.fn(async () => catalog),
      loadConfigModels: jest.fn(async () => catalog),
    });

  it('returns every catalog unchanged when nothing is disabled', async () => {
    const wrapped = loaders();
    expect(await wrapped.loadDefaultModels(req)).toEqual(catalog);
    expect(await wrapped.loadConfigModels(req, 'openAI')).toEqual(catalog);
  });

  it('removes disabled models from every loader, keeping the endpoints', async () => {
    await setDisabledModels('openAI', ['gpt-b']);
    const wrapped = loaders();
    const expected = { openAI: ['gpt-a'], groq: ['llama'] };

    expect(await wrapped.loadDefaultModels(req)).toEqual(expected);
    expect(await wrapped.loadConfigModels(req, 'openAI')).toEqual(expected);
    expect(await wrapped.loadDefaultEndpointModels(req, {} as never, 'openAI')).toEqual({
      openAI: ['gpt-a'],
    });
  });

  it('passes the loader its arguments', async () => {
    const loadConfigModels = jest.fn(async () => catalog);
    const wrapped = withModelOverrides({ loadDefaultModels: jest.fn(), loadConfigModels });
    await wrapped.loadConfigModels(req, 'groq', { strictDiscovery: true });
    expect(loadConfigModels).toHaveBeenCalledWith(req, 'groq', { strictDiscovery: true });
  });
});
