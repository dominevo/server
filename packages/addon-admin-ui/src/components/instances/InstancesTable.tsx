/**
 * The one table of a collection of connections (Logs → Destinations, Connectivity → Email, …):
 * a row per instance of each provider that keeps `integration-instances` records, and a fixed
 * row per provider that has none. A pill per record-holding provider filters it, and Add is
 * offered for every `multiple` provider however many rows it already has. Every row, name and switch is derived from the
 * capabilities; the page names only the function cap and its wording.
 *
 * Loading, failed and empty are three different answers (D315): the empty message appears only
 * once every query has answered with nothing.
 */
import {
  Badge,
  Button,
  type DataColumn,
  DataTable,
  type DataTableRowApi,
  EmptyState,
  ErrorBox,
  formatLocaleDateTime,
  IconButton,
  PageHeaderActions,
  SECTION_CARD,
  SectionCard,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useAddonsSetCapabilityProviderEnabled,
  useInstancesOfCap,
  useItemFormUrl,
  useSystem,
  pushToast,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { Link2, Link2Off, Loader2, type LucideIcon, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { fillBrokerConnectPath, startServerNavigation } from '../../lib/broker-oauth-popup'
import { RestartButton } from '../integration-hub/addon-controls'
import { IntegrationActivity } from '../integration-hub/IntegrationActivity'
import {
  type TestVerdict,
  TestVerdictBanner,
  toTestVerdict,
} from '../integrations/connection-test-verdict'
import { IntegrationWizard } from '../integrations/IntegrationWizard'
import { FixedRowSettingsDialog } from './FixedRowSettingsDialog'
import { InstanceEditorDialog } from './InstanceEditorDialog'
import { type InstanceInstallLink, InstanceProviderPills } from './InstanceProviderPills'
import { InstanceSwitchCell } from './InstanceSwitchCell'
import {
  creatableKinds,
  creatableProviders,
  type FixedRow,
  filterRows,
  formatEditRef,
  type InstanceRow,
  needsKindPicker,
  type PanelRow,
  parseEditRef,
  providerPills,
  rowAllows,
  providersOf,
  sectionDescription,
  statusText,
  type TypedIdRuleFor,
  targetsPinning,
} from './instances-model'
import { KindCell } from './kind-cell'
import { HOLDER_QUERY_KEY, type InstancesData, useInstancesData } from './use-instances-data'

/** The `?<key>=` that holds an open instance in the URL. */
const EDIT_KEY = 'instance'

/** What a page knows of one instance row that the shared columns would say wrong. */
export interface InstanceRowView {
  /** `false`: the record is never turned off, so the On cell stays empty. */
  readonly canSwitch?: boolean
  /** Replaces the Configured / status badges. */
  readonly status?: ReactNode
  /** Under the name. */
  readonly detail?: ReactNode
  /** What a delete takes away, already translated, in place of the record and its credentials. */
  readonly deleteMessage?: string
}

export interface InstancesTableProps {
  /** The function capability whose providers are listed (`log-destination`, `smtp-provider`). */
  readonly functionCap: string
  readonly icon: LucideIcon
  /** The card's heading. Left out on a page whose header already names the one table it holds. */
  readonly title?: string
  readonly subtitle?: string
  readonly emptyTitle: string
  readonly emptyDescription: string
  readonly addLabel: string
  /** The add-on catalogue link at the right of the sub-header, when the function has providers to install. */
  readonly install?: InstanceInstallLink
  /**
   * Columns a page adds after On and before the row actions (a count, a link). The table owns
   * the built-in ones; the page owns the cap-specific cell.
   */
  readonly extraColumns?: readonly DataColumn<PanelRow>[]
  /** A block at the top of an instance's edit dialog (setup, pairing). Called per record. */
  readonly lead?: (row: InstanceRow) => ReactNode
  /**
   * Controls a page adds to an instance row's action cell, before Edit (a join, a drain, a
   * re-pair). Called per instance row; a fixed row has none.
   */
  readonly rowActions?: (row: InstanceRow) => ReactNode
  /**
   * The whole row opens the record's edit (a click anywhere that is not a control), so the row has
   * no Edit button. Off by default: a list that keeps its Edit button stays as it was.
   */
  readonly rowOpensEdit?: boolean
  /**
   * Controls a page adds to a FIXED row's action cell, before Edit: a provider that keeps no
   * records still has a lifecycle the page owns (a tunnel's Start / Stop). Called per fixed row.
   */
  readonly fixedRowActions?: (row: FixedRow) => ReactNode
  /** An instance row whose delete the page knows the hub would refuse shows no Delete. Absent keeps it. */
  readonly canDelete?: (row: InstanceRow) => boolean
  /**
   * One sentence the page adds to a record's delete confirmation: what else goes with it
   * (a Terminal's camera). Null adds nothing.
   */
  readonly deleteNote?: (row: InstanceRow) => string | null
  /**
   * A page that can answer a refused delete (a forced delete behind a second confirmation) gets the
   * error first: `true` means it handled it, `false` leaves the generic failure toast.
   */
  readonly onDeleteRefused?: (row: InstanceRow, err: unknown) => Promise<boolean>
  /**
   * Controls a page adds to the page header beside Add (refresh every source at once). Called
   * with the instance rows the table lists; it returns nothing when the kind has no such action.
   */
  readonly pageActions?: (rows: readonly InstanceRow[]) => ReactNode
  /** The kinds whose new record is named by the operator, not minted (an immutable typed id). */
  readonly typedId?: TypedIdRuleFor
  /**
   * Narrows the rows an embedding page shows (a tab that manages only some kinds). The provider
   * pills and Add stay those of the whole function.
   */
  readonly rowFilter?: (row: PanelRow) => boolean
  /** The order a page wants its rows in (rows of one kind kept together). Same rows, no other change. */
  readonly arrangeRows?: (rows: readonly PanelRow[]) => readonly PanelRow[]
  /** Called per instance row; `undefined` leaves the shared cells as they are. */
  readonly rowView?: (row: InstanceRow) => InstanceRowView | undefined
  /** A record was saved from the dialog: a page with reads of its own refreshes them. */
  readonly onSaved?: () => void
  /**
   * The Kind cell's label for a row whose provider declares no kind of its own (a fixed row, or a
   * record of a provider without kinds): the cell then still shows the provider's icon and this
   * label, so the column never holds a blank. Absent keeps the column hidden when no row has a kind.
   */
  readonly defaultKindLabel?: string
  /** The words of the editor's test button, already translated (a notifier's "Send test"). */
  readonly testLabel?: string
  /** What that test does, one sentence under the form, already translated. */
  readonly testHint?: string
}

/**
 * Keeps a click on a row's own controls (switch, actions) from also reaching the row, when the whole
 * row is the edit affordance. The table runs `onRowClick` for any click inside the row.
 */
function RowControlsBoundary({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    // ui-check-ok: a click boundary, not a control; its children carry the roles and keys
    <span className="contents" onClick={(event) => event.stopPropagation()}>
      {children}
    </span>
  )
}

/** A row action: the library tooltip shows the same words as the accessible name. */
function RowIconButton(props: ComponentProps<typeof IconButton>): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger>
        <IconButton {...props} />
      </TooltipTrigger>
      <TooltipContent>{props['aria-label']}</TooltipContent>
    </Tooltip>
  )
}

