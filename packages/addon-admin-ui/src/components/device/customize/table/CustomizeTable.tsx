/**
 * The Customize tab's ONE table: every parameter the catalog offers for this
 * device, grouped by section. A row is listed when something is linked or
 * served for it (value + source); the rest are attached from the "+ Add
 * customization" picker. Editing a scalar link opens the existing
 * ScalarOverrideDialog; an event, a list or an extension opens its own editor
 * (D315: unread applicability is said, never read as "nothing to add").
 */
import { CAP_CUSTOMIZE_CATALOG, type CustomizeCatalog, type DeviceInfo } from '@dominevo/types'
import {
  Button,
  type DataColumn,
  DataTable,
  DataTableFilterBar,
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  ErrorBox,
  IconButton,
  InfoHint,
  SectionCard,
  deviceTypeMetaOf,
  useDataTableFilter,
  useUiText,
  useModalUrlFlag,
} from '@dominevo/ui-library'
import { Pencil, SlidersHorizontal } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AssignmentFacts } from '../assignment-availability'
import { currentComposition } from '../customization-read'
import { featureOf } from '../customization-save'
import type { DefaultConsumable } from '../default-consumables'
import {
  isLinkedActionLine,
  LinkedActionButtons,
  LinkedActionItem,
  LinkedActionSource,
  type LinkedActionsState,
  type LinkedActionTableLine,
  LinkedActionValue,
  linkedActionTableLines,
  useLinkedActions,
} from '../kinds/LinkedActionsCard'
import {
  isUsedByLine,
  UsedByButtons,
  UsedByItem,
  type UsedByTableLine,
  UsedByValue,
  useUsedBy,
} from '../kinds/UsedByRows'
import {
  hasLinkedCameras,
  isLinkedCameraLine,
  LinkedCameraButtons,
  LinkedCameraItem,
  type LinkedCamerasState,
  LinkedCameraValue,
  type LinkedCameraTableLine,
  useLinkedCameras,
} from '../kinds/LinkedCamerasRows'
import {
  isProviderLine,
  ProviderItem,
  type ProviderTableLine,
  type ProviderToggleLine,
  ProviderSource,
  type ProvidersState,
  ProviderValue,
  foldProviderLines,
  PROVIDERS_ADVANCED,
  providerTableLines,
  useProviders,
} from '../kinds/ProviderRows'
import {
  isLinkedDeviceLine,
  LinkedDeviceButtons,
  LinkedDeviceSuggestion,
  LinkedDeviceItem,
  LinkedDeviceSource,
  type LinkedDevicesState,
  type LinkedDeviceTableLine,
  LinkedDeviceValue,
} from '../kinds/LinkedDevicesRows'
import type { Known } from '../known'
import {
  TriggerButtons,
  TriggerItem,
  TriggerSource,
  TriggerValue,
} from '../triggers/TriggerRowCells'
import {
  isTriggerLine,
  type LinkSideState,
  SIDE_LINES,
  type TriggerTableLine,
} from '../triggers/link-lines'
import type { LinkSide } from '../triggers/link-sides'
import { followSwitchRowListed } from '../scalar/follow-switch'
import { scalarRowTitle, storedScalarFeature } from '../scalar/use-scalar-row'
import type { CameraSensorsRead } from '../use-camera-sensors-presence'
import type { CustomizationHandle } from '../use-customization'
import {
  CapLinkActionsCell,
  CapLinkDialog,
  CapLinkSourceCell,
  CapLinkHint,
  CapLinkValueCell,
} from './CapLinkRow'
import { entryFilterConfig, entryRowsOf, withoutFilteredEntries } from './entry-filter'
import { SectionHeaderActions } from './SectionHeaderActions'
import {
  type CollectionId,
  collectionOf,
  collectionOfHeader,
  shownLines,
} from './collection-sections'
import {
  type CollectionStates,
  type SectionAdd,
  sectionAddOf,
  useCollections,
} from './use-collections'
import { ConfigSourceCell, ConfigValueCell } from './ConfigRowCells'
import { capLinkOfferedOn, type OfferedCapLink, storedCapLink } from './cap-link-edit'
import {
  CUSTOMIZE_SECTIONS,
  type CustomizeRowPlan,
  type CustomizeRowSpec,
  type CustomizeSection,
  offeredRows,
  planRows,
  splitRows,
} from './customize-rows'
import { EventActionsCell, EventSourceCell, EventValueCell } from './EventRowCells'
import {
  CapActionsCell,
  capGroupTitle,
  FieldActionsCell,
  FieldRowDialog,
  FieldSourceCell,
  FieldValueCell,
  fieldRowTitle,
} from './ExtraRowCells'
import { catalogCoveredCaps, offCatalogCards } from './extra-rows'
import { FillFromDeviceDialog } from './FillFromDeviceDialog'
import {
  type FieldGroup,
  type FieldRow,
  fieldGroups,
  fieldRowState,
  itemFieldRows,
} from './field-rows'
import { KeyedActionsCell } from './KeyedActionsCell'
import { KeyedValueCell } from './KeyedValueCell'
import { ManagedRowDialog } from './ManagedRowDialog'
import {
  ScalarActionsCell,
  ScalarDialogHost,
  ScalarSourceCell,
  ScalarValueCell,
} from './ScalarRowParts'
import { useFieldSources } from './use-field-sources'

