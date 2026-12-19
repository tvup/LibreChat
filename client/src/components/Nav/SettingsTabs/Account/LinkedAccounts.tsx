import React, { useState } from 'react';
import { Link2, Unlink } from 'lucide-react';
import { request } from 'librechat-data-provider';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { OGDialogTemplate, OGDialog, Skeleton, Spinner, Button, Tag } from '@librechat/client';
import { useLocalize } from '~/hooks';

interface LinkedProvider {
  provider: string;
  linked: boolean;
}

interface LinkedAccountsResponse {
  providers: LinkedProvider[];
  primaryProvider: string;
}

/** Brand names stay as they are; only the local login needs translating. */
const brands: Record<string, string> = {
  google: 'Google',
  github: 'GitHub',
  discord: 'Discord',
  facebook: 'Facebook',
  apple: 'Apple',
  openid: 'OpenID',
  saml: 'SAML',
  ldap: 'LDAP',
};

export default function LinkedAccounts() {
  const localize = useLocalize();
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<string | null>(null);

  const label = (provider: string) =>
    provider === 'local' ? localize('com_nav_linked_local') : (brands[provider] ?? provider);

  const { data, isLoading } = useQuery<LinkedAccountsResponse>(
    ['linkedAccounts'],
    () => request.get('/api/user/linked-accounts'),
    { refetchOnWindowFocus: false },
  );

  const unlink = useMutation(
    (provider: string) => request.delete(`/api/user/linked-accounts/${provider}`),
    {
      onSuccess: () => {
        queryClient.invalidateQueries(['linkedAccounts']);
        setTarget(null);
      },
    },
  );

  const heading = (
    <div className="mb-3 flex items-center gap-2 text-sm font-medium">
      <Link2 className="size-4" aria-hidden="true" />
      {localize('com_nav_linked_accounts')}
    </div>
  );

  if (isLoading) {
    return (
      <div className="border-border-medium border-b pb-3">
        {heading}
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  const providers = data?.providers ?? [];
  const primary = data?.primaryProvider ?? 'local';

  if (providers.length === 0) {
    return null;
  }

  return (
    <div className="border-border-medium border-b pb-3">
      {heading}
      <ul className="space-y-2">
        {providers.map(({ provider }) => {
          const name = label(provider);
          return (
            <li
              key={provider}
              className="border-border-light bg-surface-secondary flex items-center justify-between rounded-lg border px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <span className="text-text-primary text-sm">{name}</span>
                {provider === primary && <Tag label={localize('com_nav_linked_primary')} />}
              </div>
              {provider !== primary && provider !== 'local' && (
                <Button
                  size="sm"
                  variant="destructive-soft"
                  onClick={() => setTarget(provider)}
                  aria-label={localize('com_nav_linked_unlink_provider', { 0: name })}
                >
                  <Unlink className="size-3" aria-hidden="true" />
                  {localize('com_nav_linked_unlink')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      <OGDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !unlink.isLoading) setTarget(null);
        }}
      >
        <OGDialogTemplate
          className="max-w-sm"
          title={localize('com_nav_linked_unlink_title', { 0: target ? label(target) : '' })}
          main={
            <p className="text-text-secondary text-sm">{localize('com_nav_linked_unlink_info')}</p>
          }
          cancelDisabled={unlink.isLoading}
          selection={
            <Button
              type="button"
              variant="destructive"
              disabled={unlink.isLoading || !target}
              aria-busy={unlink.isLoading}
              onClick={() => {
                if (target) unlink.mutate(target);
              }}
            >
              {unlink.isLoading && <Spinner className="size-4" aria-hidden="true" />}
              {localize('com_nav_linked_unlink')}
            </Button>
          }
        />
      </OGDialog>
    </div>
  );
}