/** The badge tooltip: the provider's detail and, when known, when the remote was last probed. */
function statusTitle(row: InstanceRow): string | undefined {
  const parts = [
    row.status?.detail,
    row.lastCheckedAt !== undefined ? formatLocaleDateTime(row.lastCheckedAt) : undefined,
  ].filter((p): p is string => p !== undefined && p.length > 0)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

function StateCell({ row }: { readonly row: InstanceRow }): ReactElement {
  const { t } = useTranslation()
  // A switched-off row is quiet, not broken (D62): one neutral badge, no status of its own.
  if (!row.enabled) {
    return (
      <span className="flex flex-wrap items-center gap-1">
        <Badge variant="default">{t('providerInstances.off', 'Off')}</Badge>
      </span>
    )
  }
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge variant={row.configured ? 'success' : 'default'}>
        {row.configured
          ? t('providerInstances.configured', 'Configured')
          : t('providerInstances.notConfigured', 'Not configured')}
      </Badge>
      {row.status !== undefined && (
        <Badge
          variant={
            row.status.state === 'error'
              ? 'danger'
              : row.status.state === 'ok'
                ? 'success'
                : 'default'
          }
          title={statusTitle(row)}
        >
          {statusText(row.status)}
        </Badge>
      )}
    </span>
  )
}

