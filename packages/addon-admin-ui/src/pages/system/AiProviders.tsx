/**
 * AI -> Providers: the accounts (a cloud key) and the machines (a local server or a node hosting
 * the model) that profiles run on. A profile is created FROM one of these.
 *
 * Add / edit open `AiProviderDialog`; delete is the table's confirmed destructive action and a
 * provider that profiles still use is refused by the server, which the row then shows.
 */
import type { LlmProvider, LlmProviderCatalogEntry } from '@dominevo/types'
import type { DataColumn } from '@dominevo/ui-library'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorBox,
  IconButton,
  pushToast,
  SectionCard,
  Skeleton,
  TABLE_SCROLL_MAX_H,
  useIsPhone,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Loader2, Pencil, Plus, Server, Trash2, Zap } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { restingLine } from './ai-models/model-parts'
import { AiProviderDialog } from './AiProviderDialog'
import { AiProviderIcon } from './AiProviderIcon'
import { entryOfType, PROVIDERS_KEY, useProviderCatalog, useProviders } from './ai-provider-queries'
import { verdictOfListing } from './ai-provider-verdict'

type Editing = { readonly provider: LlmProvider | null } | null

function where(provider: LlmProvider): string {
  const config = provider.providerConfig
  const node = config.nodeId
  if (typeof node === 'string' && node.length > 0) return node
  const url = config.baseUrl
  return typeof url === 'string' ? url : ''
}

/** What an administrator should see of an account without opening it; a machine at home has none. */
function AccountState({ provider }: { readonly provider: LlmProvider }): ReactElement | null {
  const { t } = useTranslation()
  const phone = useIsPhone()
  if (provider.keyLocked !== undefined) {
    return <Badge size="sm" variant="warning">{t('ai.keyUnreadable', 'Key cannot be read')}</Badge>
  }
  if (!provider.online) return null
  const resting = restingLine({ provider }, t)
  return (
    <span className="flex flex-wrap gap-1">
      {resting !== null && (
        <Badge size="sm" variant="warning">
          {resting}
        </Badge>
      )}
      {provider.quotaState === null && (
        <Badge size="sm" variant="warning" style="outline">
          {t('ai.useUnread', 'Use cannot be read')}
        </Badge>
      )}
      {/* On a phone the row says only what needs attention; the terms are in the dialog. */}
      {!phone && provider.quota?.freeOnly === true && (
        <Badge size="sm">{t('aiModels.freeOnly', 'Free quota only')}</Badge>
      )}
      {!phone && provider.usesYourData && (
        <Badge size="sm">{t('ai.usesData', 'It uses what it is sent')}</Badge>
      )}
    </span>
  )
}

