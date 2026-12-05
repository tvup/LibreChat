/* eslint-disable i18next/no-literal-string */
import React from 'react';
import { AxiosError } from 'axios';
import { RecoilRoot } from 'recoil';
import { dataService } from 'librechat-data-provider';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TDeviceAuthorization } from 'librechat-data-provider';
import type { AxiosResponse } from 'axios';
import mockTranslations from '~/locales/en/translation.json';
import Device, { normalizeUserCode } from '../index';
import store from '~/store';

let mockAuth = {
  isAuthReady: true,
  isAuthenticated: true,
  user: { id: 'user-1', email: 'owner@example.com' },
  logout: jest.fn(),
};

jest.mock('~/hooks/AuthContext', () => ({ useAuthContext: () => mockAuth }));
jest.mock('~/hooks', () => ({
  useLocalize: () => (key: keyof typeof mockTranslations, options?: { 0?: string }) =>
    mockTranslations[key]?.replace('{{0}}', options?.[0] ?? ''),
}));
jest.mock(
  '~/components/Chat/Messages/Content/MarkdownLite',
  () =>
    ({ content }: { content: string }) => <p>{content}</p>,
);
jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      getStartupConfig: jest.fn(),
      getUserTerms: jest.fn(),
      getDeviceAuthorization: jest.fn(),
      decideDeviceAuthorization: jest.fn(),
    },
  };
});

const authorization: TDeviceAuthorization = {
  userCode: 'BCDF-GHJK',
  clientId: 'lcc',
  clientName: 'lcc CLI',
  scopes: ['openid', 'email'],
  expiresAt: '2030-01-01T00:00:00.000Z',
};

function httpError(status: number, code?: string) {
  return new AxiosError('server detail', undefined, undefined, undefined, {
    status,
    data: { code },
  } as AxiosResponse);
}

function setup(path = '/device?user_code=bcdf-ghjk') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, cacheTime: 0 }, mutations: { retry: false } },
    logger: { log: console.log, warn: console.warn, error: () => undefined },
  });
  const router = createMemoryRouter(
    [
      { path: 'device', element: <Device /> },
      { path: 'login', element: <p>Sign-in page</p> },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RecoilRoot
        initializeState={({ set }) => {
          set(store.queriesEnabled, true);
          set(store.user, mockAuth.user as never);
        }}
      >
        <RouterProvider router={router} />
      </RecoilRoot>
    </QueryClientProvider>,
  );
  return { router };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = {
    isAuthReady: true,
    isAuthenticated: true,
    user: { id: 'user-1', email: 'owner@example.com' },
    logout: jest.fn(),
  };
  jest.mocked(dataService.getStartupConfig).mockResolvedValue({ interface: {} } as never);
  jest.mocked(dataService.getDeviceAuthorization).mockResolvedValue(authorization);
});

it('normalizes typed codes to the displayed form', () => {
  expect(normalizeUserCode('bcdfghjk')).toBe('BCDF-GHJK');
  expect(normalizeUserCode('bc df')).toBe('BCDF');
  expect(normalizeUserCode('bcdf-ghjk-extra')).toBe('BCDF-GHJK');
});

it('sends signed-out users to login and back to this page', async () => {
  mockAuth = { ...mockAuth, isAuthenticated: false };
  const { router } = setup();
  expect(await screen.findByText('Sign-in page')).toBeInTheDocument();
  expect(router.state.location.search).toContain('redirect_to');
});

it('asks for the code when the link did not carry one', async () => {
  const { router } = setup('/device');
  const input = screen.getByLabelText(mockTranslations.com_ui_device_code_label);
  const submit = screen.getByRole('button', { name: mockTranslations.com_ui_continue });
  expect(submit).toBeDisabled();
  fireEvent.change(input, { target: { value: 'bcdfghjk' } });
  expect(input).toHaveValue('BCDF-GHJK');
  fireEvent.click(submit);
  await waitFor(() => expect(router.state.location.search).toBe('?user_code=BCDF-GHJK'));
  expect(await screen.findByText('lcc CLI')).toBeInTheDocument();
});