/** The Kind cell's text: the record's own kind, else the table's default, else nothing. */
export function kindLabelOf(
  row: { readonly kind: 'fixed' } | { readonly kind: 'instance'; readonly kindLabel?: string },
  defaultKindLabel: string | undefined,
): string {
  if (row.kind === 'instance' && row.kindLabel !== undefined && row.kindLabel.length > 0) {
    return row.kindLabel
  }
  return defaultKindLabel ?? ''
}

function EnableCell({
  row,
  functionCap,
}: {
  readonly row: Extract<PanelRow, { kind: 'fixed' }>
  readonly functionCap: string
}): ReactElement {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const setEnabled = useAddonsSetCapabilityProviderEnabled({
    onSuccess: () => void queryClient.invalidateQueries(),
  })
  return (
    <Switch
      checked={row.isActive}
      disabled={setEnabled.isPending}
      aria-label={t('providerInstances.enable', 'Enable {{name}}', {
        name: row.providerName,
      })}
      // save-discard: instant by design — the switch turns a built-in provider on or off for the
      // function (an action on a running integration, like the snooze)
      onCheckedChange={(enabled) =>
        setEnabled.mutate({
          capName: functionCap,
          addonId: row.addonId,
          enabled,
        })
      }
    />
  )
}

export function InstancesTable({
  functionCap,
  icon,
  title,
  subtitle,
  emptyTitle,
  emptyDescription,
  addLabel,
  install,
  extraColumns,
  lead,
  rowActions,
  rowOpensEdit = false,
  fixedRowActions,
  canDelete,
  deleteNote,
  onDeleteRefused,
  pageActions,
  typedId,
  rowFilter,
  arrangeRows,
  rowView,
  onSaved,
  testLabel,
  testHint,
  defaultKindLabel,
}: InstancesTableProps): ReactElement {
  const { t } = useTranslation()
  const system = useSystem()
  const queryClient = useQueryClient()
  const data = useInstancesData(functionCap)
  const form = useItemFormUrl({
    editKey: EDIT_KEY,
    newKey: `${EDIT_KEY}-new`,
    push: true,
  })
  const [testing, setTesting] = useState<string | null>(null)
  const [lastTest, setLastTest] = useState<{
    readonly name: string
    readonly verdict: TestVerdict
  } | null>(null)

  // The notification targets, read as the instances of `notification-output`: what pins a relay.
  const targets = useInstancesOfCap({ functionCap: 'notification-output' })
  const pinningCount = useCallback(
    (id: string): number => targetsPinning(targets.data ?? [], id).length,
    [targets.data],
  )
  const [activityAddon, setActivityAddon] = useState<string | null>(null)
  const [providerFilter, setProviderFilter] = useState<string | null>(null)

  const creatable = useMemo(() => creatableProviders(data.holders), [data.holders])
  const pills = useMemo(
    () => providerPills(data.functionProviders, data.rows, data.displayNames),
    [data.functionProviders, data.rows, data.displayNames],
  )
  // A filter whose provider left the list falls back to nothing selected (every provider).
  const activeFilter = pills.some((p) => p.addonId === providerFilter) ? providerFilter : null
  const visibleRows = useMemo(() => {
    const byProvider = filterRows(data.rows, activeFilter)
    const kept = rowFilter === undefined ? byProvider : byProvider.filter(rowFilter)
    return arrangeRows === undefined ? kept : arrangeRows(kept)
  }, [data.rows, activeFilter, rowFilter, arrangeRows])
  const nameOf = useCallback(
    (addonId: string): string => data.displayNames.get(addonId) ?? addonId,
    [data.displayNames],
  )

  const runTest = useCallback(
    async (row: InstanceRow): Promise<void> => {
      setTesting(row.key)
      setLastTest(null)
      try {
        const result = await system.trpcClient.integrationInstances.testInstance.mutate({
          addonId: row.addonId,
          id: row.id,
          values: {},
        })
        setLastTest({ name: row.name, verdict: toTestVerdict(result) })
      } catch (err: unknown) {
        // A transport failure of the CALL is not a verdict on the credentials.
        const message = err instanceof Error ? err.message : String(err)
        setLastTest({
          name: row.name,
          verdict: { status: 'inconclusive', error: message },
        })
      } finally {
        setTesting(null)
      }
    },
    [system],
  )

  const runDelete = useCallback(
    async (row: InstanceRow, table: DataTableRowApi<PanelRow>): Promise<void> => {
      // A failed look-up only drops the warning below; the delete itself still asks.
      const pinning = targetsPinning(targets.data ?? [], row.id)
      const pinned =
        pinning.length > 0
          ? ` ${t(
              'providerInstances.deletePinned',
              'These notification targets use it and will stop delivering: {{names}}.',
              { names: pinning.join(', ') },
            )}`
          : ''
      const note = deleteNote?.(row) ?? null
      await table.destructive(row, {
        title: t('providerInstances.deleteTitle', 'Delete {{name}}?', {
          name: row.name,
        }),
        message: `${
          rowView?.(row)?.deleteMessage ??
          t('providerInstances.deleteMessage', 'The record and its stored credentials are removed.')
        }${pinned}${note === null ? '' : ` ${note}`}`,
        confirmLabel: t('common.delete', 'Delete'),
        run: async () => {
          try {
            await system.trpcClient.integrationInstances.deleteInstance.mutate({
              addonId: row.addonId,
              id: row.id,
            })
            await queryClient.invalidateQueries({
              queryKey: [HOLDER_QUERY_KEY],
            })
          } catch (err: unknown) {
            // The page took over a refused delete (a forced delete behind a second ask).
            if (onDeleteRefused !== undefined && (await onDeleteRefused(row, err))) return
            throw err
          }
        },
      })
    },
    [deleteNote, onDeleteRefused, queryClient, rowView, system, t, targets.data],
  )

  const showKind = useMemo(
    () =>
      defaultKindLabel !== undefined ||
      data.rows.some((row) => row.kind === 'instance' && row.kindLabel !== undefined),
    [data.rows, defaultKindLabel],
  )
  // An interactive link or unlink opens the provider's own route; the list refreshes when it ends.
  const runLink = useCallback(
    (path: string | undefined, id: string): void => {
      if (path === undefined) return
      startServerNavigation(fillBrokerConnectPath(path, id), () => {
        void queryClient.invalidateQueries({ queryKey: [HOLDER_QUERY_KEY] })
      })
    },
    [queryClient],
  )

  const columns = useMemo<readonly DataColumn<PanelRow>[]>(
    () => [
      {
        key: 'name',
        mobile: 'primary',
        // A fixed row's description is prose: it wraps inside the cell instead of widening the table.
        nowrap: false,
        header: t('providerInstances.colName', 'Name'),
        sortValue: (row) => row.name,
        render: (row) => (
          <span className="flex flex-col">
            <span
              className={`font-medium ${
                row.kind === 'instance' && !row.enabled
                  ? 'text-foreground-muted'
                  : 'text-foreground'
              }`}
            >
              {row.name}
            </span>
            {row.kind === 'fixed' && row.description.length > 0 && (
              <span
                className="line-clamp-2 text-caption text-foreground-subtle"
                title={row.description}
              >
                {row.description}
              </span>
            )}
            {row.kind === 'instance' && rowView?.(row)?.detail}
          </span>
        ),
      },
      {
        key: 'provider',
        mobile: 'hidden',
        header: t('providerInstances.colProvider', 'Provider'),
        sortValue: (row) => row.providerName,
        render: (row) => <span className="text-foreground-muted">{row.providerName}</span>,
      },
      ...(showKind
        ? [
            {
              key: 'kind',
              mobile: 'hidden' as const,
              header: t('providerInstances.colKind', 'Kind'),
              sortValue: (row: PanelRow) => kindLabelOf(row, defaultKindLabel),
              render: (row: PanelRow) => {
                const label = kindLabelOf(row, defaultKindLabel)
                if (label === '') return <span className="text-foreground-muted" />
                return (
                  <KindCell
                    addonId={row.addonId}
                    providerName={row.providerName}
                    label={label}
                    {...(row.kind === 'instance' && row.kindIconUrl !== undefined
                      ? { iconUrl: row.kindIconUrl }
                      : {})}
                    {...(row.kind === 'instance' && row.links !== undefined
                      ? { links: row.links }
                      : {})}
                  />
                )
              },
            },
          ]
        : []),
      {
        key: 'state',
        mobile: 'detail',
        header: t('instances.colStatus', 'Status'),
        notSortableReason: t(
          'providerInstances.stateNotSortable',
          'A row carries a badge, not a value to order by.',
        ),
        render: (row) =>
          row.kind === 'instance' ? (
            (rowView?.(row)?.status ?? <StateCell row={row} />)
          ) : (
            <Badge variant={row.isActive ? 'success' : 'default'}>
              {row.isActive ? t('instances.active', 'Active') : t('providerInstances.off', 'Off')}
            </Badge>
          ),
      },
      {
        key: 'on',
        mobile: 'keep',
        header: t('providerInstances.colOn', 'On'),
        notSortableReason: t(
          'providerInstances.onNotSortable',
          'A switch is not a value to order by.',
        ),
        render: (row) => (
          <RowControlsBoundary>
            {row.kind === 'fixed' ? (
              <EnableCell row={row} functionCap={functionCap} />
            ) : rowView?.(row)?.canSwitch === false ? null : (
              <InstanceSwitchCell row={row} pinning={pinningCount(row.id)} />
            )}
          </RowControlsBoundary>
        ),
      },
      ...(extraColumns ?? []),
      {
        key: 'actions',
        mobile: 'keep',
        align: 'right',
        notSortableReason: t('providerInstances.actionsNotSortable', 'Row actions are not values.'),
        render: (row, _index, table) => (
          <RowControlsBoundary>
            <span className="inline-flex items-center gap-1">
              {row.kind === 'instance' && row.connectPath !== undefined && (
                <RowIconButton
                  icon={Link2}
                  variant="ghost"
                  size="sm"
                  aria-label={t('providerInstances.connectRow', 'Connect {{name}}', {
                    name: row.name,
                  })}
                  onClick={() => runLink(row.connectPath, row.id)}
                />
              )}
              {row.kind === 'instance' && row.disconnectPath !== undefined && (
                <RowIconButton
                  icon={Link2Off}
                  variant="ghost"
                  size="sm"
                  aria-label={t('providerInstances.disconnectRow', 'Disconnect {{name}}', {
                    name: row.name,
                  })}
                  onClick={() => runLink(row.disconnectPath, row.id)}
                />
              )}
              {row.kind === 'instance' && row.canTest && (
                <RowIconButton
                  icon={testing === row.key ? Loader2 : Play}
                  variant="ghost"
                  size="sm"
                  aria-label={t('providerInstances.testRow', 'Test {{name}}', {
                    name: row.name,
                  })}
                  disabled={testing !== null}
                  onClick={() => void runTest(row)}
                />
              )}
              {row.kind === 'instance' && rowActions?.(row)}
              {row.kind === 'fixed' && fixedRowActions?.(row)}
              {!rowOpensEdit && rowAllows(row, 'edit') && (
                <RowIconButton
                  icon={Pencil}
                  variant="ghost"
                  size="sm"
                  aria-label={t('providerInstances.editRow', 'Edit {{name}}', {
                    name: row.name,
                  })}
                  onClick={() =>
                    form.openEdit(
                      formatEditRef(row.addonId, row.kind === 'instance' ? row.id : undefined),
                    )
                  }
                />
              )}
              <RestartButton
                iconOnly
                addonId={row.addonId}
                displayName={row.providerName}
                description={t(
                  'providerInstances.restartConfirm',
                  'Restarts the addon on the hub. If it shares a runner group, every addon in that group restarts with it.',
                )}
              />
              {row.kind === 'instance' &&
                rowAllows(row, 'delete') &&
                (canDelete?.(row) ?? true) && (
                  <RowIconButton
                    icon={Trash2}
                    variant="ghost"
                    size="sm"
                    aria-label={t('providerInstances.deleteRow', 'Delete {{name}}', {
                      name: row.name,
                    })}
                    onClick={() => void runDelete(row, table)}
                  />
                )}
            </span>
          </RowControlsBoundary>
        ),
      },
    ],
    [
      extraColumns,
      form,
      functionCap,
      pinningCount,
      rowActions,
      rowView,
      rowOpensEdit,
      fixedRowActions,
      canDelete,
      runDelete,
      runLink,
      runTest,
      showKind,
      defaultKindLabel,
      t,
      testing,
    ],
  )

  let body: ReactElement
  if (data.state === 'error') {
    body = (
      <div className="p-3">
        <ErrorBox
          title={t('providerInstances.loadFailed', 'Could not load the list')}
          message={data.error ?? ''}
          onRetry={data.refetch}
        />
      </div>
    )
  } else if (data.state === 'pending') {
    body = (
      <div className="flex items-center gap-2 p-3 text-xs text-foreground-subtle">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t('providerInstances.loading', 'Loading…')}
      </div>
    )
  } else if (data.rows.length === 0) {
    body = <EmptyState icon={icon} title={emptyTitle} description={emptyDescription} />
  } else {
    body = (
      <DataTable
        columns={columns}
        rows={visibleRows}
        rowKey={(row) => row.key}
        bordered={false}
        {...(rowOpensEdit
          ? {
              onRowClick: (row: PanelRow) => {
                if (rowAllows(row, 'edit')) {
                  form.openEdit(
                    formatEditRef(row.addonId, row.kind === 'instance' ? row.id : undefined),
                  )
                }
              },
            }
          : {})}
        onRowActionError={(message, row) =>
          pushToast({
            title: t('providerInstances.deleteFailed', 'Could not delete'),
            message: `${row.name}: ${message}`,
            severity: 'critical',
          })
        }
        emptyMessage={t('instances.noneForProvider', 'This provider has no instance yet.')}
      />
    )
  }

  // Add stays visible; when nothing is creatable it is disabled and says why.
  const blocked = data.holders.filter((h) => !creatable.includes(h)).map((h) => nameOf(h.addonId))
  const addDisabledReason =
    creatable.length > 0
      ? undefined
      : blocked.length > 0
        ? t(
            'instances.addBlocked',
            '{{names}}: only one instance is allowed and it already exists.',
            {
              names: blocked.join(', '),
            },
          )
        : t('instances.addNone', 'No provider here can hold instances.')

  // Add lists every kind it can create, across providers; a selected pill narrows it to its own.
  const chosen = creatable.filter((h) => h.addonId === activeFilter)
  const addable = creatableKinds(chosen.length > 0 ? chosen : creatable, nameOf)
  const onAdd = (): void => {
    const only = addable.length === 1 ? addable[0] : undefined
    if (only !== undefined) form.openEdit(formatEditRef(only.addonId, null, only.kind))
    else form.openNew()
  }

  const content = (
    <>
      {subtitle !== undefined && (
        <p className="px-3 pt-2 text-xs text-foreground-muted">{subtitle}</p>
      )}
      {data.state === 'ready' && addDisabledReason !== undefined && (
        <p className="px-3 pt-1 text-caption text-foreground-subtle">{addDisabledReason}</p>
      )}
      {data.state === 'ready' && (
        <>
          <PageHeaderActions>
            {pageActions?.(data.rows.filter((row): row is InstanceRow => row.kind === 'instance'))}
            <Button
              size="sm"
              variant="primary"
              disabled={addDisabledReason !== undefined}
              title={addDisabledReason}
              onClick={onAdd}
            >
              <Plus className="h-3.5 w-3.5" />
              {addLabel}
            </Button>
          </PageHeaderActions>
          <InstanceProviderPills
            pills={pills}
            selected={activeFilter}
            onSelect={setProviderFilter}
            fallbackIcon={icon}
            {...(install !== undefined ? { install } : {})}
          />
        </>
      )}
      {body}
      {data.state === 'ready' && data.rows.length > 0 && (
        <div className="p-3">
          <ProviderActivity rows={data.rows} selected={activityAddon} onSelect={setActivityAddon} />
        </div>
      )}
      {lastTest !== null && (
        <div className="space-y-1 p-3">
          <p className="text-caption font-medium text-foreground">{lastTest.name}</p>
          <TestVerdictBanner verdict={lastTest.verdict} />
        </div>
      )}
      {data.state === 'ready' && form.state.mode === 'new' && (
        <IntegrationWizard
          open
          onClose={form.close}
          pickFrom={{
            title: addLabel,
            providers: addable.map((entry) => ({
              addonId: entry.addonId,
              name: entry.label,
              description:
                entry.kind === undefined
                  ? (data.descriptions.get(entry.addonId) ?? '')
                  : entry.providerName,
              ...(entry.kind !== undefined ? { kind: entry.kind } : {}),
              ...(entry.iconUrl !== undefined ? { iconUrl: entry.iconUrl } : {}),
            })),
            onPick: (addonId, kind) => form.openEdit(formatEditRef(addonId, null, kind)),
          }}
        />
      )}
      {data.state === 'ready' && form.state.mode === 'edit' && (
        <EditDialog
          key={form.state.id}
          refValue={form.state.id}
          data={data}
          nameOf={nameOf}
          onClose={form.close}
          functionCap={functionCap}
          onOpen={(addonId, id) => form.openEdit(formatEditRef(addonId, id))}
          {...(lead !== undefined ? { lead } : {})}
          {...(typedId !== undefined ? { typedId } : {})}
          {...(testLabel !== undefined ? { testLabel } : {})}
          {...(testHint !== undefined ? { testHint } : {})}
          {...(onSaved !== undefined ? { onSaved } : {})}
        />
      )}
    </>
  )
  if (title === undefined) {
    return (
      <section aria-label={addLabel} className={SECTION_CARD}>
        {content}
      </section>
    )
  }
  return (
    <SectionCard headingId={`provider-instances-${functionCap}`} title={title} icon={icon}>
      {content}
    </SectionCard>
  )
}