export function AiProvidersSection(): ReactElement {
  const { t } = useTranslation()
  const system = useSystem()
  const queryClient = useQueryClient()
  const catalog = useProviderCatalog()
  const providers = useProviders()
  const [editing, setEditing] = useState<Editing>(null)

  const testing = useMutation({
    mutationFn: (provider: LlmProvider) =>
      system.trpcClient.llm.testProvider
        .mutate({ addonId: provider.addonId, providerId: provider.id })
        .then((result) => ({ provider, result })),
    onSuccess: ({ provider, result }) => {
      const verdict = verdictOfListing(result, t)
      pushToast({
        title: provider.name,
        message: verdict.error ?? verdict.detail ?? '',
        severity: verdict.status === 'validated' ? 'info' : 'critical',
      })
    },
    onError: (err: Error) =>
      pushToast({
        title: t('ai.testConnection', 'Test connection'),
        message: err.message,
        severity: 'critical',
      }),
  })

  const columns = useMemo<readonly DataColumn<LlmProvider>[]>(() => {
    const typeOf = (p: LlmProvider): LlmProviderCatalogEntry | undefined =>
      entryOfType(catalog.data, p.providerType)
    return [
      {
        mobile: 'primary',
        key: 'name',
        header: t('ai.colProvider', 'Provider'),
        sortValue: (p) => p.name,
        render: (p) => (
          <span className="flex items-center gap-2">
            <AiProviderIcon iconUrl={typeOf(p)?.iconUrl} />
            <span className="font-medium text-foreground">{p.name}</span>
          </span>
        ),
      },
      {
        mobile: 'detail',
        key: 'type',
        header: t('ai.colType', 'Type'),
        sortValue: (p) => typeOf(p)?.label ?? p.providerType,
        render: (p) => {
          const entry = typeOf(p)
          return (
            <span className="flex items-center gap-1.5 text-xs text-foreground-muted">
              {entry?.label ?? p.providerType}
              {/* A server the operator runs may still be an account online: the hub says which. */}
              <Badge variant={p.online ? 'default' : 'info'}>
                {!p.online
                  ? t('ai.machine', 'Local machine')
                  : t('ai.account', 'Account')}
              </Badge>
            </span>
          )
        },
      },
      {
        mobile: 'detail',
        key: 'where',
        header: t('ai.colWhere', 'Node / endpoint'),
        sortValue: where,
        render: (p) => (
          <span className="font-mono text-xs text-foreground-muted">{where(p) || '—'}</span>
        ),
      },
      {
        mobile: 'detail',
        key: 'key',
        header: t('ai.colKey', 'Key'),
        sortValue: (p) => (p.hasKey ? 1 : 0),
        render: (p) =>
          p.hasKey ? (
            <Badge variant="success">
              <KeyRound className="mr-1 h-3 w-3" aria-hidden />
              {t('ai.keySet', 'set')}
            </Badge>
          ) : null,
      },
      {
        mobile: 'detail',
        key: 'account',
        header: t('ai.colAccount', 'Account state'),
        nowrap: false,
        sortValue: (p) => (p.quotaState?.resting === true ? 0 : 1),
        render: (p) => <AccountState provider={p} />,
      },
      {
        mobile: 'keep',
        key: 'actions',
        align: 'right',
        notSortableReason: t('ai.actionsNotSortable', 'Row actions'),
        render: (p, _i, table) => (
          <span className="flex justify-end gap-1">
            <IconButton
              aria-label={t('ai.testConnection', 'Test connection')}
              icon={testing.isPending && testing.variables?.id === p.id ? Loader2 : Zap}
              variant="ghost"
              size="sm"
              disabled={testing.isPending}
              onClick={() => testing.mutate(p)}
            />
            <IconButton
              aria-label={t('common.edit', 'Edit')}
              icon={Pencil}
              variant="ghost"
              size="sm"
              onClick={() => setEditing({ provider: p })}
            />
            <IconButton
              aria-label={t('common.delete', 'Delete')}
              icon={Trash2}
              variant="ghost"
              size="sm"
              onClick={() =>
                void table.destructive(p, {
                  title: t('ai.deleteProviderTitle', 'Delete {{name}}?', {
                    name: p.name,
                  }),
                  message: t(
                    'ai.deleteProviderMessage',
                    'The provider and its stored key are removed. A provider that profiles still use is refused.',
                  ),
                  confirmLabel: t('common.delete', 'Delete'),
                  run: async () => {
                    await system.trpcClient.llm.deleteProvider.mutate({
                      addonId: p.addonId,
                      id: p.id,
                    })
                    await queryClient.invalidateQueries({
                      queryKey: PROVIDERS_KEY,
                    })
                  },
                })
              }
            />
          </span>
        ),
      },
    ]
  }, [catalog.data, queryClient, system, t, testing])

  if (catalog.isPending || providers.isPending) {
    return <Skeleton className="h-40 w-full" />
  }
  if (catalog.isError || providers.isError) {
    return (
      <ErrorBox
        message={
          (catalog.error ?? providers.error)?.message ??
          t('ai.providersFailed', 'Could not load providers.')
        }
      />
    )
  }
  const rows = providers.data
  return (
    <>
      <SectionCard
        headingId="ai-providers"
        title={t('ai.providersList', 'Providers')}
        icon={Server}
        actions={
          <Button size="sm" onClick={() => setEditing({ provider: null })}>
            <Plus className="h-3.5 w-3.5" />
            {t('ai.addProvider', 'Add provider')}
          </Button>
        }
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={Server}
            title={t('ai.noProvidersTitle', 'No providers yet')}
            description={t(
              'ai.noProvidersDescription',
              'Add the account or the machine your models run on, then create profiles from it.',
            )}
          />
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(p) => p.id}
            maxBodyHeight={TABLE_SCROLL_MAX_H}
            defaultSort={{ columnKey: 'name', dir: 'asc' }}
            onRowActionError={(message, p) =>
              pushToast({ title: p.name, message, severity: 'critical' })
            }
          />
        )}
      </SectionCard>
      {editing !== null && catalog.data !== undefined && (
        <AiProviderDialog
          catalog={catalog.data}
          provider={editing.provider}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
