/**
 * Customize (D676) — the device page's view of its ONE customization block
 * (D663). It stores nothing: the assignment cards merge a feature into the
 * block, identity writes the authorities that already exist, links are the
 * D648 slot. What it claims about the block is one of five answered states
 * (D315). Order: identity, status, the one table (linked devices, linked actions and links by event are rows of it).
 */
import {
  COMPOSER_ADDON_ID,
  type CompositionSourceRef,
  type DeviceInfo,
  DeviceType,
} from '@dominevo/types'
import {
  Badge,
  ErrorBox,
  useCapabilityPresence,
  useDeviceLabelById,
  useDeviceManagerGetDevice,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceOwnerCard } from '../DeviceOwnerCard'
import { DeviceFormCard } from '../forms/DeviceFormCard'
import { MigrateDeviceCard } from '../MigrateDeviceCard'
import { QuickDetailSaveProvider } from '../quick-detail-save'
import type { AssignmentFacts } from './assignment-availability'
import { ComposedCustomizeBody } from './ComposedCustomizeBody'
import { ConfigDraftProvider } from './config/config-draft'
import { type CustomizationState, currentComposition } from './customization-read'
import { CustomizeDraftProvider, useDraftSection } from './customize-draft'
import { IdentityRow } from './IdentityRow'
import { CustomizeTable } from './table/CustomizeTable'
import { useCameraSensors } from './use-camera-sensors-presence'
import { useDraftCustomization } from './use-customization'
import { useCustomizeFacts } from './use-customize-facts'
import { useDefaultConsumables } from './use-default-consumables'

/** The order Save writes the tab's sections in: the composition first, then what hangs off it. */
const DRAFT_ORDER: readonly string[] = [
  'identity',
  'owner',
  'composition',
  'linked-devices',
  'linked-cameras',
  'linked-actions',
  'triggers',
  'controls',
  'config-remote',
  'config-fan-presets',
  'providers',
]

/** A composed device writes its own composition at once; what hangs off it still waits for Save. */
const COMPOSED_DRAFT_ORDER: readonly string[] = [
  'identity',
  'owner',
  'linked-actions',
  'triggers',
  'controls',
  'config-remote',
  'config-fan-presets',
]

export interface CustomizeTabProps {
  readonly deviceId: number
}

export function CustomizeTab({ deviceId }: CustomizeTabProps): ReactNode {
  const { t } = useTranslation()
  const deviceRead = useDeviceManagerGetDevice({ deviceId })
  const device = deviceRead.data
  if (device === undefined || device === null) {
    if (deviceRead.status === 'error') {
      return (
        <ErrorBox
          title={t('customize.deviceUnreadable')}
          message={deviceRead.error?.message ?? ''}
          onRetry={() => void deviceRead.refetch()}
        />
      )
    }
    if (device === null) {
      return (
        <p role="status" className="text-xs text-foreground-subtle">
          {t('customize.noSuchDevice', { deviceId })}
        </p>
      )
    }
    return (
      <p role="status" className="text-xs text-foreground-subtle">
        {t('customize.loadingDevice')}
      </p>
    )
  }
  return (
    <CustomizeDraftProvider
      key={device.id}
      order={device.addonId === COMPOSER_ADDON_ID ? COMPOSED_DRAFT_ORDER : DRAFT_ORDER}
    >
      <QuickDetailSaveProvider
        deviceId={device.id}
        seed={{
          name: device.name,
          areaId: device.areaId ?? '',
          role: device.role ?? null,
          display: device.display,
          tags: device.tags,
        }}
      >
        <ConfigDraftProvider>
          {device.addonId === COMPOSER_ADDON_ID ? (
            <ComposedCustomizeBody device={device} />
          ) : (
            <CustomizeBody
              device={device}
              target={{ addonId: device.addonId, stableId: device.stableId }}
            />
          )}
        </ConfigDraftProvider>
        <DeviceIdentityActions device={device} />
      </QuickDetailSaveProvider>
    </CustomizeDraftProvider>
  )
}

/**
 * The one-shot per-device actions that live in Customize, under the table:
 * the form it takes and who owns it (admin only; those cards render nothing for
 * anyone else) and, for a camera, replacing it with different hardware.
 */
function DeviceIdentityActions({ device }: { readonly device: DeviceInfo }): ReactNode {
  const label = useDeviceLabelById(device.id, 'full', device.name)
  return (
    <div className="mt-5 space-y-5">
      {device.type === DeviceType.Camera && (
        <MigrateDeviceCard deviceId={device.id} deviceName={label} />
      )}
      <DeviceFormCard device={device} deviceName={label} />
      <DeviceOwnerCard
        deviceId={device.id}
        deviceName={label}
        ownerUserId={typeof device.ownerUserId === 'string' ? device.ownerUserId : null}
      />
    </div>
  )
}

interface CustomizeBodyProps {
  readonly device: DeviceInfo
  readonly target: CompositionSourceRef
}

function CustomizeBody({ device, target }: CustomizeBodyProps): ReactNode {
  const { t } = useTranslation()
  const handle = useDraftCustomization(target)
  useDraftSection('composition', {
    label: t('customize.composition.section'),
    pendingCount: handle.pendingCount,
    save: handle.commit,
    discard: handle.discard,
  })
  const composer = useCapabilityPresence('composer')
  const cameraSensors = useCameraSensors(device.id, device.type === DeviceType.Camera)
  const facts = useCustomizeFacts(device, currentComposition(handle.state))
  const defaultConsumables = useDefaultConsumables(device.id, facts.nativeCaps, facts.wireable)
  const assignmentFacts: AssignmentFacts = {
    deviceType: device.type,
    composable: facts.composable,
    nativeCaps: facts.nativeCaps,
    cameraSensors: cameraSensors.presence,
  }
  return (
    <div className="flex flex-col gap-3">
      <IdentityRow device={device} />
      {composer === 'absent' && (
        <p role="alert" className="text-xs text-warning">
          {t('customize.composerAbsent')}
        </p>
      )}
      {handle.state.kind !== 'none' && <CustomizationStatus state={handle.state} />}
      <CustomizeTable
        device={device}
        handle={handle}
        facts={assignmentFacts}
        sensors={cameraSensors}
        defaults={defaultConsumables}
      />
    </div>
  )
}

interface CustomizationStatusProps {
  readonly state: CustomizationState
}

function CustomizationStatus({ state }: CustomizationStatusProps): ReactNode {
  const { t } = useTranslation()
  switch (state.kind) {
    case 'pending':
      return (
        <p role="status" className="text-xs text-foreground-subtle">
          {t('customize.status.pending')}
        </p>
      )
    case 'unknown':
      return <ErrorBox title={t('customize.status.unknownTitle')} message={state.reason} />
    case 'not-loaded':
      return (
        <p role="status" className="text-xs text-foreground-subtle">
          {t('customize.status.notLoaded', { reason: state.reason })}
        </p>
      )
    case 'none':
      return null
    case 'present': {
      const block = state.view.block
      const variant =
        block.status === 'running' ? 'success' : block.status === 'failed' ? 'danger' : 'warning'
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={variant}>{t(`customize.blockStatus.${block.status}`)}</Badge>
          {!block.enabled && <Badge variant="default">{t('customize.status.off')}</Badge>}
          {block.lastError !== undefined && (
            <span className="text-caption text-foreground-muted break-words">
              {block.lastError}
            </span>
          )}
          {state.view.state.kind === 'unreachable' && (
            <span className="text-caption text-warning">
              {t('customize.status.composerUnreachable', {
                reason: state.view.state.error,
              })}
            </span>
          )}
        </div>
      )
    }
  }
}
