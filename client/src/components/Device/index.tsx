import { useState } from 'react';
import { buildLoginRedirectUrl } from 'librechat-data-provider';
import { Alert, Button, Input, Label, Spinner } from '@librechat/client';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { TranslationKeys } from '~/hooks';
import {
  useUserTermsQuery,
  useGetStartupConfig,
  useDeviceAuthorizationQuery,
  useDeviceAuthorizationDecisionMutation,
} from '~/data-provider';
import TermsAndConditionsModal from '~/components/ui/TermsAndConditionsModal';
import { useAuthContext } from '~/hooks/AuthContext';
import { getResponseStatus } from '~/utils/errors';
import { useLocalize } from '~/hooks';

export const USER_CODE_PARAM = 'user_code';

/** Mirrors the server: uppercase letters only, displayed as `ABCD-EFGH`. */
export function normalizeUserCode(input: string): string {
  const letters = input.toUpperCase().replace(/[^A-Z]/g, '');
  return letters.length > 4 ? `${letters.slice(0, 4)}-${letters.slice(4, 8)}` : letters;
}

function getErrorCode(error: unknown): string | undefined {
  const data = (error as { response?: { data?: { code?: unknown } } } | null)?.response?.data;
  return typeof data?.code === 'string' ? data.code : undefined;
}

function Loading() {
  const localize = useLocalize();
  return (
    <div role="status" className="flex items-center gap-2">
      <Spinner className="size-5" aria-hidden="true" />
      {localize('com_ui_device_loading')}
    </div>
  );
}

function Page({ children }: { children: ReactNode }) {
  const localize = useLocalize();
  return (
    <main className="bg-surface-primary text-text-primary min-h-dvh px-4 py-8">
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        <h1 className="text-2xl font-semibold">{localize('com_ui_device_title')}</h1>
        {children}
      </div>
    </main>
  );
}

function CodeForm({ initial, onSubmit }: { initial: string; onSubmit: (code: string) => void }) {
  const localize = useLocalize();
  const [value, setValue] = useState(initial);
  const normalized = normalizeUserCode(value);
  const complete = normalized.replace('-', '').length === 8;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (complete) {
          onSubmit(normalized);
        }
      }}
    >
      <Label htmlFor="device-user-code">{localize('com_ui_device_code_label')}</Label>
      <p id="device-user-code-hint" className="text-text-secondary text-sm">
        {localize('com_ui_device_code_hint')}
      </p>
      <Input
        id="device-user-code"
        name={USER_CODE_PARAM}
        value={value}
        onChange={(event) => setValue(normalizeUserCode(event.target.value))}
        placeholder="ABCD-EFGH"
        autoComplete="one-time-code"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={9}
        aria-describedby="device-user-code-hint"
      />
      <div>
        <Button type="submit" variant="submit" disabled={!complete}>
          {localize('com_ui_continue')}
        </Button>
      </div>
    </form>
  );
}

const decisionKeys: Record<'approved' | 'denied', TranslationKeys> = {
  approved: 'com_ui_device_approved',
  denied: 'com_ui_device_denied',
};

