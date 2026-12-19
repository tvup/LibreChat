import { Button, Spinner } from '@librechat/client';
import { MonitorSmartphone, Trash2 } from 'lucide-react';
import type { TDeviceSession } from 'librechat-data-provider';
import { useDeviceSessionsQuery, useRevokeDeviceSessionMutation } from '~/data-provider';
import { formatDate, formatRelativeTime } from '../ApiKeys/utils';
import { useLocalize } from '~/hooks';

function Item({ session }: { session: TDeviceSession }) {
  const localize = useLocalize();
  const revoke = useRevokeDeviceSessionMutation();

  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <span className="text-text-primary block truncate font-medium">{session.clientName}</span>
        <div className="text-text-secondary flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span>{localize('com_ui_device_signed_in', { 0: formatDate(session.grantedAt) })}</span>
          <span aria-hidden="true" className="text-text-tertiary">
            ·
          </span>
          <span>
            {session.lastUsedAt
              ? localize('com_ui_api_key_last_used', { 0: formatRelativeTime(session.lastUsedAt) })
              : localize('com_ui_api_key_never_used')}
          </span>
        </div>
        {revoke.isError && (
          <p role="alert" className="text-status-error text-xs">
            {localize('com_ui_device_revoke_failed')}
          </p>
        )}
      </div>
      <Button
        variant="destructive-soft"
        size="icon"
        disabled={revoke.isLoading}
        onClick={() => revoke.mutate(session.id)}
        aria-label={localize('com_ui_device_revoke_name', { 0: session.clientName })}
        className="size-8 shrink-0 self-center"
      >
        {revoke.isLoading ? (
          <Spinner className="icon-sm" aria-hidden="true" />
        ) : (
          <Trash2 className="icon-sm" aria-hidden="true" />
        )}
      </Button>
    </li>
  );
}

export default function List() {
  const localize = useLocalize();
  const { data, isLoading, isError, isFetching, refetch } = useDeviceSessionsQuery();

  if (isLoading) {
    return (
      <div
        data-testid="device-sessions-loading"
        className="border-border-light flex items-center justify-center rounded-xl border py-12"
      >
        <Spinner tone="secondary" className="h-6 w-6" />
      </div>
    );
  }

  if (isError && data == null) {
    return (
      <div className="border-border-light flex flex-col items-center gap-3 rounded-xl border px-6 py-10 text-center">
        <p className="text-text-secondary text-sm">
          {localize('com_ui_device_sessions_load_error')}
        </p>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          {localize('com_ui_retry')}
        </Button>
      </div>
    );
  }

  const sessions = data ?? [];

  if (sessions.length === 0) {
    return (
      <div className="border-border-light flex flex-col items-center gap-3 rounded-xl border px-6 py-12 text-center">
        <span className="bg-surface-secondary text-text-secondary flex h-12 w-12 items-center justify-center rounded-full">
          <MonitorSmartphone className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-text-secondary mx-auto max-w-xs text-sm">
          {localize('com_ui_device_sessions_empty')}
        </p>
      </div>
    );
  }

  return (
    <ul
      className="divide-border-light border-border-light divide-y overflow-hidden rounded-xl border"
      aria-label={localize('com_ui_device_sessions')}
    >
      {sessions.map((session) => (
        <Item key={session.id} session={session} />
      ))}
    </ul>
  );
}
