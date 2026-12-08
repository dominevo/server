/**
 * <DeviceItem> — orchestrator that composes Header / Preview /
 * Features / Actions / StatusDot in a flex row or a card. The registry table
 * draws its rows itself (`DeviceFleetTable`).
 */
import { Checkbox } from '../../primitives/checkbox'
import { useUiText } from '../../contexts/ui-text'
import { type KeyboardEvent, type ReactNode, useState } from 'react'
import { cn } from '../../lib/cn'
import { DeviceItemActions } from './actions'
import { ChildrenAccordion } from './children-accordion'
import { DeviceItemFeatures } from './features'
import { DeviceItemHeader } from './header'
import { OpenPageQuickAction } from './open-page-quick-action'
import { useDeviceQuickDetailOpen } from '../../contexts/device-quick-detail'
import { useDeviceLabel } from '../device-name'
import {
  type DeviceItemProps,
  classifyDeviceChildren,
  effectiveOnline,
  resolveFlags,
} from './helpers'
import { DeviceItemPreview } from './preview'
import { StatusDot } from './status-dot'
import { LastSeen } from './last-seen'

export type { ChildLayoutSection, GroupedChildren } from './child-layout'
export { groupChildrenByLayout } from './child-layout'
export { ChildSectionAccordion } from './child-section-accordion'
export { LastSeen, LAST_SEEN_REFRESH_MS, type LastSeenProps } from './last-seen'
export {
  ContainerChildrenProvider,
  useContainerChildren,
} from './container-children-context'
export {
  RoleDisplayDefaultsFromServer,
  RoleDisplayDefaultsProvider,
  useRoleDisplayDefaults,
  type RoleDisplayDefaults,
} from './role-display-defaults-context'
export type {
  DeviceItemDevice,
  DeviceItemKind,
  DeviceItemParent,
  DeviceItemProps,
  DeviceItemVariant,
} from './helpers'
export type { DeviceLeadIconSource } from './helpers'
export {
  childListName,
  classifyDeviceChildren,
  deriveDeviceKind,
  deviceItemParentIndex,
  deviceItemParentOf,
  deviceLeadIcon,
  stripParentNamePrefix,
} from './helpers'