export interface CustomizeTableProps {
  readonly device: DeviceInfo
  readonly handle: CustomizationHandle
  readonly facts: AssignmentFacts
  readonly sensors: CameraSensorsRead
  readonly defaults: Known<readonly DefaultConsumable[]>
}

/** One line of the table: a catalog section, a catalog row, or the per-field rows of a cap. */
type TableLine =
  | { readonly kind: 'section'; readonly section: CustomizeSection }
  | { readonly kind: 'row'; readonly plan: CustomizeRowPlan }
  | { readonly kind: 'capSection'; readonly cap: string }
  | { readonly kind: 'capLink'; readonly offered: OfferedCapLink }
  | { readonly kind: 'field'; readonly row: FieldRow }
  | {
      readonly kind: 'advanced'
      /** A cap name, or `PROVIDERS_ADVANCED` for the folded provider section. */
      readonly cap: string
      /** How many rows the toggle reveals. */
      readonly count: number
    }
  | LinkedActionTableLine
  | LinkedCameraTableLine
  | UsedByTableLine
  | LinkedDeviceTableLine
  | TriggerTableLine
  | ProviderTableLine

/** A device can be at both ends of links: the two sections' lines never share a key. */
const LINK_KEY_PREFIX: Readonly<Record<LinkSide, string>> = {
  target: 'trigger',
  source: 'control',
}

function lineKey(line: TableLine): string {
  switch (line.kind) {
    case 'section':
      return `section:${line.section}`
    case 'row':
      return line.plan.spec.key
    case 'capSection':
      return `capSection:${line.cap}`
    case 'capLink':
      return `capLink:${line.offered.cap}:${line.offered.link.id}`
    case 'field':
      return `field:${line.row.key}`
    case 'advanced':
      return `advanced:${line.cap}`
    case 'actionSection':
      return 'action-section'
    case 'actionPending':
      return 'action-pending'
    case 'actionEmpty':
      return 'action-empty'
    case 'actionUnreadable':
      return 'action-unreadable'
    case 'actionError':
      return 'action-error'
    case 'actionEntry':
      return `action:${line.entry.actionId}`
    case 'cameraSection':
      return 'camera-section'
    case 'cameraPending':
      return 'camera-pending'
    case 'cameraEmpty':
      return 'camera-empty'
    case 'cameraError':
      return 'camera-error'
    case 'cameraEntry':
      return `camera:${line.camera.id}`
    case 'usedBySection':
      return 'used-by-section'
    case 'usedByPending':
      return 'used-by-pending'
    case 'usedByError':
      return 'used-by-error'
    case 'usedByEntry':
      return `used-by:${line.entry.key}`
    case 'deviceSection':
      return 'device-section'
    case 'devicePending':
      return 'device-pending'
    case 'deviceEmpty':
      return 'device-empty'
    case 'deviceNotice':
      return `device-notice:${line.message}`
    case 'deviceEntry':
      return `device:${line.row.deviceId}:${line.row.orphan ? 'orphan' : 'linked'}`
    case 'triggerSection':
      return 'trigger-section'
    case 'triggerEmpty':
      return 'trigger-empty'
    case 'controlSection':
      return 'control-section'
    case 'controlEmpty':
      return 'control-empty'
    case 'triggerPending':
      return `${LINK_KEY_PREFIX[line.side]}-pending`
    case 'triggerNotice':
      return `${LINK_KEY_PREFIX[line.side]}-notice:${line.message}`
    case 'triggerEntry':
      return `${LINK_KEY_PREFIX[line.side]}:${line.row.key}`
    case 'providerSection':
      return 'provider-section'
    case 'providerPending':
      return 'provider-pending'
    case 'providerError':
      return 'provider-error'
    case 'providerEntry':
      return `provider:${line.row.capName}`
  }
}

const catalog: CustomizeCatalog = CAP_CUSTOMIZE_CATALOG

/** A whole-capability link the table offers (D1076), and the section it sits in. */
interface OfferedLine {
  readonly offered: OfferedCapLink
  readonly section: CustomizeSection
}

