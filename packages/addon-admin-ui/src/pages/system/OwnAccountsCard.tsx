/**
 * AI -> Providers -> Personal accounts (planning#1699): whether people may link an AI account of
 * their own, and who did with which provider. That is all an administrator is told: the hub sends
 * no key, state, model or use of theirs.
 */
import { type AiOwnOverview, isCapMethodAbsent } from '@dominevo/types'
import type { DataColumn } from '@dominevo/ui-library'
import {
  DataTable,
  ErrorBox,
  pushToast,
  SECTION_BODY,
  SectionCard,
  Skeleton,
  Switch,
  TABLE_SCROLL_MAX_H,
  useCapabilityPresence,
  useConfirm,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UserRound } from 'lucide-react'
import type { ReactElement } from 'react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { AiProviderIcon } from './AiProviderIcon'
import { entryOfType, useProviderCatalog } from './ai-provider-queries'

export const OWN_ACCOUNTS_KEY = ['aiAssist', 'getOwnAccountsOverview'] as const
/** What `useCapabilityPresence` asks, whatever the capability: a failed answer is asked again. */
const PRESENCE_KEY = [['capabilities', 'getCapability']] as const
/** The confirmation names no more people than one line can hold. */
const MAX_NAMED = 5

interface LinkedAccount {
  readonly userId: string
  readonly name: string
  readonly service: string
}

function linkedAccounts({ people }: AiOwnOverview): readonly LinkedAccount[] {
  return people.flatMap(({ userId, name, services }) =>
    services.map((service) => ({ userId, name, service })),
  )
}

interface OverviewProps {
  readonly overview: AiOwnOverview
}

function AllowSwitch({ overview: { allowed, people } }: OverviewProps): ReactElement {
  const { t, i18n } = useTranslation()
  const system = useSystem()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const allow = useMutation({
    mutationFn: async (next: boolean): Promise<void> => {
      await system.trpcClient.aiAssist.setOwnAccountsAllowed.mutate({ allowed: next })
    },
    // Also after a failure: what stands is what the hub says.
    onSettled: () => queryClient.invalidateQueries({ queryKey: OWN_ACCOUNTS_KEY }),
  })

  const whoStops = (): string => {
    if (people.length === 0) return t('ai.ownOffNobody')
    const more = people.length - MAX_NAMED
    const named = people.slice(0, MAX_NAMED).map(({ name }) => name)
    const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(
      more > 0 ? [...named, t('ai.ownMore', { count: more })] : named,
    )
    return t('ai.ownOffPeople', { count: people.length, people: list })
  }

  const change = (next: boolean): void => {
    if (!next) {
      void confirm({
        title: t('ai.ownOffTitle'),
        message: `${whoStops()}\n\n${t('ai.ownOffKeys')}`,
        confirmLabel: t('ai.ownOffConfirm'),
        variant: 'danger',
        action: () => allow.mutateAsync(false),
      })
      return
    }
    allow.mutate(true, {
      onError: () =>
        pushToast({
          title: t('ai.ownAccounts'),
          message: t('ai.ownNotSaved'),
          severity: 'critical',
        }),
    })
  }

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm text-foreground">{t('ai.ownAllow')}</p>
        <p className="text-xs text-foreground-muted">{t('ai.ownAllowHint')}</p>
      </div>
      <Switch
        checked={allowed}
        disabled={allow.isPending}
        // save-discard: a permission, on at once; turning it off asks first and says who it stops.
        onCheckedChange={change}
        aria-label={t('ai.ownAllow')}
      />
    </div>
  )
}

function AccountsTable({ overview }: OverviewProps): ReactElement {
  const { t } = useTranslation()
  const catalog = useProviderCatalog()
  const rows = useMemo(() => linkedAccounts(overview), [overview])
  const columns = useMemo<readonly DataColumn<LinkedAccount>[]>(() => {
    const labelOf = (service: string): string =>
      entryOfType(catalog.data, service)?.label ?? service
    return [
      {
        mobile: 'primary',
        key: 'person',
        header: t('ai.ownPerson'),
        sortValue: (one) => one.name,
        render: (one) => <span className="font-medium text-foreground">{one.name}</span>,
      },
      {
        mobile: 'keep',
        key: 'provider',
        header: t('ai.colProvider'),
        sortValue: (one) => labelOf(one.service),
        render: (one) => (
          <span className="flex items-center gap-2">
            <AiProviderIcon iconUrl={entryOfType(catalog.data, one.service)?.iconUrl} />
            <span className="text-foreground">{labelOf(one.service)}</span>
          </span>
        ),
      },
    ]
  }, [catalog.data, t])
  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(one) => `${one.userId}/${one.service}`}
      maxBodyHeight={TABLE_SCROLL_MAX_H}
      defaultSort={{ columnKey: 'person', dir: 'asc' }}
      emptyMessage={t('ai.ownNobody')}
    />
  )
}

export function OwnAccountsCard(): ReactElement | null {
  const { t } = useTranslation()
  const system = useSystem()
  const queryClient = useQueryClient()
  const presence = useCapabilityPresence('ai-assist')
  const overview = useQuery({
    queryKey: OWN_ACCOUNTS_KEY,
    enabled: presence === 'present',
    queryFn: (): Promise<AiOwnOverview> =>
      system.trpcClient.aiAssist.getOwnAccountsOverview.query({}),
  })
  // A hub with no assistant for people has nothing of theirs to allow.
  if (presence === 'absent') return null
  const outdated = overview.status === 'error' && isCapMethodAbsent(overview.error)
  const failed = presence === 'unknown' || overview.status === 'error'
  const readAgain = (): void => {
    if (presence === 'unknown') void queryClient.invalidateQueries({ queryKey: PRESENCE_KEY })
    else void overview.refetch()
  }
  return (
    <SectionCard headingId="ai-own-accounts" title={t('ai.ownAccounts')} icon={UserRound}>
      <div className={`${SECTION_BODY} space-y-4`}>
        {outdated ? (
          <ErrorBox variant="warning" message={t('ai.ownOutdated')} onRetry={readAgain} />
        ) : failed ? (
          <ErrorBox message={t('ai.ownFailed')} onRetry={readAgain} />
        ) : presence === 'pending' || overview.data === undefined ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <>
            <AllowSwitch overview={overview.data} />
            <AccountsTable overview={overview.data} />
            <p className="text-xs text-foreground-muted">{t('ai.ownPrivate')}</p>
          </>
        )}
      </div>
    </SectionCard>
  )
}
