import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PreferredName from '../PreferredName';

const mockPatch = jest.fn();
let mockUser: { name?: string; preferredName?: string } = {};

jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  request: { patch: (...args: unknown[]) => mockPatch(...args) },
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useAuthContext: () => ({ user: mockUser }),
}));

function renderName() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PreferredName />
    </QueryClientProvider>,
  );
}

describe('PreferredName', () => {
  beforeEach(() => {
    mockPatch.mockReset().mockResolvedValue({});
    mockUser = { name: 'Ada Byron King', preferredName: 'Byron' };
  });

  it('renders nothing for a single-word name', () => {
    mockUser = { name: 'Ada' };
    const { container } = renderName();
    expect(container).toBeEmptyDOMElement();
  });

  it('marks the stored preferred name as pressed', () => {
    renderName();
    expect(screen.getByRole('button', { name: 'Byron' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Ada' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('saves a new choice and clears the current one', async () => {
    const user = userEvent.setup();
    renderName();

    await user.click(screen.getByRole('button', { name: 'Ada' }));
    await waitFor(() =>
      expect(mockPatch).toHaveBeenCalledWith('/api/user/preferred-name', { preferredName: 'Ada' }),
    );

    await user.click(screen.getByRole('button', { name: 'Byron' }));
    await waitFor(() =>
      expect(mockPatch).toHaveBeenLastCalledWith('/api/user/preferred-name', { preferredName: '' }),
    );
  });
});
