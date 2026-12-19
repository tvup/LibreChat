import React from 'react';
import { dataService } from 'librechat-data-provider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TDeviceSession } from 'librechat-data-provider';
import mockTranslations from '~/locales/en/translation.json';
import List from '../List';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: keyof typeof mockTranslations, options?: { 0?: string }) =>
    mockTranslations[key]?.replace('{{0}}', options?.[0] ?? ''),
}));
jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      getDeviceSessions: jest.fn(),
      revokeDeviceSession: jest.fn(),
    },
  };
});

const session: TDeviceSession = {
  id: 'session-1',
  clientId: 'lcc',
  clientName: 'lcc CLI',
  scopes: ['openid'],
  grantedAt: '2026-11-01T00:00:00.000Z',
  lastUsedAt: new Date().toISOString(),
  expiresAt: '2026-12-31T00:00:00.000Z',
};

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, cacheTime: 0 }, mutations: { retry: false } },
    logger: { log: console.log, warn: console.warn, error: () => undefined },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <List />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
});

it('shows a loading state', () => {
  jest.mocked(dataService.getDeviceSessions).mockReturnValue(new Promise(() => undefined));
  setup();
  expect(screen.getByTestId('device-sessions-loading')).toBeInTheDocument();
});

it('shows an empty state', async () => {
  jest.mocked(dataService.getDeviceSessions).mockResolvedValue([]);
  setup();
  expect(
    await screen.findByText(mockTranslations.com_ui_device_sessions_empty),
  ).toBeInTheDocument();
});

it('offers a retry when loading fails', async () => {
  jest
    .mocked(dataService.getDeviceSessions)
    .mockRejectedValueOnce(new Error('boom'))
    .mockResolvedValueOnce([session]);
  setup();
  fireEvent.click(await screen.findByRole('button', { name: mockTranslations.com_ui_retry }));
  expect(await screen.findByText('lcc CLI')).toBeInTheDocument();
});

it('signs a device out and refreshes the list', async () => {
  jest
    .mocked(dataService.getDeviceSessions)
    .mockResolvedValueOnce([session])
    .mockResolvedValueOnce([]);
  jest.mocked(dataService.revokeDeviceSession).mockResolvedValue(undefined);
  setup();
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out lcc CLI' }));
  await waitFor(() => expect(dataService.revokeDeviceSession).toHaveBeenCalledWith('session-1'));
  expect(
    await screen.findByText(mockTranslations.com_ui_device_sessions_empty),
  ).toBeInTheDocument();
});

it('reports a failed sign-out', async () => {
  jest.mocked(dataService.getDeviceSessions).mockResolvedValue([session]);
  jest.mocked(dataService.revokeDeviceSession).mockRejectedValue(new Error('boom'));
  setup();
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out lcc CLI' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    mockTranslations.com_ui_device_revoke_failed,
  );
});
