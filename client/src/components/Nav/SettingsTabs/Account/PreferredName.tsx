import React, { useMemo } from 'react';
import { Button, Label } from '@librechat/client';
import { QueryKeys, request } from 'librechat-data-provider';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthContext, useLocalize } from '~/hooks';

export default function PreferredName() {
  const localize = useLocalize();
  const { user } = useAuthContext();
  const queryClient = useQueryClient();

  const parts = useMemo(() => user?.name?.split(/\s+/).filter(Boolean) ?? [], [user?.name]);
  const current = user?.preferredName;

  const mutation = useMutation(
    (preferredName: string) => request.patch('/api/user/preferred-name', { preferredName }),
    {
      onSuccess: () => {
        queryClient.invalidateQueries([QueryKeys.user]);
      },
    },
  );

  if (parts.length <= 1) {
    return null;
  }

  return (
    <div className="border-border-medium border-b pb-3">
      <Label className="mb-2 block" id="preferred-name-label">
        {localize('com_nav_preferred_name')}
      </Label>
      <p className="text-text-secondary mb-3 text-xs">{localize('com_nav_preferred_name_info')}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby="preferred-name-label">
        {parts.map((part) => {
          const selected = current === part;
          return (
            <Button
              key={part}
              size="sm"
              variant="outline-toggle"
              aria-pressed={selected}
              disabled={mutation.isLoading}
              onClick={() => mutation.mutate(selected ? '' : part)}
            >
              <span className={selected ? 'underline decoration-2 underline-offset-2' : undefined}>
                {part}
              </span>
            </Button>
          );
        })}
      </div>
      {current && (
        <p className="text-text-secondary mt-2 text-xs">
          {localize('com_nav_preferred_name_current')}:{' '}
          <span className="font-medium underline">{current}</span>
        </p>
      )}
    </div>
  );
}
