/**
 * DeviceExportPanel — generic, addon-agnostic surface for the
 * `device-export` capability.
 *
 * Renders the COMMON device-export surface for a single export addon
 * (HomeAssistant via MQTT, HomeKit/HAP, Alexa Smart Home, …):
 *
 *   - a link-state status badge + exposed-device count from `getStatus`,
 *   - an optional "Setup" section (pairing QR + copyable fields) from
 *     the cap's `setup` block,
 *   - ONE unified devices overview — the shared `<DeviceTable>` (the same
 *     table every device list uses: Type / Role / Integration filters,
 *     selection over the filtered rows), restricted to this exporter's
 *     `listSupportedDeviceKinds`.
 *
 * ── What an entry shows, and what it deliberately does not ───────────
 *
 * A selection box plus NAME, TYPE, ROLE, INTEGRATION and EXPORT. That is
 * the whole row.
 *
 * It used to be the full device-mode row — Hardware (manufacturer ·
 * model), Features, and the merged Preview cell carrying the per-type
 * live control, the battery/charging pills, the snapshot eye, the reboot
 * quick-action, the PTZ button and the reachability dot. Every one of
 * those is reachable on `/devices` and on the device's own page; none of
 * them existed only here, which is the ONLY reason they were removable.
 * The Expose toggle is the affordance this surface owns, so it stays —
 * and the name is the link to the device page (a row click is not navigation).
 *
 * ── Multi-select, and why every run reports ──────────────────────────
 *
 * Selecting rows exposes (or unexposes) them in one go. The toolbar
 * always names the COUNT the buttons will act on, and every run — bulk
 * or single-row — ends in a summary that names the devices on both
 * sides. A generic "export failed" would leave the operator re-running
 * the whole set to discover which half landed; and the previous
 * single-row toggle used `mutate` with no `onError`, so a refused
 * accessory changed nothing on screen at all.
 *
 * This composite is the reusable replacement for the per-addon
 * Module-Federation overview tables that each export addon used to
 * ship. It is driven entirely by the `device-export` cap — there are no
 * Alexa / HAP / MQTT specifics here. Mount it next to an export addon's
 * standard settings form (e.g. in the addon-settings modal).
 *
 * Routing note: `device-export` is a collection cap. Export addons are
 * all `hub-only`, so the panel queries `nodeId: 'hub'`. It also passes
 * `addonId` so the codegen'd cap-router resolves THIS addon's provider
 * within the local collection — when multiple device-export addons are
 * co-installed each panel shows its own provider, not provider[0].
 */

import { useUiText, type UiTextFn } from '../contexts/ui-text'
import {
  DeviceExportStatusSchema,
  ExportInstanceSchema,
  ExposedDeviceSchema,
  type ExportInstance,
  type PickableKind,
} from '@dominevo/types'
import { useQueryClient } from '@tanstack/react-query'
import { Eye, EyeOff, Loader2, QrCode as QrCodeIcon, Share2, Unlink2 } from 'lucide-react'
import { type MouseEvent, type ReactElement, useCallback, useMemo, useState } from 'react'
import { z } from 'zod'
import {
  useDeviceExportExposeDevice,
  useDeviceExportExposeEntity,
  useDeviceExportGetStatus,
  useDeviceExportListExposedDevices,
  useDeviceExportListInstances,
  useDeviceExportListExposedEntities,
  useDeviceExportListSupportedDeviceKinds,
  useDeviceExportListSupportedEntityKinds,
  useDeviceExportUnexposeDevice,
  useDeviceExportUnexposeEntity,
  useDeviceManagerListAll,
  usePickableEntitiesList,
  useIntegrationsList,
} from '../generated/system-hooks'
import { Badge } from '../primitives/badge'
import { Button } from '../primitives/button'
import { Popover, PopoverContent, PopoverTrigger } from '../primitives/popover'
import { CopyButton } from './copy-button'
import type { DeviceItemDevice } from './device-item/helpers'
import { useDeviceLabel } from './device-name'
import { DataTable, type DataColumn } from './data-table'
import { DeviceTable, type DeviceTableColumnSpec } from './device-table/device-table'
import type { DeviceTableIntegration } from './device-table/device-table-cells'
import { PAGE_SIZE_ALL, type PersistedPageSizeConfig } from '../hooks/use-persisted-page-size'
import { providerFilterId, providerFilterOptions } from './export-bulk-selection'
import { EmptyState } from './empty-state'
import { ErrorBox } from './error-box'
import {
  buildEntityRows,
  type ExportEntityRow,
  supportedEntityKinds,
  unreadableEntityKinds,
} from './export-entity-rows'
import { QrCode } from './qr-code'
import { SettingRow } from './setting-row'

type DeviceExportStatus = z.infer<typeof DeviceExportStatusSchema>
type ExposedDevice = z.infer<typeof ExposedDeviceSchema>
type ExportSetup = NonNullable<DeviceExportStatus['setup']>
type ExportSetupField = NonNullable<ExportSetup['fields']>[number]

const ExposedDeviceArraySchema = z.array(ExposedDeviceSchema)
const ExportInstanceArraySchema = z.array(ExportInstanceSchema)

