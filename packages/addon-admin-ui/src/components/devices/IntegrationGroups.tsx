import {
  Button,
  DeviceFleetTable,
  type DeviceFleetTableProps,
  type DeviceItemDevice,
  DisclosureChevron,
  Skeleton,
} from '@dominevo/ui-library'
import { Plus, Settings } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useInstanceAddDeviceMode } from '../../hooks/use-instance-add-device-mode'
import {
  addDeviceModeLine,
  instanceLabel,
  type AddDeviceInstance,
  type AddDeviceType,
  computeIntegrationGroups,
  type IntegrationGroupSpec,
  providersWithoutInstance,
} from '../../lib/add-device-targets'
import { ProviderIcon } from '../shared/ProviderIcon'

type SharedTableProps = Pick<
  DeviceFleetTableProps,
  | 'trpc'
  | 'integrationOf'
  | 'resolveIntegrationIcon'
  | 'resolveParent'
  | 'onNavigate'
  | 'rowOperation'
  | 'batchActions'
>

interface GroupFrameProps {
  readonly testId: string
  readonly addonId: string
  readonly iconUrl: string | null
  readonly name: string
  readonly count: number | null
  readonly modeLine: string | null
  readonly action: ReactNode
  readonly defaultOpen: boolean
  readonly children: ReactNode
}

/** A collapsible group: the toggle (chevron, provider icon, name, count, mode) and one trailing action. */
function GroupFrame({
  testId,
  addonId,
  iconUrl,
  name,
  count,
  modeLine,
  action,
  defaultOpen,
  children,
}: GroupFrameProps): ReactNode {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="rounded-lg border border-border bg-surface" data-testid={testId}>
      <div className="flex items-center gap-2 px-2 py-1.5">
        <Button
          variant="unstyled"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left hover:bg-surface-hover"
        >
          <DisclosureChevron expanded={open} />
          <ProviderIcon type={addonId} size="sm" {...(iconUrl !== null ? { iconUrl } : {})} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground">{name}</span>
            {modeLine !== null && (
              <span className="block truncate text-caption text-foreground-subtle">{modeLine}</span>
            )}
          </span>
          {count !== null && (
            <span className="ml-auto shrink-0 text-caption tabular-nums text-foreground-subtle">
              {count}
            </span>
          )}
        </Button>
        {action}
      </div>
      {open && <div className="border-t border-border-subtle p-2">{children}</div>}
    </section>
  )
}

/** What the group buttons open: the Devices page's own Add device flow, never another page. */
interface GroupActions {
  readonly onAddDevice: (addonId: string, integrationId: string) => void
  readonly onSetUp: (addonId: string) => void
}

interface InstanceGroupProps extends SharedTableProps, Pick<GroupActions, 'onAddDevice'> {
  readonly addonId: string
  readonly brand: string
  readonly iconUrl: string | null
  readonly integrationId: string
  readonly name: string
  readonly devices: readonly DeviceItemDevice[]
  readonly status: IntegrationGroupSpec['status']
  readonly defaultOpen: boolean
}

function InstanceGroup({
  addonId,
  brand,
  iconUrl,
  integrationId,
  name,
  devices,
  status,
  defaultOpen,
  onAddDevice,
  ...table
}: InstanceGroupProps): ReactNode {
  const { t } = useTranslation()
  const mode = useInstanceAddDeviceMode(addonId, integrationId)
  const line = addDeviceModeLine(mode, name)
  return (
    <GroupFrame
      testId={`devices-group-${integrationId}`}
      addonId={addonId}
      iconUrl={iconUrl}
      name={instanceLabel(brand, name)}
      count={devices.length}
      modeLine={
        status === 'disabled'
          ? t('devices.byIntegration.statusDisabled', 'Disabled')
          : status === 'fixed'
            ? t('devices.byIntegration.statusFixed', 'Managed by the system')
            : line === null
              ? null
              : t(line.key, { defaultValue: line.fallback, name: line.name })
      }
      defaultOpen={defaultOpen}
      action={
        status !== 'active' ? null : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onAddDevice(addonId, integrationId)}
            data-testid={`devices-group-add-${integrationId}`}
          >
            <Plus className="h-3.5 w-3.5" />
            {t('devices.byIntegration.add', 'Add')}
          </Button>
        )
      }
    >
      {devices.length === 0 ? (
        <p className="px-2 py-3 text-xs text-foreground-subtle">
          {t('devices.byIntegration.empty', 'No devices yet.')}
        </p>
      ) : (
        <DeviceFleetTable
          context="integration-detail"
          devices={devices}
          forceIntegrationId={integrationId}
          urlScope="nested"
          lsKey={`devices:group:${integrationId}`}
          {...table}
        />
      )}
    </GroupFrame>
  )
}

interface IntegrationGroupsProps extends SharedTableProps, GroupActions {
  /** `null` while the provider types have not answered: nothing is claimed yet. */
  readonly providerTypes: readonly AddDeviceType[] | null
  /** `null` while the integrations list has not answered. */
  readonly instances: readonly AddDeviceInstance[] | null
  readonly devices: readonly DeviceItemDevice[]
  /** The integration id each device resolves to, `null` when it resolves to none. */
  readonly integrationIdOf: (device: DeviceItemDevice) => string | null
}

/**
 * The Devices page "By integration" view: one group per integration instance (provider icon, name,
 * device count, what Add device does there, an Add button), then the installed providers that have
 * no instance yet as collapsed groups with Set up.
 */
export function IntegrationGroups({
  providerTypes,
  instances: allInstances,
  devices,
  integrationIdOf,
  onAddDevice,
  onSetUp,
  ...table
}: IntegrationGroupsProps): ReactNode {
  const { t } = useTranslation()
  if (providerTypes === null || allInstances === null) {
    return (
      <div className="space-y-2" data-testid="devices-groups-pending">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }
  const devicesOf = (instanceId: string): readonly DeviceItemDevice[] =>
    devices.filter((device) => integrationIdOf(device) === instanceId)
  const groups = computeIntegrationGroups(
    providerTypes,
    allInstances,
    (instanceId) => devicesOf(instanceId).length > 0,
  )
  const notSetUp = providersWithoutInstance(providerTypes, allInstances)
  const openByDefault = groups.length <= 3
  return (
    <div className="space-y-2" data-testid="devices-groups">
      {groups.map((group) => (
        <InstanceGroup
          key={group.instance.id}
          addonId={group.addonId}
          brand={group.brand}
          iconUrl={group.iconUrl}
          integrationId={group.instance.id}
          name={group.instance.name}
          devices={devicesOf(group.instance.id)}
          status={group.status}
          defaultOpen={openByDefault}
          onAddDevice={onAddDevice}
          {...table}
        />
      ))}
      {notSetUp.map((target) => (
        <GroupFrame
          key={target.addonId}
          testId={`devices-group-setup-${target.addonId}`}
          addonId={target.addonId}
          iconUrl={target.iconUrl ?? null}
          name={target.name}
          count={null}
          modeLine={t('devices.byIntegration.notSetUp', 'Not set up yet')}
          defaultOpen={false}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => onSetUp(target.addonId)}
              data-testid={`devices-group-setup-${target.addonId}-button`}
            >
              <Settings className="h-3.5 w-3.5" />
              {t('devices.addDevice.setUp', 'Set up')}
            </Button>
          }
        >
          <p className="px-2 py-3 text-xs text-foreground-subtle">
            {t('devices.byIntegration.setUpHint', 'Set this integration up to add its devices.')}
          </p>
        </GroupFrame>
      ))}
    </div>
  )
}