/**
 * The links the catalog declares for the caps this device is offered, once each.
 * A `project` link sits with the scalar rows of its cap (offered where one of
 * them is); a `reference` link has no rows and is offered by the device types
 * it names, in "extensions".
 */
function offeredLinks(
  plans: readonly CustomizeRowPlan[],
  deviceType: string,
): readonly OfferedLine[] {
  const found = new Map<string, OfferedLine>()
  for (const [cap, entry] of Object.entries(catalog)) {
    for (const link of entry.links ?? []) {
      if (!capLinkOfferedOn(link, deviceType)) continue
      const row = plans.find((plan) => plan.spec.kind === 'scalar' && plan.spec.cap === cap)
      if (link.mode === 'project' && row === undefined) continue
      found.set(`${cap}:${link.id}`, {
        offered: { cap, link },
        section: row === undefined ? 'extensions' : row.spec.section,
      })
    }
  }
  return [...found.values()]
}

function linkLine(line: OfferedLine): TableLine {
  return { kind: 'capLink', offered: line.offered }
}

function buildLines(
  active: readonly CustomizeRowPlan[],
  offered: readonly OfferedLine[],
  groups: readonly FieldGroup[],
  advancedOpen: ReadonlySet<string>,
  itemLines: (cap: string) => readonly TableLine[],
  actions: readonly LinkedActionTableLine[],
  devices: readonly LinkedDeviceTableLine[],
  cameras: readonly LinkedCameraTableLine[],
  triggers: readonly TriggerTableLine[],
  controls: readonly TriggerTableLine[],
  usedBy: readonly UsedByTableLine[],
  providers: readonly (ProviderTableLine | ProviderToggleLine)[],
): readonly TableLine[] {
  // A link sits right above the first listed row of its cap; a cap with nothing listed yet
  // (every reading still in "+ Add") gets it at the end of its section.
  const catalog = CUSTOMIZE_SECTIONS.filter(
    (section) =>
      active.some((plan) => plan.spec.section === section) ||
      offered.some((row) => row.section === section),
  ).flatMap((section): TableLine[] => {
    const inSection = active.filter((plan) => plan.spec.section === section)
    const placed = new Set<string>()
    const lines = inSection.flatMap((plan): TableLine[] => {
      const heads = offered
        .filter(
          (row) =>
            row.offered.cap === plan.spec.cap &&
            !placed.has(`${row.offered.cap}:${row.offered.link.id}`),
        )
        .map((row): TableLine => {
          placed.add(`${row.offered.cap}:${row.offered.link.id}`)
          return linkLine(row)
        })
      return [
        ...heads,
        { kind: 'row' as const, plan },
        ...(plan.spec.kind === 'keyed' ? itemLines(plan.spec.cap) : []),
      ]
    })
    const rest = offered
      .filter(
        (row) =>
          row.section === section && !placed.has(`${row.offered.cap}:${row.offered.link.id}`),
      )
      .map(linkLine)
    return [{ kind: 'section' as const, section }, ...lines, ...rest]
  })
  const rest: TableLine[] = groups.flatMap((group): TableLine[] => [
    { kind: 'capSection', cap: group.cap },
    ...group.rows.map((row): TableLine => ({ kind: 'field', row })),
    ...(group.advanced.length === 0
      ? []
      : [
          {
            kind: 'advanced',
            cap: group.cap,
            count: group.advanced.length,
          } satisfies TableLine,
        ]),
    ...(advancedOpen.has(group.cap)
      ? group.advanced.map((row): TableLine => ({ kind: 'field', row }))
      : []),
  ])
  return [
    ...catalog,
    ...rest,
    ...actions,
    ...devices,
    ...cameras,
    ...triggers,
    ...controls,
    ...providers,
    ...usedBy,
  ]
}

export function CustomizeTable(props: CustomizeTableProps): ReactNode {
  // Which sections a device gets is the registry's (`collection-sections.ts`), not a variant here.
  const collections = useCollections(props.device)
  return <CustomizeTableBody {...props} collections={collections} />
}

interface CustomizeTableBodyProps extends CustomizeTableProps {
  readonly collections: CollectionStates
}