/** The activity log of the addons behind these rows, one at a time. */
export function ProviderActivity({
  rows,
  selected,
  onSelect,
}: {
  readonly rows: readonly PanelRow[]
  readonly selected: string | null
  readonly onSelect: (addonId: string) => void
}): ReactElement | null {
  const { t } = useTranslation()
  const chips = useMemo(() => providersOf(rows), [rows])
  const first = chips[0]
  if (first === undefined) return null
  // A selection whose provider left the list falls back to the first row's provider.
  const current = chips.find((c) => c.addonId === selected) ?? first
  return (
    <IntegrationActivity
      addonId={current.addonId}
      switcher={
        chips.length > 1 ? (
          <div
            role="group"
            aria-label={t('providerInstances.activityProvider', 'Activity of')}
            className="flex flex-wrap items-center gap-1"
          >
            {chips.map((chip) => (
              <Button
                key={chip.addonId}
                variant="unstyled"
                type="button"
                aria-pressed={chip.addonId === current.addonId}
                onClick={() => onSelect(chip.addonId)}
                className={`rounded px-2 py-0.5 text-caption font-medium transition-colors ${
                  chip.addonId === current.addonId
                    ? 'bg-primary/10 text-primary-text'
                    : 'text-foreground-subtle hover:bg-surface-hover hover:text-foreground'
                }`}
              >
                {chip.name}
              </Button>
            ))}
          </div>
        ) : undefined
      }
    />
  )
}