it('shows who is asking and for what, without deciding on its own', async () => {
  setup();
  expect(await screen.findByText('lcc CLI')).toBeInTheDocument();
  expect(dataService.getDeviceAuthorization).toHaveBeenCalledWith('BCDF-GHJK');
  expect(screen.getByText('Signing in as owner@example.com')).toBeInTheDocument();
  expect(screen.getByText('openid')).toBeInTheDocument();
  expect(screen.getByText('email')).toBeInTheDocument();
  expect(document.querySelector('time')).toHaveAttribute('datetime', authorization.expiresAt);
  expect(dataService.decideDeviceAuthorization).not.toHaveBeenCalled();
});

it('approves and tells the user to return to the terminal', async () => {
  jest.mocked(dataService.decideDeviceAuthorization).mockResolvedValue({ status: 'approved' });
  setup();
  fireEvent.click(
    await screen.findByRole('button', { name: mockTranslations.com_ui_device_approve }),
  );
  expect(await screen.findByText(mockTranslations.com_ui_device_approved)).toBeInTheDocument();
  expect(dataService.decideDeviceAuthorization).toHaveBeenCalledWith({
    userCode: 'BCDF-GHJK',
    approve: true,
  });
});

it('denies', async () => {
  jest.mocked(dataService.decideDeviceAuthorization).mockResolvedValue({ status: 'denied' });
  setup();
  fireEvent.click(await screen.findByRole('button', { name: mockTranslations.com_ui_device_deny }));
  expect(await screen.findByText(mockTranslations.com_ui_device_denied)).toBeInTheDocument();
  expect(dataService.decideDeviceAuthorization).toHaveBeenCalledWith({
    userCode: 'BCDF-GHJK',
    approve: false,
  });
});

it('explains an unknown or expired code and lets the user enter another', async () => {
  jest
    .mocked(dataService.getDeviceAuthorization)
    .mockRejectedValue(httpError(404, 'device_code_not_found'));
  const { router } = setup();
  expect(await screen.findByText(mockTranslations.com_ui_device_code_invalid)).toBeInTheDocument();
  expect(screen.queryByText('server detail')).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole('button', { name: mockTranslations.com_ui_device_enter_other_code }),
  );
  await waitFor(() => expect(router.state.location.search).toBe(''));
  expect(screen.getByLabelText(mockTranslations.com_ui_device_code_label)).toBeInTheDocument();
});

it('says so when the server has device sign-in turned off', async () => {
  jest
    .mocked(dataService.getDeviceAuthorization)
    .mockRejectedValue(httpError(404, 'device_authorization_disabled'));
  setup();
  expect(await screen.findByText(mockTranslations.com_ui_device_disabled)).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: mockTranslations.com_ui_device_enter_other_code }),
  ).not.toBeInTheDocument();
});

it('offers a retry when loading fails for another reason', async () => {
  jest
    .mocked(dataService.getDeviceAuthorization)
    .mockRejectedValueOnce(httpError(500))
    .mockResolvedValueOnce(authorization);
  setup();
  fireEvent.click(await screen.findByRole('button', { name: mockTranslations.com_ui_retry }));
  expect(await screen.findByText('lcc CLI')).toBeInTheDocument();
});

it('reports a failed decision and keeps the buttons available', async () => {
  jest.mocked(dataService.decideDeviceAuthorization).mockRejectedValue(httpError(500));
  setup();
  fireEvent.click(
    await screen.findByRole('button', { name: mockTranslations.com_ui_device_approve }),
  );
  expect(await screen.findByText(mockTranslations.com_ui_device_action_failed)).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: mockTranslations.com_ui_device_approve }),
  ).toBeEnabled();
});