// `deviceManager.listAll` rows are codegen'd with the loose collection
// wire output. Parse each row into the exact `DeviceItemDevice` shape
// `<DeviceTable>` needs — this both validates the wire data and yields a
// typed row without an `as` cast (matching the file's safeParse style).
const DeviceItemRowSchema = z.object({
  id: z.number(),
  stableId: z.string(),
  addonId: z.string(),
  type: z.string(),
  name: z.string(),
  online: z.boolean(),
  disabled: z.boolean(),
  parentDeviceId: z.number().nullable(),
  role: z.string().nullable().optional(),
  integrationId: z.string().nullable().optional(),
  features: z.array(z.string()).optional(),
  isCamera: z.boolean().optional(),
  // NO `sourceInfo`. The fleet read below is SLIM, and slim does not carry it
  // — leaving the key here would be a field this surface claims and can never
  // receive. Nothing on this surface reads it either: its only reader is
  // `resolveContainerPrimary`, reached from a `container` row, and a container
  // cannot appear in `candidateDevices` (every `device-export` provider's
  // `listSupportedDeviceKinds` is a set of leaf types). If a provider ever
  // declares `container`, this read must stop being slim in the same commit.
})
const IntegrationRowsSchema = z.array(
  z.object({ id: z.string(), addonId: z.string(), name: z.string() }),
)
const SupportedKindsSchema = z.array(z.string())

const STATUS_POLL_INTERVAL_MS = 10_000

/** Where the viewer's "rows per page" choice for this table is remembered. */
export const DEVICE_EXPORT_PAGE_SIZE_KEY = 'dominevo.device-export.pageSize'

/** Rows per page of the exported-devices table; the filter and select-all span every page. */
const DEVICE_EXPORT_PAGE_SIZE: PersistedPageSizeConfig = {
  options: [10, 25, 50, 100, PAGE_SIZE_ALL],
  defaultSize: 25,
  storageKey: DEVICE_EXPORT_PAGE_SIZE_KEY,
}

/**
 * The fleet-list poll. Deliberately the same 30 s as the window
 * `applyFleetQueryDefaults` registers for `deviceManager.listAll` (D274) —
 * this surface wants live data, not a window of its own, so the interval
 * matches the cadence at which every other consumer of the same key is
 * already willing to see a change.
 */
const FLEET_POLL_INTERVAL_MS = 30_000

export interface DeviceExportPanelProps {
  /**
   * Addon id of the export addon whose surface is rendered. Used for
   * labelling and to scope cache invalidation; the underlying cap
   * router resolves the (hub-resident) provider by `nodeId`.
   */
  readonly addonId: string
  /** The host router's navigate: a row click and a plain click on a name go through it (the name is a real link either way). */
  readonly onNavigate?: (path: string) => void
  /**
   * Render the exporter's error and Setup block (pairing QR, copyable fields)
   * inside the panel. Default true. A page that places the devices table at
   * the bottom renders `<DeviceExportSetup>` near the top instead and passes
   * false, so the pairing code is not buried under settings and logs.
   */
  readonly showSetup?: boolean
}

/** What the badge shows: the addon's link state, `unknown` while it has not answered (D315). */
type LinkBadgeState = DeviceExportStatus['linkState'] | 'unknown'

function statusVariant(
  state: LinkBadgeState,
  push: DeviceExportStatus['push'],
): 'success' | 'warning' | 'danger' {
  if (state === 'linked') return push === 'paused' ? 'warning' : 'success'
  if (state === 'error') return 'danger'
  return 'warning'
}

function capitaliseLinkState(
  t: UiTextFn,
  state: LinkBadgeState,
  push: DeviceExportStatus['push'],
): string {
  if (state === 'linked' && push === 'paused') {
    return t(
      'uiLibrary.deviceExport.linkedPushPaused',
      'Linked — proactive updates paused, re-link the skill in the Alexa app',
    )
  }
  if (state === 'unknown') return t('uiLibrary.deviceExport.statusUnknown', 'Unknown')
  if (state === 'linked') return t('uiLibrary.deviceExport.linked', 'Linked')
  if (state === 'unlinked') return t('uiLibrary.deviceExport.unlinked', 'Unlinked')
  if (state === 'error') return t('uiLibrary.deviceExport.error', 'Error')
  return state
}

/**
 * A single label/value row in the Setup section. `secret` rows mask the
 * value behind a reveal toggle; every row gets a copy button.
 *
 * Layout — including the L1 stack that keeps a long token readable on a phone
 * — is owned by the shared `<SettingRow>`; this component only decides what
 * the value and the affordances are.
 */