function CustomizeTableBody(props: CustomizeTableBodyProps): ReactNode {
  const { device, handle, facts } = props
  const { actions, devices, cameras, triggers, controls, providers, usedBy } = props.collections
  const linkStates: Readonly<Record<LinkSide, LinkSideState>> = {
    target: triggers,
    source: controls,
  }
  const { t, i18n } = useTranslation()
  // One open dialog of the table, URL-owned (`?dlg=<key>`): Back closes it.
  const dialogModal = useModalUrlFlag('dlg')
  const open = dialogModal.value
  const setOpen = (next: string | null): void => {
    if (next === null) dialogModal.close()
    else dialogModal.openModal(next)
  }
  const [error, setError] = useState<string | null>(null)
  const answered = handle.state.kind === 'none' || handle.state.kind === 'present'
  const current = currentComposition(handle.state)
  // Native consumables are listed once read; an unread list claims neither way (D315).
  const defaultsListed = props.defaults.kind === 'known' && props.defaults.value.length > 0
  const specs = useMemo(() => offeredRows(device.type), [device.type])
  const isLinked = (spec: CustomizeRowSpec): boolean => {
    switch (spec.kind) {
      case 'scalar':
        // A running row that follows the device's switch is listed with nothing stored: it is the default.
        return (
          storedScalarFeature(handle, spec.cap, spec.target.id) !== null ||
          followSwitchRowListed(spec.cap, spec.target.id, current)
        )
      case 'keyed':
        return featureOf(current, spec.cap) !== null || defaultsListed
      case 'event':
        // A camera-sensors event has no stored feature: it is listed when the sensors answer.
        return spec.target.applyAuthority?.kind === 'camera-sensors'
          ? true
          : featureOf(current, spec.cap) !== null
      case 'config':
        return true
      case 'link':
        return false
    }
  }
  const offCatalog = useMemo(
    () => offCatalogCards(current, catalogCoveredCaps(device.type)),
    [current, device.type],
  )
  const groups = useMemo(() => fieldGroups(offCatalog), [offCatalog])
  const sources = useFieldSources(groups.length > 0)
  const [advancedOpen, setAdvancedOpen] = useState<ReadonlySet<string>>(new Set())
  const toggleAdvanced = (cap: string): void =>
    setAdvancedOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(cap)) next.add(cap)
      return next
    })
  const split = splitRows(planRows(specs, facts, isLinked))
  const linkLines = offeredLinks([...split.active, ...split.addable], device.type)
  // ONE show rule for every collection section (`collection-sections.ts`).
  const addOf = (id: CollectionId): SectionAdd | null => sectionAddOf(id, props.collections)
  const actionLines =
    actions === null
      ? []
      : shownLines<LinkedActionTableLine>(
          collectionOf('actions'),
          linkedActionTableLines(actions),
          addOf('actions') !== null,
          { header: { kind: 'actionSection' }, empty: { kind: 'actionEmpty' } },
        )
  const allCameraLines =
    cameras === null
      ? []
      : shownLines<LinkedCameraTableLine>(
          collectionOf('cameras'),
          cameras.lines,
          addOf('cameras') !== null,
          { header: { kind: 'cameraSection' }, empty: { kind: 'cameraEmpty' } },
        )
  const allDeviceLines =
    devices === null
      ? []
      : shownLines<LinkedDeviceTableLine>(
          collectionOf('devices'),
          devices.lines,
          addOf('devices') !== null,
          { header: { kind: 'deviceSection', hints: [] }, empty: { kind: 'deviceEmpty' } },
        )
  const allTriggerLines = shownLines<TriggerTableLine>(
    collectionOf('triggers'),
    triggers.lines,
    addOf('triggers') !== null,
    SIDE_LINES.target,
  )
  const allControlLines = shownLines<TriggerTableLine>(
    collectionOf('controls'),
    controls.lines,
    addOf('controls') !== null,
    SIDE_LINES.source,
  )
  const shownProviders = shownLines<ProviderTableLine>(
    collectionOf('providers'),
    providerTableLines(providers),
    false,
    { header: { kind: 'providerSection' }, empty: null },
  )
  const providerLines = collectionOf('providers').advanced
    ? foldProviderLines(shownProviders, advancedOpen.has(PROVIDERS_ADVANCED))
    : shownProviders
  const usedByLines = shownLines<UsedByTableLine>(collectionOf('usedBy'), usedBy.lines, false, {
    header: { kind: 'usedBySection' },
    empty: null,
  })
  const uiText = useUiText()
  const allEntries = entryRowsOf<TableLine>([
    ...allDeviceLines,
    ...allCameraLines,
    ...allTriggerLines,
    ...allControlLines,
  ])
  const entryFilter = useDataTableFilter(
    allEntries,
    entryFilterConfig<TableLine>((type) => deviceTypeMetaOf(type, uiText).label),
  )
  const cameraLines = withoutFilteredEntries(allCameraLines, entryFilter.rows)
  const deviceLines = withoutFilteredEntries(allDeviceLines, entryFilter.rows)
  const triggerLines = withoutFilteredEntries(allTriggerLines, entryFilter.rows)
  const controlLines = withoutFilteredEntries(allControlLines, entryFilter.rows)
  if (
    specs.length === 0 &&
    groups.length === 0 &&
    actionLines.length === 0 &&
    cameraLines.length === 0 &&
    deviceLines.length === 0 &&
    allTriggerLines.length === 0 &&
    allControlLines.length === 0 &&
    usedByLines.length === 0 &&
    providerLines.length === 0 &&
    linkLines.length === 0
  )
    return null
  const titleOf = (spec: CustomizeRowSpec): string =>
    spec.kind === 'scalar'
      ? scalarRowTitle(t, i18n.language, spec.cap, spec.target)
      : t(`customize.table.caps.${spec.cap}`)
  const openPlan = [...split.active, ...split.addable].find((plan) => plan.spec.key === open)
  const lines = buildLines(
    split.active,
    linkLines,
    groups,
    advancedOpen,
    (cap) =>
      itemFieldRows(featureOf(current, cap)).map(
        (row): TableLine => ({
          kind: 'field',
          row,
        }),
      ),
    actionLines,
    deviceLines,
    cameraLines,
    triggerLines,
    controlLines,
    usedByLines,
    providerLines,
  )
  const openField = groups
    .flatMap((group) => [...group.rows, ...group.advanced])
    .find((row) => row.key === open)
  const fillRows = (cap: string): readonly FieldRow[] =>
    (groups.find((group) => group.cap === cap)?.rows ?? []).filter((row) => row.entry === null)
  const fillGroup = groups.find((group) => `fill:${group.cap}` === open)
  const scalarProps = (
    spec: CustomizeRowSpec,
  ): { cap: string; target: CustomizeRowSpec['target'] } => ({
    cap: spec.cap,
    target: spec.target,
  })

  const columns: readonly DataColumn<TableLine>[] = [
    {
      mobile: 'primary',
      key: 'item',
      header: t('customize.table.col.item'),
      notSortableReason: t('customize.table.col.item'),
      nowrap: false,
      render: (line) => {
        if (isLinkedActionLine(line)) {
          return <LinkedActionItem line={line} reorder={actions?.reorder ?? null} />
        }
        if (isLinkedCameraLine(line)) return <LinkedCameraItem line={line} />
        if (isLinkedDeviceLine(line)) {
          // A filtered list hides rows a step would silently pass over: no handle until the filter is cleared.
          return (
            <LinkedDeviceItem
              line={line}
              reorder={
                deviceLines.length === allDeviceLines.length ? (devices?.reorder ?? null) : null
              }
            />
          )
        }
        if (isTriggerLine(line)) return <TriggerItem line={line} />
        if (isUsedByLine(line)) return <UsedByItem line={line} />
        if (isProviderLine(line)) return <ProviderItem line={line} />
        if (line.kind === 'section' || line.kind === 'capSection') {
          return (
            <span className="text-caption font-medium uppercase tracking-wide text-foreground-muted">
              {line.kind === 'section'
                ? t(`customize.table.section.${line.section}`)
                : capGroupTitle(i18n.language, line.cap)}
            </span>
          )
        }
        if (line.kind === 'capLink') {
          return (
            <span className="flex items-center gap-1">
              <span className="text-xs font-medium text-foreground">
                {t('customize.table.capLink.sourceDevice')}
              </span>
              <CapLinkHint offered={line.offered} />
            </span>
          )
        }
        if (line.kind === 'advanced') {
          return (
            <Button
              variant="ghost"
              size="sm"
              className="whitespace-nowrap"
              data-testid={`customize-advanced-${line.cap}`}
              aria-expanded={advancedOpen.has(line.cap)}
              onClick={() => toggleAdvanced(line.cap)}
            >
              {t('customize.table.advanced', { count: line.count })}
            </Button>
          )
        }
        const hintKey = line.kind === 'row' ? `customize.scalar.hints.${line.plan.spec.cap}` : ''
        const hint = line.kind === 'row' && i18n.exists(hintKey) ? t(hintKey) : null
        return (
          <span className="flex items-center gap-1">
            <span className="text-xs text-foreground">
              {line.kind === 'row'
                ? titleOf(line.plan.spec)
                : fieldRowTitle(i18n.language, line.row)}
            </span>
            {hint !== null && <InfoHint side="top">{hint}</InfoHint>}
          </span>
        )
      },
    },
    {
      // On a phone the value reads under the title (wrapping there) instead of taking a
      // no-wrap column of its own: a long value would push the actions past the edge.
      mobile: 'detail',
      key: 'value',
      header: t('customize.table.col.value'),
      notSortableReason: t('customize.table.col.value'),
      // A long value (a note, a list of sources) wraps inside its column; the actions column stays in view.
      nowrap: false,
      render: (line) => {
        if (isLinkedActionLine(line)) return <LinkedActionValue line={line} />
        if (isLinkedCameraLine(line)) return <LinkedCameraValue line={line} />
        if (isLinkedDeviceLine(line)) return <LinkedDeviceValue line={line} />
        if (isTriggerLine(line)) return <TriggerValue line={line} />
        if (isUsedByLine(line)) return <UsedByValue line={line} />
        if (isProviderLine(line)) return <ProviderValue line={line} />
        if (line.kind === 'capLink') {
          return <CapLinkValueCell device={device} handle={handle} offered={line.offered} />
        }
        if (line.kind === 'section' || line.kind === 'capSection' || line.kind === 'advanced')
          return null
        if (line.kind === 'field') {
          return (
            <FieldValueCell
              device={device}
              row={line.row}
              state={fieldRowState(line.row, sources.presence)}
            />
          )
        }
        const { spec } = line.plan
        if (spec.kind === 'scalar') {
          return <ScalarValueCell device={device} handle={handle} {...scalarProps(spec)} />
        }
        if (spec.kind === 'keyed') {
          return (
            <KeyedValueCell device={device} handle={handle} spec={spec} defaults={props.defaults} />
          )
        }
        if (spec.kind === 'event') {
          return (
            <EventValueCell spec={spec} device={device} handle={handle} sensors={props.sensors} />
          )
        }
        return <ConfigValueCell spec={spec} device={device} />
      },
    },
    {
      mobile: 'detail',
      key: 'source',
      header: t('customize.table.col.source'),
      notSortableReason: t('customize.table.col.source'),
      nowrap: false,
      render: (line) => {
        if (isLinkedActionLine(line)) return <LinkedActionSource line={line} />
        if (isLinkedCameraLine(line)) return null
        if (isLinkedDeviceLine(line)) {
          return devices === null ? null : <LinkedDeviceSource line={line} state={devices} />
        }
        if (isTriggerLine(line)) return <TriggerSource line={line} states={linkStates} />
        if (isUsedByLine(line)) return null
        if (isProviderLine(line)) return <ProviderSource line={line} state={providers} />
        if (line.kind === 'capLink') {
          return <CapLinkSourceCell device={device} handle={handle} offered={line.offered} />
        }
        if (line.kind === 'section' || line.kind === 'capSection' || line.kind === 'advanced')
          return null
        if (line.kind === 'field') {
          return (
            <FieldSourceCell
              row={line.row}
              state={fieldRowState(line.row, sources.presence)}
              names={sources.names}
              ids={sources.ids}
            />
          )
        }
        const { spec } = line.plan
        if (spec.kind === 'event') {
          return (
            <EventSourceCell spec={spec} device={device} handle={handle} sensors={props.sensors} />
          )
        }
        if (spec.kind === 'config') return <ConfigSourceCell spec={spec} device={device} />
        if (spec.kind !== 'scalar') return <span className="text-xs text-foreground-subtle">—</span>
        return <ScalarSourceCell device={device} handle={handle} {...scalarProps(spec)} />
      },
    },
    {
      mobile: 'keep',
      key: 'actions',
      // The pencil and the bin need no caption on a phone: the header would only push the
      // table past the viewport (D43 — the concession names its breakpoint).
      headerRender: () => (
        <span className="sr-only sm:not-sr-only">{t('customize.table.col.actions')}</span>
      ),
      notSortableReason: t('customize.table.col.actions'),
      align: 'right',
      width: 'w-px',
      render: (line) => {
        const collection = collectionOfHeader(line.kind)
        if (collection !== null) {
          return (
            <SectionHeaderActions
              collection={collection}
              add={addOf(collection.id)}
              extra={
                collection.id === 'devices' && devices !== null ? (
                  <LinkedDeviceSuggestion state={devices} />
                ) : undefined
              }
            />
          )
        }
        if (isLinkedActionLine(line)) {
          return actions === null ? null : <LinkedActionButtons line={line} state={actions} />
        }
        if (isLinkedCameraLine(line)) {
          return cameras === null ? null : <LinkedCameraButtons line={line} state={cameras} />
        }
        if (isLinkedDeviceLine(line)) {
          return devices === null ? null : <LinkedDeviceButtons line={line} state={devices} />
        }
        if (isTriggerLine(line)) return <TriggerButtons line={line} states={linkStates} />
        if (isUsedByLine(line)) return <UsedByButtons line={line} state={usedBy} />
        // A provider row has no button: the pick in its Source cell is the whole edit.
        if (isProviderLine(line)) return null
        if (line.kind === 'capLink') {
          return (
            <CapLinkActionsCell
              device={device}
              handle={handle}
              offered={line.offered}
              title={t('customize.table.capLink.sourceDevice')}
              onEdit={() => setOpen(lineKey(line))}
              onError={setError}
            />
          )
        }
        if (line.kind === 'section' || line.kind === 'advanced') {
          return null
        }
        if (line.kind === 'capSection') {
          return (
            <CapActionsCell
              cap={line.cap}
              title={capGroupTitle(i18n.language, line.cap)}
              handle={handle}
              onFill={
                fillRows(line.cap).length === 0 ? undefined : () => setOpen(`fill:${line.cap}`)
              }
            />
          )
        }
        if (line.kind === 'field') {
          return (
            <FieldActionsCell
              row={line.row}
              title={fieldRowTitle(i18n.language, line.row)}
              onEdit={() =>
                setOpen(line.row.item === null ? line.row.key : `${line.row.cap}.items`)
              }
            />
          )
        }
        const { spec } = line.plan
        if (spec.kind === 'scalar') {
          return (
            <ScalarActionsCell
              device={device}
              handle={handle}
              {...scalarProps(spec)}
              onEdit={() => setOpen(spec.key)}
              onError={setError}
            />
          )
        }
        if (spec.kind === 'event') {
          return (
            <EventActionsCell
              spec={spec}
              title={titleOf(spec)}
              device={device}
              handle={handle}
              sensors={props.sensors}
              onEdit={() => setOpen(spec.key)}
              onError={setError}
            />
          )
        }
        if (spec.kind === 'keyed') {
          return (
            <KeyedActionsCell
              spec={spec}
              title={titleOf(spec)}
              handle={handle}
              onEdit={() => setOpen(spec.key)}
              onError={setError}
            />
          )
        }
        return (
          <IconButton
            variant="ghost"
            size="sm"
            icon={Pencil}
            aria-label={t('customize.table.editWhat', { title: titleOf(spec) })}
            data-testid={`customize-manage-${spec.key}`}
            onClick={() => setOpen(spec.key)}
          />
        )
      },
    },
  ]

  return (
    <SectionCard
      headingId="customize-table"
      icon={SlidersHorizontal}
      title={t('customize.table.title')}
      testId="customize-table"
      actions={
        <AddPicker
          rows={split.addable}
          titleOf={titleOf}
          disabled={!answered || handle.saving}
          onPick={(key) => setOpen(key)}
          extras={[
            // The whole capability from ONE source device: the same stored link the row's
            // pencil sets (D1076), offered here until a source is stored.
            ...linkLines
              .filter(
                (line) =>
                  line.offered.link.mode === 'project' &&
                  storedCapLink(
                    currentComposition(handle.state),
                    line.offered.cap,
                    line.offered.link.id,
                  ) === null,
              )
              .map((line) => ({
                key: `cap-link-${line.offered.cap}-${line.offered.link.id}`,
                label: t('customize.table.capLink.addOption', {
                  title: t(`customize.scalar.caps.${line.offered.cap}`),
                }),
                onPick: () => setOpen(`capLink:${line.offered.cap}:${line.offered.link.id}`),
              })),
            ...(devices !== null && devices.canAdd
              ? [
                  {
                    key: 'linked-device',
                    label: t('customize.linked.deviceOption'),
                    onPick: devices.openPicker,
                  },
                ]
              : []),
            ...(cameras !== null && cameras.canAdd
              ? [
                  {
                    key: 'linked-camera',
                    label: t('customize.linked.cameraOption'),
                    onPick: cameras.openPicker,
                  },
                ]
              : []),
            ...(triggers.canAdd
              ? [
                  {
                    key: 'trigger',
                    label: t('customize.triggers.add'),
                    onPick: triggers.openAdd,
                  },
                ]
              : []),
            ...(controls.canAdd
              ? [
                  {
                    key: 'control',
                    label: t('customize.controls.add'),
                    onPick: controls.openAdd,
                  },
                ]
              : []),
          ]}
        />
      }
    >
      <div className="flex flex-col gap-2 p-2 sm:p-3">
        {!answered || split.pending ? (
          <p role="status" className="text-xs text-foreground-subtle">
            {t('customize.scalar.checking')}
          </p>
        ) : null}
        {split.unknownReason !== null && (
          <ErrorBox title={t('customize.scalar.unreadable')} message={split.unknownReason} />
        )}
        {error !== null && (
          <p role="alert" className="text-xs text-danger break-words">
            {error}
          </p>
        )}
        {answered && allEntries.length >= 2 && (
          <DataTableFilterBar
            state={entryFilter.state}
            facets={entryFilter.facets}
            labels={{
              searchPlaceholder: t('customize.assign.search'),
              searchLabel: t('customize.table.entrySearchLabel'),
              facetsLabel: t('customize.table.entryTypeLabel'),
              clearLabel: t('customize.table.entryClearFilters'),
            }}
            onSearch={entryFilter.setSearch}
            onToggleFacet={entryFilter.toggleFacet}
            onClear={entryFilter.clear}
          />
        )}
        {answered && lines.length > 0 && (
          <DataTable
            columns={columns}
            rows={lines}
            rowKey={lineKey}
            bordered={false}
            minWidthPx={320}
            rowClassName={(line) =>
              line.kind === 'actionEntry'
                ? actions?.reorder.rowClassName(line.entry.actionId)
                : line.kind === 'deviceEntry'
                  ? devices?.reorder.rowClassName(line.row.deviceId)
                  : line.kind === 'section' ||
                      line.kind === 'capSection' ||
                      line.kind === 'actionSection' ||
                      line.kind === 'cameraSection' ||
                      line.kind === 'deviceSection' ||
                      line.kind === 'triggerSection' ||
                      line.kind === 'controlSection' ||
                      line.kind === 'providerSection' ||
                      line.kind === 'usedBySection'
                    ? 'bg-surface-hover'
                    : undefined
            }
          />
        )}
        {answered && lines.length === 0 && !split.pending && split.unknownReason === null && (
          <p className="text-xs text-foreground-subtle">
            {t(split.addable.length > 0 ? 'customize.table.empty' : 'customize.table.nothingToAdd')}
          </p>
        )}
      </div>
      {openPlan !== undefined &&
        openPlan.spec.kind === 'scalar' &&
        openPlan.availability.kind === 'present' && (
          <ScalarDialogHost
            key={openPlan.spec.key}
            device={device}
            handle={handle}
            {...scalarProps(openPlan.spec)}
            mode={openPlan.availability.mode}
            onClose={() => setOpen(null)}
            onError={setError}
          />
        )}
      {openField !== undefined && (
        <FieldRowDialog
          key={openField.key}
          row={openField}
          title={fieldRowTitle(i18n.language, openField)}
          device={device}
          handle={handle}
          names={sources.names}
          onClose={() => setOpen(null)}
        />
      )}
      {fillGroup !== undefined && (
        <FillFromDeviceDialog
          key={fillGroup.cap}
          cap={fillGroup.cap}
          title={t('customize.table.fillTitle', {
            cap: capGroupTitle(i18n.language, fillGroup.cap),
          })}
          rows={fillRows(fillGroup.cap)}
          device={device}
          handle={handle}
          onClose={() => setOpen(null)}
        />
      )}
      {linkLines.map((line) => (
        <CapLinkDialog
          key={`${line.offered.cap}:${line.offered.link.id}`}
          device={device}
          handle={handle}
          offered={line.offered}
          open={open === `capLink:${line.offered.cap}:${line.offered.link.id}`}
          onClose={() => setOpen(null)}
          onError={setError}
        />
      ))}
      {actions?.dialog}
      {devices?.dialog}
      {cameras?.dialog}
      {triggers.dialog}
      {controls.dialog}
      {openPlan !== undefined && openPlan.spec.kind !== 'scalar' && (
        <ManagedRowDialog
          key={openPlan.spec.key}
          spec={openPlan.spec}
          title={titleOf(openPlan.spec)}
          device={device}
          handle={handle}
          facts={facts}
          sensors={props.sensors}
          defaults={props.defaults}
          onClose={() => setOpen(null)}
        />
      )}
    </SectionCard>
  )
}