function EditDialog({
  refValue,
  data,
  nameOf,
  onClose,
  onOpen,
  lead,
  typedId,
  functionCap,
  testLabel,
  testHint,
  onSaved,
}: {
  readonly refValue: string
  readonly onSaved?: () => void
  readonly data: InstancesData
  readonly functionCap: string
  readonly testLabel?: string
  readonly testHint?: string
  readonly nameOf: (addonId: string) => string
  readonly onClose: () => void
  /** Opens a record's editor; a create hands over to it so the record's lead (setup, pairing) shows. */
  readonly onOpen: (addonId: string, id: string) => void
  readonly lead?: (row: InstanceRow) => ReactNode
  readonly typedId?: TypedIdRuleFor
}): ReactElement | null {
  const ref = parseEditRef(refValue)
  if (ref.kind === 'fixed') {
    return (
      <FixedRowSettingsDialog addonId={ref.addonId} title={nameOf(ref.addonId)} onClose={onClose} />
    )
  }
  const holder = data.holders.find((h) => h.addonId === ref.addonId)
  if (holder === undefined) return null
  const instance =
    ref.kind === 'instance' ? (holder.instances.find((i) => i.id === ref.id) ?? null) : null
  // A link to a record that no longer exists opens nothing.
  if (ref.kind === 'instance' && instance === null) return null
  // A create names the kind it was picked for: the editor opens on that kind alone, called by it
  // when the provider offers several (an "Email" target, not a "Notifiers" one).
  const picked =
    ref.kind === 'create' && ref.kindId !== undefined
      ? sectionDescription(holder.description, functionCap, ref.kindId)
      : null
  const description = picked ?? holder.description
  const pickedLabel =
    picked !== null && needsKindPicker(holder.description) ? picked.kinds?.[0]?.label : undefined
  const leadRow = data.rows.find(
    (row): row is InstanceRow =>
      row.kind === 'instance' && row.addonId === ref.addonId && row.id === instance?.id,
  )
  return (
    <EditorForRecord
      addonId={ref.addonId}
      {...(lead !== undefined && leadRow !== undefined ? { lead: lead(leadRow) } : {})}
      providerName={pickedLabel ?? nameOf(ref.addonId)}
      description={description}
      instance={instance}
      onClose={onClose}
      onOpen={onOpen}
      {...(onSaved !== undefined ? { onSaved } : {})}
      {...(typedId !== undefined ? { typedId } : {})}
      {...(testLabel !== undefined ? { testLabel } : {})}
      {...(testHint !== undefined ? { testHint } : {})}
    />
  )
}

/**
 * The editor of one record, or of a record being created: a create that succeeds closes itself
 * and opens the new record's editor, because the lead (a Connect, a pairing) only exists for a
 * record and a first-time operator would not find it otherwise.
 */
function EditorForRecord(
  props: ComponentProps<typeof InstanceEditorDialog> & {
    readonly onOpen: (addonId: string, id: string) => void
  },
): ReactElement {
  const { onOpen, onClose, onSaved, ...rest } = props
  const created = useRef<string | null>(null)
  const creating = props.instance === null
  return (
    <InstanceEditorDialog
      {...rest}
      onSaved={(id) => {
        if (creating) created.current = id
        onSaved?.(id)
      }}
      onClose={() => {
        if (created.current !== null) onOpen(props.addonId, created.current)
        else onClose()
      }}
    />
  )
}