function SetupFieldRow({ field }: { readonly field: ExportSetupField }): ReactElement {
  const t = useUiText()
  const [revealed, setRevealed] = useState(false)
  const isSecret = field.secret === true
  const masked = isSecret && !revealed
  const displayValue = masked ? '•'.repeat(Math.min(field.value.length, 24)) : field.value

  return (
    <SettingRow
      label={field.label}
      valueClassName="font-mono"
      wrapValue
      actions={
        <>
          {isSecret && (
            <Button
              size="sm"
              variant="ghost"
              type="button"
              aria-label={
                revealed
                  ? t('uiLibrary.deviceExport.hideValue', 'Hide value')
                  : t('uiLibrary.deviceExport.revealValue', 'Reveal value')
              }
              onClick={() => setRevealed((v) => !v)}
            >
              {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </Button>
          )}
          {/* srLabel, not label: the row's own header already names the field,
              and rendering it again inside the button is what pushed the text
              over the value on a narrow screen. */}
          <CopyButton value={field.value} srLabel={field.label} />
        </>
      }
    >
      {displayValue || '—'}
    </SettingRow>
  )
}

/**
 * Generic "Setup" section — pairing QR + copyable label/value rows +
 * operator note. Driven entirely by the cap's `setup` block; renders
 * nothing addon-specific.
 */
function SetupSection({ setup }: { readonly setup: ExportSetup }): ReactElement {
  const t = useUiText()
  return (
    <div className="border-b border-border bg-surface-hover/10">
      <div className="flex items-center gap-2 px-2 sm:px-4 py-2 border-b border-border">
        <QrCodeIcon className="h-3.5 w-3.5 text-foreground-subtle shrink-0" />
        <span className="text-caption font-semibold text-foreground-subtle uppercase tracking-wide">
          {t('uiLibrary.deviceExport.setup', 'Setup')}
        </span>
      </div>
      <SetupBody setup={setup} />
    </div>
  )
}

/** The QR, note and copyable rows of a setup block — shared by the target section and a row's popover. */
function SetupBody({ setup }: { readonly setup: ExportSetup }): ReactElement {
  const t = useUiText()
  const fields = setup.fields ?? []
  return (
    <div className="flex flex-col gap-3 p-2 sm:p-4 sm:flex-row sm:items-start">
      {setup.qr && (
        <div className="shrink-0">
          <QrCode value={setup.qr} alt={t('uiLibrary.deviceExport.qr', 'Pairing QR code')} />
        </div>
      )}
      <div className="flex-1 min-w-0">
        {setup.note && (
          <p className="text-xs text-foreground-muted whitespace-pre-line mb-2">{setup.note}</p>
        )}
        {fields.length > 0 && (
          <div className="divide-y divide-border-subtle">
            {fields.map((field) => (
              <SetupFieldRow key={field.label} field={field} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** A device's OWN pairing block (a HomeKit camera is its own accessory): a QR button opening it. */
function DeviceSetupPopover({
  setup,
  label,
}: {
  readonly setup: ExportSetup
  readonly label: string
}): ReactElement {
  const t = useUiText()
  return (
    // A row click opens the device page; the QR button must not.
    <span onClick={(e) => e.stopPropagation()}>
      <Popover>
        <PopoverTrigger
          aria-label={t('uiLibrary.deviceExport.pairingOf', 'Pairing for {{name}}', {
            name: label,
          })}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-foreground-muted hover:bg-surface-hover hover:text-foreground"
        >
          <QrCodeIcon className="h-4 w-4" />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(92vw,26rem)] p-0">
          <SetupBody setup={setup} />
        </PopoverContent>
      </Popover>
    </span>
  )
}

/** Parse `getStatus` against the canonical cap schema (loose wire output). */
function parseStatus(data: unknown): DeviceExportStatus | null {
  const parsed = DeviceExportStatusSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

/**
 * What `listInstances` says. Three states, never collapsed (D315): an instance
 * list that has not answered is `pending`, one that failed or came back
 * malformed is `unknown`, and only an answered list is `answered` — even when
 * it is empty. None of the first two may read as "nothing exported".
 */
type InstancesState =
  | { readonly kind: 'pending' }
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'answered'
      readonly instances: readonly ExportInstance[]
    }

function useExportInstances(addonId: string): InstancesState {
  const query = useDeviceExportListInstances({ nodeId: 'hub', addonId }, { retry: false })
  return useMemo<InstancesState>(() => {
    if (query.data === undefined) return query.isError ? { kind: 'unknown' } : { kind: 'pending' }
    const parsed = ExportInstanceArraySchema.safeParse(query.data)
    return parsed.success ? { kind: 'answered', instances: parsed.data } : { kind: 'unknown' }
  }, [query.data, query.isError])
}

/** One instance's error and Setup block. Renders nothing when it reports neither. */
function InstanceSetup({
  addonId,
  instance,
  named,
}: {
  readonly addonId: string
  readonly instance: ExportInstance
  readonly named: boolean
}): ReactElement | null {
  const statusQuery = useDeviceExportGetStatus(
    { nodeId: 'hub', addonId, instanceId: instance.instanceId },
    { refetchInterval: STATUS_POLL_INTERVAL_MS, retry: false },
  )
  const status = useMemo(() => parseStatus(statusQuery.data), [statusQuery.data])
  if (!status?.error && !status?.setup) return null
  return (
    <div className="rounded-lg border border-border bg-surface overflow-hidden">
      {named && (
        <div className="px-2 sm:px-4 py-2 border-b border-border text-xs font-medium text-foreground">
          {instance.name}
        </div>
      )}
      {status.error && (
        <div className="px-2 sm:px-4 py-3 border-b border-border">
          <ErrorBox message={status.error} />
        </div>
      )}
      {status.setup && <SetupSection setup={status.setup} />}
    </div>
  )
}

/**
 * The exporter's error and Setup block on their own — for a page that shows
 * them above its settings while the devices table sits at the bottom. One block
 * per ENABLED instance (named when there are several); renders nothing while
 * the instances are unanswered or when none reports an error or a setup. Shares
 * `getStatus`'s query key with the panel, so mounting both costs one request.
 */
export function DeviceExportSetup({
  addonId,
  instanceId,
}: {
  readonly addonId: string
  /** Narrow to one instance (an instance's edit dialog); absent shows every enabled one. */
  readonly instanceId?: string
}): ReactElement | null {
  const state = useExportInstances(addonId)
  if (state.kind !== 'answered') return null
  const enabled = state.instances.filter(
    (i) => i.enabled && (instanceId === undefined || i.instanceId === instanceId),
  )
  if (enabled.length === 0) return null
  return (
    <>
      {enabled.map((instance) => (
        <InstanceSetup
          key={instance.instanceId}
          addonId={addonId}
          instance={instance}
          named={state.instances.length > 1}
        />
      ))}
    </>
  )
}

/** What a run did, per device, so the summary can name both sides. */
interface BulkOutcome {
  readonly action: ExportAction
  readonly total: number
  readonly succeeded: readonly string[]
  readonly failed: readonly BulkFailure[]
}

interface BulkFailure {
  readonly label: string
  readonly message: string
}

type ExportAction = 'expose' | 'unexpose'

interface ExportRowToggleProps {
  readonly addonId: string
  readonly device: DeviceItemDevice
  readonly exposed: boolean
  readonly busy: boolean
  readonly onToggle: (device: DeviceItemDevice, action: ExportAction) => void
}

/**
 * Per-row Expose/Exposed toggle. Reflects whether the row's device is exposed
 * to THIS exporter and flips it through the SAME runner the bulk buttons use —
 * so a single-row refusal is reported by name instead of vanishing, which is
 * what the previous fire-and-forget `mutate` did.
 *
 * The accessible name carries the device name (`Expose Garden cam`): several
 * of these live in one table, and "Expose" alone names none of them.
 */
function ExportRowToggle({
  addonId,
  device,
  exposed,
  busy,
  onToggle,
}: ExportRowToggleProps): ReactElement {
  const deviceLabel = useDeviceLabel(device, 'compact')
  return (
    <ExposeToggleButton
      addonId={addonId}
      label={deviceLabel}
      exposed={exposed}
      busy={busy}
      onToggle={(action) => onToggle(device, action)}
    />
  )
}

interface ExposeToggleButtonProps {
  readonly addonId: string
  /** The name the accessible label carries (`Expose Garden cam`). */
  readonly label: string
  readonly exposed: boolean
  readonly busy: boolean
  readonly onToggle: (action: ExportAction) => void
}

/** The Expose / Exposed button every row kind (device, action, notifier) shares. */
function ExposeToggleButton({
  addonId,
  label,
  exposed,
  busy,
  onToggle,
}: ExposeToggleButtonProps): ReactElement {
  const t = useUiText()
  const handleClick = (e: MouseEvent): void => {
    e.stopPropagation()
    if (busy) return
    onToggle(exposed ? 'unexpose' : 'expose')
  }
  return (
    <Button
      size="sm"
      variant={exposed ? 'ghost' : 'primary'}
      disabled={busy}
      onClick={handleClick}
      aria-label={
        exposed
          ? t('uiLibrary.deviceExport.unexposeDevice', 'Unexpose {{name}}', {
              name: label,
            })
          : t('uiLibrary.deviceExport.exposeDevice', 'Expose {{name}}', {
              name: label,
            })
      }
      title={
        exposed
          ? t('uiLibrary.deviceExport.stopTitle', 'Stop exposing to "{{addon}}"', {
              addon: addonId,
            })
          : t('uiLibrary.deviceExport.exposeTitle', 'Expose to "{{addon}}"', {
              addon: addonId,
            })
      }
    >
      {exposed ? (
        <>
          <Unlink2 className="mr-1 h-3.5 w-3.5" />
          {t('uiLibrary.deviceExport.exposed', 'Exposed')}
        </>
      ) : (
        <>
          <Share2 className="mr-1 h-3.5 w-3.5" />
          {t('uiLibrary.deviceExport.expose', 'Expose')}
        </>
      )}
    </Button>
  )
}

/**
 * The result of the last run, named device by device.
 *
 * Rendered for a CLEAN run too. "It probably worked" is not something an
 * operator should have to infer from silence, and a summary that appears only
 * on failure trains them to read no news as good news right up until the one
 * time the render itself was what failed.
 */
function BulkSummary({
  outcome,
  onDismiss,
}: {
  readonly outcome: BulkOutcome
  readonly onDismiss: () => void
}): ReactElement {
  const t = useUiText()
  const clean = outcome.failed.length === 0
  return (
    <div
      data-testid="export-bulk-summary"
      className={`flex flex-col gap-1 px-2 sm:px-4 py-2 border-b border-border text-caption ${
        clean ? 'text-foreground-subtle' : 'text-danger'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          {outcome.action === 'expose'
            ? t(
                'uiLibrary.deviceExport.bulkExposed',
                {
                  one: 'Exposed {{done}} of {{count}} selected device.',
                  other: 'Exposed {{done}} of {{count}} selected devices.',
                },
                { done: outcome.succeeded.length, count: outcome.total },
              )
            : t(
                'uiLibrary.deviceExport.bulkUnexposed',
                {
                  one: 'Unexposed {{done}} of {{count}} selected device.',
                  other: 'Unexposed {{done}} of {{count}} selected devices.',
                },
                { done: outcome.succeeded.length, count: outcome.total },
              )}
        </span>
        <Button
          size="sm"
          variant="ghost"
          onClick={onDismiss}
          aria-label={t('uiLibrary.deviceExport.dismissAria', 'Dismiss export result')}
        >
          {t('uiLibrary.deviceExport.dismiss', 'Dismiss')}
        </Button>
      </div>
      {outcome.succeeded.length > 0 && (
        <span className="text-foreground-subtle">
          {t('uiLibrary.deviceExport.succeeded', 'Succeeded: {{devices}}', {
            devices: outcome.succeeded.join(', '),
          })}
        </span>
      )}
      {outcome.failed.map((failure) => (
        <span key={failure.label}>
          {t('uiLibrary.deviceExport.failed', 'Failed: {{device}} — {{message}}', {
            device: failure.label,
            message: failure.message,
          })}
        </span>
      ))}
    </div>
  )
}

/**
 * Generic device-export panel. Addon-agnostic — only the `device-export`
 * cap drives it.
 */
export interface DeviceExportInstancePanelProps {
  readonly addonId: string
  readonly instance: ExportInstance
  /** Several instances share the surface: the header names this one. */
  readonly named?: boolean
  /** The host router's navigate: a row click and a plain click on a name go through it (the name is a real link either way). */
  readonly onNavigate?: (path: string) => void
  readonly showSetup?: boolean
}

export function DeviceExportInstancePanel({
  addonId,
  instance,
  named = false,
  onNavigate,
  showSetup = true,
}: DeviceExportInstancePanelProps): ReactElement {
  const instanceId = instance.instanceId
  const t = useUiText()
  const queryClient = useQueryClient()

  const statusQuery = useDeviceExportGetStatus(
    { nodeId: 'hub', addonId, instanceId },
    { refetchInterval: STATUS_POLL_INTERVAL_MS, retry: false },
  )
  const exposedQuery = useDeviceExportListExposedDevices(
    { nodeId: 'hub', addonId, instanceId },
    { refetchInterval: STATUS_POLL_INTERVAL_MS, retry: false },
  )
  const kindsQuery = useDeviceExportListSupportedDeviceKinds(
    { nodeId: 'hub', addonId, instanceId },
    { retry: false },
  )
  // The fleet, SLIM and on the fleet window.
  //
  // This asked for the unprojected fleet every 5 s — the most frequent
  // whole-collection read in either UI tree (2026-08-31 audit, defect #1).
  // The full projection costs twice: every device's `config` blob on the
  // wire, and a SECOND settings-store phase server-side to produce it
  // (`device-queries.ts#readDeviceConfigs`). Measured on the reference hub
  // 2026-08-31: 5.6 s full, 2.9 s slim, `/health` 0.055 s.
  //
  // `{ projection: 'slim' }` is the SAME key Devices, GlobalSearch,
  // ScanNetworkModal, ScopePreview and IntegrationDetail already hold warm,
  // so this is a cache merge and not merely a smaller payload — with any of
  // them mounted inside the window this costs no round trip at all.
  //
  // Slim drops exactly `config`, `metadata` and `sourceInfo`. The row parse
  // below never asked for the first two; `sourceInfo` is gone from it for
  // the reason stated there.
  //
  // The interval matches the fleet's own window (D274) rather than the 10 s
  // status cadence: the FLEET is not what changes when an operator exposes a
  // device — `listExposedDevices` is, and it keeps its own poll.
  const devicesQuery = useDeviceManagerListAll(
    { projection: 'slim' },
    { refetchInterval: FLEET_POLL_INTERVAL_MS },
  )

  // The integrations name the provider filter (never `int_NNNN`, never an
  // addon id). Unanswered stays unknown: the filter then falls back to the
  // addon id, and nothing is hidden.
  const integrationsQuery = useIntegrationsList(undefined)
  const integrations = useMemo(() => {
    const parsed = IntegrationRowsSchema.safeParse(integrationsQuery.data)
    return parsed.success ? parsed.data : null
  }, [integrationsQuery.data])

  // Actions and notification targets (D968). What this exporter can expose
  // beyond devices is ASKED, not assumed: a provider without the method (or an
  // unanswered query) leaves `entityKinds` null, which is "unknown" — devices
  // only, no filter entry — and the two lists below are not requested at all.
  const entityKindsQuery = useDeviceExportListSupportedEntityKinds(
    { nodeId: 'hub', addonId },
    { retry: false },
  )
  const entityKinds = useMemo(
    () => supportedEntityKinds(entityKindsQuery.data),
    [entityKindsQuery.data],
  )
  const exposedEntitiesQuery = useDeviceExportListExposedEntities(
    { nodeId: 'hub', addonId, instanceId },
    {
      refetchInterval: STATUS_POLL_INTERVAL_MS,
      retry: false,
      enabled: entityKinds !== null,
    },
  )
  // Actions and notifiers come from ONE source (planning#1348); a source it could not read is named.
  const askedEntityKinds = useMemo<readonly PickableKind[]>(() => {
    const asked: PickableKind[] = []
    if (entityKinds?.has('action') === true) asked.push('action')
    // A phone's notifier is folded into its device entry: the devices are read for `appTargetId`.
    if (entityKinds?.has('notifier') === true) asked.push('notifier', 'device')
    return asked
  }, [entityKinds])
  const pickableQuery = usePickableEntitiesList(
    { kinds: [...askedEntityKinds] },
    { refetchInterval: FLEET_POLL_INTERVAL_MS, enabled: askedEntityKinds.length > 0 },
  )

  const invalidate = useCallback((): void => {
    queryClient.invalidateQueries({ queryKey: [['deviceExport']] })
  }, [queryClient])

  const exposeMutation = useDeviceExportExposeDevice({ onSuccess: invalidate })
  const unexposeMutation = useDeviceExportUnexposeDevice({
    onSuccess: invalidate,
  })
  const exposeEntityMutation = useDeviceExportExposeEntity({
    onSuccess: invalidate,
  })
  const unexposeEntityMutation = useDeviceExportUnexposeEntity({
    onSuccess: invalidate,
  })

  // `getStatus` / `listExposedDevices` are codegen'd with loose wire
  // output schemas (collection-cap framework methods). Validate against
  // the canonical cap schemas so the panel gets typed values without an
  // `as` cast — a mismatch silently degrades to the empty/loading view.
  const status: DeviceExportStatus | null = useMemo(
    () => parseStatus(statusQuery.data),
    [statusQuery.data],
  )

  const exposed: readonly ExposedDevice[] = useMemo(() => {
    const parsed = ExposedDeviceArraySchema.safeParse(exposedQuery.data)
    return parsed.success ? parsed.data : []
  }, [exposedQuery.data])

  const exposedIds = useMemo(() => new Set(exposed.map((e) => e.deviceId)), [exposed])
  const setupByDevice = useMemo(() => {
    const out = new Map<string, ExportSetup>()
    for (const e of exposed) if (e.setup) out.set(e.deviceId, e.setup)
    return out
  }, [exposed])

  const supportedKinds = useMemo<ReadonlySet<string>>(() => {
    const parsed = SupportedKindsSchema.safeParse(kindsQuery.data)
    return new Set(parsed.success ? parsed.data : [])
  }, [kindsQuery.data])

  // Only the exporter's supported device kinds appear as type-filter
  // chips. Sorted for a stable chip order across renders.
  const supportedKindList = useMemo<readonly string[]>(
    () => [...supportedKinds].toSorted(),
    [supportedKinds],
  )

  // Rows restricted to supported kinds. Each wire row is parsed into the
  // typed `DeviceItemDevice` shape (no `as` cast); rows that fail the
  // parse or fall outside the exporter's supported kinds are dropped.
  const candidateDevices = useMemo<readonly DeviceItemDevice[]>(() => {
    const data = devicesQuery.data
    if (!Array.isArray(data)) return []
    const rows: DeviceItemDevice[] = []
    for (const raw of data) {
      const parsed = DeviceItemRowSchema.safeParse(raw)
      if (parsed.success && supportedKinds.has(parsed.data.type)) {
        rows.push(parsed.data)
      }
    }
    return rows
  }, [devicesQuery.data, supportedKinds])

  const entityRows = useMemo(
    () =>
      buildEntityRows({
        kinds: entityKinds,
        pickable: pickableQuery.data,
        exposed: exposedEntitiesQuery.data,
      }),
    [entityKinds, pickableQuery.data, exposedEntitiesQuery.data],
  )
  const unreadableEntities = useMemo(
    () =>
      unreadableEntityKinds({
        kinds: entityKinds,
        pickable: pickableQuery.data,
        failed: pickableQuery.isError,
      }),
    [entityKinds, pickableQuery.data, pickableQuery.isError],
  )

  // No status (unanswered or malformed) is `unknown`, never `unlinked` (D315).
  const linkState: LinkBadgeState = status?.linkState ?? 'unknown'
  const loading =
    statusQuery.isLoading ||
    exposedQuery.isLoading ||
    kindsQuery.isLoading ||
    devicesQuery.isLoading ||
    entityKindsQuery.isLoading
  const exposedCount = status?.exposedDeviceCount ?? exposedIds.size
  const busy =
    exposeMutation.isPending ||
    unexposeMutation.isPending ||
    exposeEntityMutation.isPending ||
    unexposeEntityMutation.isPending

  // ── Selection + the one runner every export goes through ──────────

  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [outcome, setOutcome] = useState<BulkOutcome | null>(null)
  const [running, setRunning] = useState(false)

  const clearSelection = useCallback((): void => setSelectedIds(new Set()), [])
  const dismissOutcome = useCallback((): void => setOutcome(null), [])

  /** Display label for a device id — its name, or the raw id if it left the fleet. */
  const labelFor = useCallback(
    (deviceId: string): string =>
      candidateDevices.find((d) => String(d.id) === deviceId)?.name ?? `#${deviceId}`,
    [candidateDevices],
  )

  /**
   * The ONE path an expose/unexpose takes — a single row's toggle is a run of
   * one. Every device is dispatched, every result is recorded, and a failure is
   * both logged (with `deviceId`, so it can be asked about per-camera) and
   * named on screen. Nothing here can drop a device quietly: the loop visits
   * the whole input and each visit lands in `succeeded` or in `failed`.
   */
  const runExport = useCallback(
    async (action: ExportAction, deviceIds: readonly string[]): Promise<void> => {
      if (deviceIds.length === 0 || running) return
      setRunning(true)
      setOutcome(null)
      const succeeded: string[] = []
      const failed: BulkFailure[] = []
      const mutation = action === 'expose' ? exposeMutation : unexposeMutation
      // One device at a time. An exporter's expose / unexpose reads its
      // persisted list, awaits, then writes the list back; two in flight read
      // the same list and the last writer drops the others, so a multi export
      // kept a single device. Awaiting each keeps every result.
      for (const deviceId of deviceIds) {
        const label = labelFor(deviceId)
        try {
          await mutation.mutateAsync({
            instanceId,
            deviceId,
            nodeId: 'hub',
            addonId,
          })
          succeeded.push(label)
        } catch (reason: unknown) {
          const message = reason instanceof Error ? reason.message : String(reason)
          console.error(`[device-export] ${action} failed`, {
            tags: { deviceId: Number.parseInt(deviceId, 10) },
            addonId,
            error: message,
          })
          failed.push({ label, message })
        }
      }
      setOutcome({ action, total: deviceIds.length, succeeded, failed })
      setSelectedIds(new Set())
      setRunning(false)
    },
    [addonId, exposeMutation, unexposeMutation, labelFor, running, instanceId],
  )

  /**
   * Expose / unexpose ONE action or notification target. Same contract as the
   * device runner: the result is recorded either way and a refusal is named on
   * screen, with the entity (it has no device id to tag).
   */
  const runEntityExport = useCallback(
    async (action: ExportAction, row: ExportEntityRow): Promise<void> => {
      if (running) return
      setRunning(true)
      setOutcome(null)
      const mutation = action === 'expose' ? exposeEntityMutation : unexposeEntityMutation
      const succeeded: string[] = []
      const failed: BulkFailure[] = []
      try {
        await mutation.mutateAsync({
          instanceId,
          entity: row.ref,
          nodeId: 'hub',
          addonId,
        })
        succeeded.push(row.name)
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err)
        console.error(`[device-export] ${action} ${row.kind} failed`, {
          tags:
            row.ref.kind === 'action'
              ? { actionId: row.ref.actionId }
              : { targetId: row.ref.targetId },
          addonId,
          error: message,
        })
        failed.push({ label: row.name, message })
      }
      setOutcome({ action, total: 1, succeeded, failed })
      setRunning(false)
    },
    [addonId, exposeEntityMutation, unexposeEntityMutation, running, instanceId],
  )

  // The Integration column and facet: the integration that owns each device
  // (`providerFilterId`), named by `providerFilterOptions`.
  const integrationLabels = useMemo(
    () =>
      new Map(providerFilterOptions(candidateDevices, integrations).map((o) => [o.id, o.label])),
    [candidateDevices, integrations],
  )
  const integrationOf = useCallback(
    (device: DeviceItemDevice): DeviceTableIntegration | null => {
      const id = providerFilterId(device, integrations)
      return { id, label: integrationLabels.get(id) ?? device.addonId }
    },
    [integrations, integrationLabels],
  )

  const selectedList = useMemo(() => [...selectedIds], [selectedIds])
  const exposeSelected = useCallback((): void => {
    void runExport('expose', selectedList)
  }, [runExport, selectedList])
  const unexposeSelected = useCallback((): void => {
    void runExport('unexpose', selectedList)
  }, [runExport, selectedList])

  const onRowToggle = useCallback(
    (device: DeviceItemDevice, action: ExportAction): void => {
      void runExport(action, [String(device.id)])
    },
    [runExport],
  )

  // Entities (actions, notifier targets) have no device page, no role and no
  // integration: they list under the devices, with their own toggle.
  const entityColumns = useMemo<readonly DataColumn<ExportEntityRow>[]>(
    () => [
      {
        key: 'type',
        mobile: 'detail',
        header: t('uiLibrary.deviceExport.colType', 'Type'),
        sortValue: (row) => row.kind,
        render: (row) => (
          <span className="text-foreground-muted">
            {row.kind === 'action'
              ? t('uiLibrary.deviceExport.typeAction', 'Action')
              : t('uiLibrary.deviceExport.typeNotifier', 'Notifier')}
          </span>
        ),
      },
      {
        key: 'name',
        mobile: 'primary',
        header: t('uiLibrary.deviceExport.colName', 'Name'),
        sortValue: (row) => row.name.toLowerCase(),
        render: (row) => <span className="font-medium text-foreground">{row.name}</span>,
      },
      {
        key: 'export',
        mobile: 'keep',
        header: t('uiLibrary.deviceExport.colExport', 'Export'),
        align: 'right',
        notSortableReason: t(
          'uiLibrary.deviceExport.exportNotSortable',
          'A toggle is not a value to order by.',
        ),
        render: (row) => (
          <ExposeToggleButton
            addonId={addonId}
            label={row.name}
            exposed={row.exposed}
            busy={busy}
            onToggle={(action) => void runEntityExport(action, row)}
          />
        ),
      },
    ],
    [addonId, busy, runEntityExport, t],
  )

  const deviceColumns = useMemo<readonly DeviceTableColumnSpec<DeviceItemDevice>[]>(
    () => [
      'name',
      'type',
      'role',
      'integration',
      // Only when an exporter pairs devices one by one (a HomeKit camera): the column is absent otherwise.
      ...(setupByDevice.size > 0
        ? [
            {
              key: 'pairing',
              mobile: 'keep' as const,
              header: t('uiLibrary.deviceExport.colPairing', 'Pairing'),
              align: 'right' as const,
              notSortableReason: t(
                'uiLibrary.deviceExport.pairingNotSortable',
                'A QR code is not a value to order by.',
              ),
              render: (device: DeviceItemDevice) => {
                const setup = setupByDevice.get(String(device.id))
                return setup ? <DeviceSetupPopover setup={setup} label={device.name} /> : null
              },
            },
          ]
        : []),
      {
        key: 'export',
        mobile: 'keep',
        header: t('uiLibrary.deviceExport.colExport', 'Export'),
        align: 'right',
        notSortableReason: t(
          'uiLibrary.deviceExport.exportNotSortable',
          'A toggle is not a value to order by.',
        ),
        render: (device) => (
          <ExportRowToggle
            addonId={addonId}
            device={device}
            exposed={exposedIds.has(String(device.id))}
            busy={busy}
            onToggle={onRowToggle}
          />
        ),
      },
    ],
    [addonId, busy, exposedIds, setupByDevice, onRowToggle, t],
  )

  // The bulk bar: what the Expose / Unexpose buttons will act on. Selecting
  // (the row boxes, the header box, "Select all N") lives in the table.
  const hasSelection = selectedIds.size > 0
  const bulkBar = hasSelection ? (
    <div
      role="toolbar"
      aria-label={t('uiLibrary.deviceExport.bulkBar', 'Bulk export')}
      className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1.5"
    >
      <span
        data-testid="export-selection-count"
        className="text-caption font-medium text-foreground"
      >
        {t('uiLibrary.deviceExport.selected', '{{count}} selected', {
          count: selectedIds.size,
        })}
      </span>
      <Button size="sm" variant="ghost" onClick={clearSelection}>
        {t('uiLibrary.deviceExport.clear', 'Clear')}
      </Button>
      <span className="ml-auto inline-flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="primary" disabled={busy} onClick={exposeSelected}>
          {t('uiLibrary.deviceExport.exposeN', 'Expose {{count}}', {
            count: selectedIds.size,
          })}
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={unexposeSelected}>
          {t('uiLibrary.deviceExport.unexposeN', 'Unexpose {{count}}', {
            count: selectedIds.size,
          })}
        </Button>
      </span>
    </div>
  ) : null

  const hasSupportedKinds = supportedKindList.length > 0

  return (
    <div className="rounded-lg border border-border bg-surface overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-2 sm:px-4 py-2.5 border-b border-border bg-surface-hover/20">
        <div className="flex items-center gap-2 min-w-0">
          <Share2 className="h-3.5 w-3.5 text-foreground-subtle shrink-0" />
          <span className="text-caption font-semibold text-foreground-subtle uppercase tracking-wide">
            {t('uiLibrary.deviceExport.title', 'Exported devices')}
          </span>
          {named && (
            <span className="text-xs font-medium text-foreground truncate">{instance.name}</span>
          )}
          <Badge variant={statusVariant(linkState, status?.push)}>
            {capitaliseLinkState(t, linkState, status?.push)}
          </Badge>
          <span className="text-caption text-foreground-subtle">
            {t('uiLibrary.deviceExport.exposedCount', '{{count}} exposed', {
              count: exposedCount,
            })}
          </span>
        </div>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground-subtle" />}
      </div>

      {showSetup && status?.error && (
        <div className="px-2 sm:px-4 py-3 border-b border-border">
          <ErrorBox message={status.error} />
        </div>
      )}

      {showSetup && status?.setup && <SetupSection setup={status.setup} />}

      {outcome !== null && <BulkSummary outcome={outcome} onDismiss={dismissOutcome} />}

      <div className="p-2 sm:p-3">
        {/* An unanswered query is not an empty answer. Until the kinds and
            device reads settle, `hasSupportedKinds` is false and
            `candidateDevices` is empty for the same reason a genuinely empty
            exporter looks that way — so rendering the EmptyState here told the
            operator this addon "reports no exportable device kinds" before it
            had been asked. Same defect as the storage-migration gate
            (2026-08-31): loading and absent are different facts. */}
        {loading && candidateDevices.length === 0 && entityRows.length === 0 ? (
          <div className="flex items-center gap-2 px-1 py-6 text-xs text-foreground-subtle">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {t('uiLibrary.deviceExport.loading', 'Loading exportable devices…')}
          </div>
        ) : (hasSupportedKinds && candidateDevices.length > 0) || entityRows.length > 0 ? (
          <div className="flex flex-col gap-3">
            {bulkBar}
            {candidateDevices.length > 0 && (
              <DeviceTable<DeviceItemDevice>
                rows={candidateDevices}
                columns={deviceColumns}
                {...(onNavigate !== undefined ? { onNavigate } : {})}
                integrationOf={integrationOf}
                extraSearchText={(device) => [device.stableId]}
                selection={{ selected: selectedIds, onChange: setSelectedIds }}
                pageSizeSelector={DEVICE_EXPORT_PAGE_SIZE}
                searchLabel={t('uiLibrary.deviceExport.search', 'Search by name or stableId')}
                emptyMessage={t('uiLibrary.deviceExport.noMatch', 'No device matches this search.')}
                testId="export-devices-table"
              />
            )}
            {unreadableEntities.size > 0 && (
              <ErrorBox
                message={t(
                  'uiLibrary.deviceExport.entitiesUnreadable',
                  'Some actions or notifiers could not be read right now, so the list below may be incomplete.',
                )}
              />
            )}
            {entityRows.length > 0 && (
              <DataTable<ExportEntityRow>
                columns={entityColumns}
                rows={entityRows}
                rowKey={(row) => row.key}
              />
            )}
          </div>
        ) : (
          <EmptyState
            icon={Share2}
            title={t('uiLibrary.deviceExport.emptyTitle', 'No exportable devices')}
            description={
              hasSupportedKinds
                ? t(
                    'uiLibrary.deviceExport.emptyKinds',
                    'No devices of the supported kinds ({{kinds}}) are available to expose to "{{addon}}".',
                    { kinds: supportedKindList.join(', '), addon: addonId },
                  )
                : t(
                    'uiLibrary.deviceExport.emptyNoKinds',
                    '"{{addon}}" reports no exportable device kinds yet.',
                    { addon: addonId },
                  )
            }
          />
        )}
      </div>
    </div>
  )
}

/** A switched-off instance: named, marked disabled, and asked nothing. */
function DisabledInstanceCard({ instance }: { readonly instance: ExportInstance }): ReactElement {
  const t = useUiText()
  return (
    <div className="rounded-lg border border-border bg-surface overflow-hidden">
      <div className="flex items-center gap-2 px-2 sm:px-4 py-2.5 bg-surface-hover/20">
        <Share2 className="h-3.5 w-3.5 text-foreground-subtle shrink-0" />
        <span className="text-xs font-medium text-foreground truncate">{instance.name}</span>
        <Badge variant="neutral">{t('uiLibrary.deviceExport.instanceDisabled', 'Disabled')}</Badge>
      </div>
      <p className="px-2 sm:px-4 py-3 text-xs text-foreground-subtle border-t border-border">
        {t(
          'uiLibrary.deviceExport.instanceDisabledHint',
          'This instance is switched off. Enable it to expose devices through it.',
        )}
      </p>
    </div>
  )
}

/**
 * The export surface of one exporter addon, per export INSTANCE. The instances
 * are asked of the provider (`listInstances`), never assumed: one instance
 * renders the table alone, several render one named section each (one per
 * Home Assistant broker), and every read and write names the instance it acts
 * on. A disabled instance reads as disabled; an unanswered list reads as
 * loading or unknown, never as "nothing exposed".
 */
export function DeviceExportPanel({
  addonId,
  onNavigate,
  showSetup = true,
}: DeviceExportPanelProps): ReactElement {
  const t = useUiText()
  const state = useExportInstances(addonId)

  if (state.kind === 'pending') {
    return (
      <div className="flex items-center gap-2 px-1 py-6 text-xs text-foreground-subtle">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {t('uiLibrary.deviceExport.instancesLoading', 'Loading export instances…')}
      </div>
    )
  }
  if (state.kind === 'unknown') {
    return (
      <ErrorBox
        message={t(
          'uiLibrary.deviceExport.instancesUnknown',
          'The export instances could not be read. Try again in a moment.',
        )}
      />
    )
  }
  if (state.instances.length === 0) {
    return (
      <EmptyState
        icon={Share2}
        title={t('uiLibrary.deviceExport.emptyTitle', 'No exportable devices')}
        description={t(
          'uiLibrary.deviceExport.instancesNone',
          '"{{addon}}" has no export instance.',
          {
            addon: addonId,
          },
        )}
      />
    )
  }
  const named = state.instances.length > 1
  return (
    <div className="flex flex-col gap-3">
      {state.instances.map((instance) =>
        instance.enabled ? (
          <DeviceExportInstancePanel
            key={instance.instanceId}
            addonId={addonId}
            instance={instance}
            named={named}
            onNavigate={onNavigate}
            showSetup={showSetup}
          />
        ) : (
          <DisabledInstanceCard key={instance.instanceId} instance={instance} />
        ),
      )}
    </div>
  )
}