interface AddPickerProps {
  readonly rows: readonly CustomizeRowPlan[]
  readonly titleOf: (spec: CustomizeRowSpec) => string
  readonly disabled: boolean
  readonly onPick: (key: string) => void
  /** Kinds that are not catalog rows (linked devices, cameras, triggers): each its own picker. */
  readonly extras: readonly AddPickerExtra[]
}

interface AddPickerExtra {
  readonly key: string
  readonly label: string
  readonly onPick: () => void
}

/** "+ Add customization": every offered row that is not linked yet, by section. */
function AddPicker({ rows, titleOf, disabled, onPick, extras }: AddPickerProps): ReactNode {
  const { t } = useTranslation()
  // A picker with nothing to pick is not rendered.
  if (rows.length === 0 && extras.length === 0) return null
  return (
    <Dropdown>
      <DropdownTrigger
        className="h-7 px-2.5 text-xs rounded-md border border-border bg-surface text-foreground"
        disabled={disabled}
        aria-label={t('customize.table.addAria')}
        data-testid="customize-table-add"
      >
        {t('customize.table.add')}
      </DropdownTrigger>
      <DropdownContent align="end">
        {rows.map((plan) => (
          <DropdownItem
            key={plan.spec.key}
            data-testid={`customize-table-add-${plan.spec.key}`}
            onClick={() => onPick(plan.spec.key)}
          >
            {titleOf(plan.spec)}
          </DropdownItem>
        ))}
        {extras.map((extra) => (
          <DropdownItem
            key={extra.key}
            data-testid={`customize-table-add-${extra.key}`}
            onClick={extra.onPick}
          >
            {extra.label}
          </DropdownItem>
        ))}
      </DropdownContent>
    </Dropdown>
  )
}