export function DeviceItem(props: DeviceItemProps): ReactNode {
  const t = useUiText()
  const {
    trpc,
    device,
    parent,
    integrationIcon,
    onNavigate,
    className,
    renderRowAction,
    selection,
  } = props
  const flags = resolveFlags(props)
  const variant = props.variant ?? 'compact'
  const nameForm = props.nameForm ?? (props.isAccessoryRow ? 'nested' : 'compact')
  const nameParent =
    nameForm === 'nested' && parent
      ? {
          id: parent.id,
          name: parent.name,
          type: parent.type ?? 'unknown',
          stableId: '',
        }
      : undefined
  const rowLabel = useDeviceLabel(
    device,
    nameForm,
    nameParent !== undefined ? { parent: nameParent } : undefined,
  )

  const enabled = !device.disabled
  const isCamera = device.isCamera ?? device.type.toLowerCase() === 'camera'

  const childrenList = props.children ?? []
  const childGroups = classifyDeviceChildren(device, childrenList)
  const accessoryChildren = childGroups.accessories
  const adoptedChildren = childGroups.adopted
  const partChildren = childGroups.parts
  const primaryChildren = childGroups.primary
  const hasChildren = childrenList.length > 0

  const [localExpanded, setLocalExpanded] = useState(false)
  const expanded = props.expanded ?? localExpanded
  const onToggleExpand = props.onToggleExpand ?? ((): void => setLocalExpanded((v) => !v))
  const navigate = (id: number): void => {
    onNavigate?.(id)
  }

  // Batch-mode interaction (spec §6): when `rowClickSelects` is on AND a
  // `selection` is present, a click on the row's primary body toggles the
  // selection instead of navigating. Otherwise the row navigates as usual.
  // The leading checkbox keeps its own `stopPropagation`, so it toggles
  // exactly once via either path.
  const openQuickDetail = useDeviceQuickDetailOpen()
  // The row is keyboard-activatable when a click does something other than navigate.
  const rowSelects = props.rowClickSelects === true && selection !== undefined
  const rowActivates = rowSelects || openQuickDetail !== null
  const onRowClick = (): void => {
    if (rowSelects && selection !== undefined) {
      selection.onToggle()
      return
    }
    // A host that mounts the quick-detail modal gets it on a row click; the
    // device page is one button inside it. Without a host the row navigates.
    if (openQuickDetail !== null) {
      openQuickDetail(device.id)
      return
    }
    navigate(device.id)
  }

  // A CONTAINER row renders AS its primary child, so its reachability dot
  // follows that primary child's `online` (resolved via the SAME helper the
  // row control uses, so dot + control agree). Non-containers / no resolvable
  // primary child fall back to `device.online`. // .
  const online = effectiveOnline(device, childrenList)
  // The generic device row stays fetch-free (it renders in many contexts +
  // tests without a tRPC provider), so it resolves only reachability states.
  // The StatusDot atom additionally supports recording-continuous / -events for
  // callers that resolve a recording mode (viewer parity); the recording-aware
  // wiring for admin rows is a page-level follow-up (batched recording modes).
  const displayStatus: 'online' | 'offline' | 'disabled' = !enabled
    ? 'disabled'
    : online
      ? 'online'
      : 'offline'

  // Two card layouts share the same orchestrator branch:
  //
  //   - `minimal` keeps the legacy horizontal row (used by
  //     `<ChildrenList>` inside the device-detail panel — it's already a
  //     vertical stack of dense in-panel rows and would visually break
  //     if each row grew into a square card).
  //
  //   - everything else (compact / expanded, the default for
  //     the card view) renders the new vertical-stacked
  //     card so the name has room to breathe and wrap to 2 lines instead
  //     of being clipped to "Camera vera…" in a 1-row pill.
  if (variant === 'minimal') {
    return (
      <div
        className={cn(
          'rounded-lg border border-border bg-surface transition-colors',
          !enabled && 'opacity-60',
          className,
        )}
      >
        <div
          data-testid="device-card-body"
          onClick={onRowClick}
          {...(rowActivates
            ? {
                role: 'button' as const,
                ...(rowSelects ? { 'aria-pressed': selection?.selected ?? false } : {}),
                tabIndex: 0,
                onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onRowClick()
                  }
                },
              }
            : {})}
          className={cn(
            'flex max-sm:flex-nowrap sm:flex-wrap items-center gap-x-2 sm:gap-y-1 cursor-pointer hover:border-foreground-subtle/30 w-full px-2.5 py-1.5',
            // Batch-mode selected highlight — mirrors the table row's token so
            // the selected state reads identically across views.
            selection?.selected && 'bg-primary/10',
          )}
        >
          {selection && (
            <Checkbox
              checked={selection.selected}
              onChange={selection.onToggle}
              onClick={(e) => e.stopPropagation()}
              aria-label={t('uiLibrary.deviceItem.select', 'Select {{name}}', {
                name: rowLabel,
              })}
              className="flex-shrink-0"
            />
          )}
          <DeviceItemHeader
            trpc={trpc}
            device={device}
            variant={variant}
            flags={flags}
            parent={parent ?? null}
            nameForm={nameForm}
            integrationIcon={integrationIcon ?? null}
            hasChildren={hasChildren}
            expanded={expanded}
            onToggleExpand={onToggleExpand}
            onNavigateToParent={navigate}
          />

          <DeviceItemFeatures
            trpc={trpc}
            device={device}
            flags={flags}
            accessoryCount={accessoryChildren.length}
            adoptedCount={adoptedChildren.length}
            partCount={partChildren.length}
            primaryCount={primaryChildren.length}
            showFeatureRow={false}
          />

          <DeviceItemPreview
            trpc={trpc}
            device={device}
            status={displayStatus}
            enabled={flags.showSnapshot && isCamera}
            showStatusPills
          />

          <DeviceItemActions trpc={trpc} device={device} flags={flags} controlPlacement="right" />
          {onNavigate !== undefined && (
            <OpenPageQuickAction deviceId={device.id} onOpenPage={navigate} />
          )}

          {renderRowAction && (
            <span onClick={(e) => e.stopPropagation()}>{renderRowAction(device)}</span>
          )}

          <LastSeen lastSeenAt={device.lastSeenAt} />
          <StatusDot status={displayStatus} />
        </div>

        {expanded && hasChildren && (
          <ChildrenAccordion
            trpc={trpc}
            accessoryChildren={accessoryChildren}
            adoptedChildren={adoptedChildren}
            partChildren={partChildren}
            primaryChildren={primaryChildren}
            onNavigate={navigate}
            parentName={device.name}
          />
        )}
      </div>
    )
  }

  // Vertical-stacked card. Layout:
  //
  //   ┌─────────────────────────────────────────┐
  //   │ [icon] Camera della         •      │  ← name, 2-line clamp
  //   │        porch (long)                   │     primary anchor
  //   │ [provider-icon]                         │     (lead lines)
  //   │                                         │
  //   │ [features ··· ··· ···]                  │  ← secondary chips
  //   │                                         │
  //   │ Under: NVR-12          [preview][···]   │  ← parent + actions
  //   └─────────────────────────────────────────┘
  //
  // No `min-h` and no `mt-auto`: card height follows content. Same-row
  // bottom alignment is delegated to the parent grid's `items-stretch`
  // (the tallest card in the row dictates the row height), so shorter
  // cards keep a compact body instead of a hollow middle band.
  return (
    <div
      className={cn(
        'group rounded-xl border border-border bg-surface transition-colors',
        'hover:border-foreground-subtle/30',
        !enabled && 'opacity-60',
        className,
      )}
    >
      <div
        data-testid="device-card-body"
        onClick={onRowClick}
        {...(rowActivates
          ? {
              role: 'button' as const,
              ...(rowSelects ? { 'aria-pressed': selection?.selected ?? false } : {}),
              tabIndex: 0,
              onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onRowClick()
                }
              },
            }
          : {})}
        className={cn(
          'flex flex-col gap-2 cursor-pointer w-full p-3 rounded-xl',
          // Batch-mode selected highlight — mirrors the table row's token so
          // the selected state reads identically across views.
          selection?.selected && 'bg-primary/10',
        )}
      >
        <div className="flex items-start justify-between gap-2">
          {selection && (
            <Checkbox
              checked={selection.selected}
              onChange={selection.onToggle}
              onClick={(e) => e.stopPropagation()}
              aria-label={t('uiLibrary.deviceItem.select', 'Select {{name}}', {
                name: rowLabel,
              })}
              className="flex-shrink-0 mt-0.5"
            />
          )}
          <DeviceItemHeader
            trpc={trpc}
            device={device}
            variant={variant}
            flags={flags}
            parent={parent ?? null}
            nameForm={nameForm}
            integrationIcon={integrationIcon ?? null}
            hasChildren={hasChildren}
            expanded={expanded}
            onToggleExpand={onToggleExpand}
            onNavigateToParent={navigate}
            stacked
          />
          <LastSeen lastSeenAt={device.lastSeenAt} />
          <StatusDot status={displayStatus} />
        </div>

        <DeviceItemFeatures
          trpc={trpc}
          device={device}
          flags={flags}
          accessoryCount={accessoryChildren.length}
          adoptedCount={adoptedChildren.length}
          partCount={partChildren.length}
          primaryCount={primaryChildren.length}
          showFeatureRow={false}
        />

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <DeviceItemPreview
            trpc={trpc}
            device={device}
            status={displayStatus}
            enabled={flags.showSnapshot && isCamera}
            showStatusPills
          />
          <DeviceItemActions trpc={trpc} device={device} flags={flags} controlPlacement="right" />
          {onNavigate !== undefined && (
            <OpenPageQuickAction deviceId={device.id} onOpenPage={navigate} />
          )}
          {renderRowAction && (
            <span onClick={(e) => e.stopPropagation()}>{renderRowAction(device)}</span>
          )}
        </div>
      </div>

      {expanded && hasChildren && (
        <ChildrenAccordion
          trpc={trpc}
          accessoryChildren={accessoryChildren}
          adoptedChildren={adoptedChildren}
          partChildren={partChildren}
          primaryChildren={primaryChildren}
          onNavigate={navigate}
          parentName={device.name}
        />
      )}
    </div>
  )
}