function Review({ userCode, onReset }: { userCode: string; onReset: () => void }) {
  const localize = useLocalize();
  const { user, logout } = useAuthContext();
  const configQuery = useGetStartupConfig();
  const termsConfig = configQuery.data?.interface?.termsOfService;
  const requiresTerms = termsConfig?.modalAcceptance === true;
  const termsQuery = useUserTermsQuery({ enabled: requiresTerms });
  const termsReady =
    configQuery.isSuccess &&
    (!requiresTerms ||
      (termsQuery.isSuccess && !termsQuery.isFetching && termsQuery.data.termsAccepted));
  const query = useDeviceAuthorizationQuery(userCode, termsReady);
  const decide = useDeviceAuthorizationDecisionMutation();
  const authorization = query.data;

  let content: ReactNode;
  if (decide.isSuccess) {
    content = (
      <Alert variant={decide.data.status === 'approved' ? 'success' : 'info'} role="status">
        {localize(decisionKeys[decide.data.status])}
      </Alert>
    );
  } else if (configQuery.isError || (requiresTerms && termsQuery.isError)) {
    content = (
      <Alert variant="error">
        <p>{localize('com_ui_device_load_failed')}</p>
        <Button
          variant="outline"
          className="mt-2"
          onClick={() => void (configQuery.isError ? configQuery.refetch() : termsQuery.refetch())}
        >
          {localize('com_ui_retry')}
        </Button>
      </Alert>
    );
  } else if (!termsReady) {
    content =
      requiresTerms && termsQuery.data?.termsAccepted === false ? (
        <p role="status">{localize('com_ui_device_terms')}</p>
      ) : (
        <Loading />
      );
  } else if (query.isError) {
    const code = getErrorCode(query.error);
    const notFound = getResponseStatus(query.error) === 404;
    let messageKey: TranslationKeys = 'com_ui_device_load_failed';
    if (code === 'device_authorization_disabled') {
      messageKey = 'com_ui_device_disabled';
    } else if (notFound) {
      messageKey = 'com_ui_device_code_invalid';
    }
    content = (
      <Alert variant="error">
        <p>{localize(messageKey)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {!notFound && (
            <Button
              variant="outline"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
            >
              {localize('com_ui_retry')}
            </Button>
          )}
          {code !== 'device_authorization_disabled' && (
            <Button variant="outline" onClick={onReset}>
              {localize('com_ui_device_enter_other_code')}
            </Button>
          )}
        </div>
      </Alert>
    );
  } else if (authorization == null) {
    content = <Loading />;
  } else {
    const mutationCode = getErrorCode(decide.error);
    content = (
      <>
        <p className="text-text-secondary text-sm">
          {localize('com_ui_device_account', { 0: user?.email ?? user?.name ?? user?.id ?? '' })}
        </p>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-text-secondary text-sm">{localize('com_ui_device_client')}</dt>
            <dd className="font-medium break-words">{authorization.clientName}</dd>
          </div>
          <div>
            <dt className="text-text-secondary text-sm">{localize('com_ui_device_code')}</dt>
            <dd className="font-mono text-lg tracking-widest">{authorization.userCode}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-text-secondary text-sm">{localize('com_ui_device_scopes')}</dt>
            <dd>
              {authorization.scopes.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {authorization.scopes.map((scope) => (
                    <li
                      key={scope}
                      className="border-border-light bg-surface-secondary rounded-full border px-2 py-0.5 font-mono text-xs"
                    >
                      {scope}
                    </li>
                  ))}
                </ul>
              ) : (
                localize('com_ui_device_scopes_none')
              )}
            </dd>
          </div>
          <div>
            <dt className="text-text-secondary text-sm">{localize('com_ui_device_expires')}</dt>
            <dd>
              <time dateTime={authorization.expiresAt}>
                {new Date(authorization.expiresAt).toLocaleString()}
              </time>
            </dd>
          </div>
        </dl>
        <Alert variant="warning" role="note">
          <p>{localize('com_ui_device_warning', { 0: authorization.clientName })}</p>
        </Alert>
        {decide.error != null && (
          <Alert variant="error">
            {localize(
              mutationCode === 'device_code_not_found'
                ? 'com_ui_device_code_invalid'
                : 'com_ui_device_action_failed',
            )}
          </Alert>
        )}
        <div className="flex flex-wrap gap-3" aria-busy={decide.isLoading}>
          <Button
            variant="submit"
            disabled={decide.isLoading}
            onClick={() => decide.mutate({ userCode, approve: true })}
          >
            {localize('com_ui_device_approve')}
          </Button>
          <Button
            variant="outline"
            disabled={decide.isLoading}
            onClick={() => decide.mutate({ userCode, approve: false })}
          >
            {localize('com_ui_device_deny')}
          </Button>
        </div>
        {decide.isLoading && <p role="status">{localize('com_ui_device_saving')}</p>}
      </>
    );
  }

  return (
    <>
      {content}
      <TermsAndConditionsModal
        open={requiresTerms && termsQuery.data?.termsAccepted === false}
        onOpenChange={() => undefined}
        onAccept={() => decide.reset()}
        onDecline={() => logout('/login?redirect=false')}
        title={termsConfig?.modalTitle}
        modalContent={termsConfig?.modalContent}
      />
    </>
  );
}

export default function Device() {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAuthenticated, isAuthReady } = useAuthContext();
  const rawCode = searchParams.get(USER_CODE_PARAM) ?? '';
  const userCode = normalizeUserCode(rawCode);
  const hasCode = userCode.replace('-', '').length === 8;

  if (!isAuthReady) {
    return (
      <Page>
        <Loading />
      </Page>
    );
  }
  if (!isAuthenticated) {
    return (
      <Navigate
        to={buildLoginRedirectUrl(location.pathname, location.search, location.hash)}
        replace
      />
    );
  }
  return (
    <Page>
      {hasCode ? (
        <Review
          key={userCode}
          userCode={userCode}
          onReset={() => setSearchParams({}, { replace: true })}
        />
      ) : (
        <CodeForm
          initial={userCode}
          onSubmit={(code) => setSearchParams({ [USER_CODE_PARAM]: code }, { replace: true })}
        />
      )}
    </Page>
  );
}
