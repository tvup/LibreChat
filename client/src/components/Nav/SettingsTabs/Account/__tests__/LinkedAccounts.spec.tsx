import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LinkedAccounts from '../LinkedAccounts';

const mockGet = jest.fn();
const mockDelete = jest.fn();

jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  request: {
    get: (...args: unknown[]) => mockGet(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, vars?: Record<string, string>) =>
    vars ? `${key}:${Object.values(vars).join(',')}` : key,
}));

function renderAccounts() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LinkedAccounts />
    </QueryClientProvider>,
  );
}

describe('LinkedAccounts', () => {
  beforeEach(() => {
    mockDelete.mockReset().mockResolvedValue({});
    mockGet.mockReset().mockResolvedValue({
      primaryProvider: 'google',
      providers: [
        { provider: 'google', linked: true },
        { provider: 'local', linked: true },
        { provider: 'github', linked: true },
      ],
    });
  });

  it('marks the primary provider and offers unlink only for secondary social logins', async () => {
    renderAccounts();

    expect(await screen.findByText('Google')).toBeInTheDocument();
    expect(screen.getByText('com_nav_linked_primary')).toBeInTheDocument();
    expect(screen.getByText('com_nav_linked_local')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'com_nav_linked_unlink_provider:GitHub' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /com_nav_linked_unlink_provider/ })).toHaveLength(
      1,
    );
  });

  it('unlinks after confirming in the dialog', async () => {
    const user = userEvent.setup();
    renderAccounts();

    await user.click(
      await screen.findByRole('button', { name: 'com_nav_linked_unlink_provider:GitHub' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('com_nav_linked_unlink_title:GitHub');

    await user.click(screen.getByRole('button', { name: 'com_nav_linked_unlink' }));
    await waitFor(() =>
      expect(mockDelete).toHaveBeenCalledWith('/api/user/linked-accounts/github'),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('renders nothing when no providers are linked', async () => {
    mockGet.mockResolvedValue({ primaryProvider: 'local', providers: [] });
    const { container } = renderAccounts();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
