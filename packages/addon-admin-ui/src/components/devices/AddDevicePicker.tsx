import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorBox,
  SelectorInlineList,
  type SelectorOption,
  Skeleton,
  useDeviceManagerListAll,
  useIntegrationsGetAvailableTypes,
  useIntegrationsList,
  useSelectorLabels,
  useUrlQueryParam,
} from '@dominevo/ui-library'
import { deviceIntegrationResolver } from '@dominevo/ui-library'
import { ArrowLeft, Plug } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useInstanceAddDeviceMode } from '../../hooks/use-instance-add-device-mode'
import { BROWSE_INTEGRATIONS_URL } from '../../lib/addon-kind-filter'
import {
  addDeviceModeLine,
  addDeviceRoute,
  addDeviceUrl,
  computeAddDeviceTargets,
  countDevicesByIntegration,
  instanceLabel,
  type AddDeviceTarget,
} from '../../lib/add-device-targets'
import { ProviderPicker } from '../integrations/ProviderPicker'
import { ProviderIcon } from '../shared/ProviderIcon'

interface AddDevicePickerProps {
  readonly open: boolean
  readonly onClose: () => void
}

/** One row of the instance step: name, device count and what Add device does inside it. */
function InstanceRowBody({
  addonId,
  instanceId,
  brand,
  name,
  deviceCount,
}: {
  readonly addonId: string
  readonly brand: string
  readonly instanceId: string
  readonly name: string
  readonly deviceCount: number | null
}): ReactNode {
  const { t } = useTranslation()
  const mode = useInstanceAddDeviceMode(addonId, instanceId)
  const line = addDeviceModeLine(mode, name)
  return (
    <span className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block truncate">{instanceLabel(brand, name)}</span>
        {line !== null && (
          <span className="block truncate text-caption text-foreground-subtle">
            {t(line.key, { defaultValue: line.fallback, name: line.name })}
          </span>
        )}
      </span>
      {deviceCount !== null && (
        <span className="shrink-0 text-caption text-foreground-subtle">
          {t('devices.addDevice.deviceCount', {
            count: deviceCount,
            defaultValue_one: '{{count}} device',
            defaultValue_other: '{{count}} devices',
          })}
        </span>
      )}
    </span>
  )
}

/**
 * "Add device" on the Devices page, in at most two steps. Step 1 is the Integrations catalog's own
 * provider picker (same tiles, icons and sections) over the installed integrations. A provider
 * with several instances asks which one (step 2); with one it opens that instance's Add device
 * flow; with none it opens the integration's setup wizard. Nothing here adds a device itself.
 *
 * Leaving for another page REPLACES the dialog's history entry: closing it first is a history
 * back, which would land after the push and pop the page we are opening.
 */
export function AddDevicePicker({ open, onClose }: AddDevicePickerProps): ReactNode {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const labels = useSelectorLabels()
  // The chosen provider (step 2) lives in the URL: a reload or a shared link lands on the same step.
  const [pickedAddonId, setPickedAddonId] = useUrlQueryParam('provider')
  const types = useIntegrationsGetAvailableTypes(undefined, { enabled: open })
  const integrations = useIntegrationsList(undefined, { enabled: open })
  const devices = useDeviceManagerListAll({ projection: 'slim' }, { enabled: open })

  const targets = useMemo(
    () =>
      types.data === undefined || integrations.data === undefined
        ? null
        : computeAddDeviceTargets(types.data, integrations.data),
    [types.data, integrations.data],
  )
  const counts = useMemo(() => {
    if (devices.data === undefined || integrations.data === undefined) return null
    const resolve = deviceIntegrationResolver(integrations.data)
    return countDevicesByIntegration(devices.data, (device) => {
      const hit = resolve(device)
      return hit.kind === 'resolved' ? hit.integration.id : null
    })
  }, [devices.data, integrations.data])
  const failed = types.isError || integrations.isError
  const picked: AddDeviceTarget | null =
    targets?.find((target) => target.addonId === pickedAddonId) ?? null

  const leave = (url: string): void => {
    navigate(url, { replace: true })
  }
  const pick = (addonId: string): void => {
    const target = targets?.find((entry) => entry.addonId === addonId)
    if (target === undefined) return
    const route = addDeviceRoute(target)
    if (route.kind === 'navigate') leave(route.url)
    else setPickedAddonId(addonId)
  }

  const instanceRows: readonly SelectorOption[] = (picked?.instances ?? []).map((instance) => ({
    value: instance.id,
    label: instance.name,
  }))

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent width={picked === null ? 'xl' : 'md'} placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>
            {picked === null
              ? t('devices.addDevice.title', 'Add device')
              : t('devices.addDevice.pickInstance', 'Add a device to {{name}}', {
                  name: picked.name,
                })}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          {failed ? (
            <ErrorBox
              message={t('devices.addDevice.loadFailed', 'Integrations could not be loaded.')}
              onRetry={() => {
                void types.refetch()
                void integrations.refetch()
              }}
            />
          ) : targets === null ? (
            <div className="space-y-2" data-testid="add-device-pending">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : targets.length === 0 ? (
            <EmptyState
              icon={Plug}
              title={t('devices.addDevice.noneTitle', 'No integration installed')}
              description={t(
                'devices.addDevice.noneDescription',
                'Install an integration first, then add devices from it.',
              )}
              action={
                <Button onClick={() => leave(BROWSE_INTEGRATIONS_URL)}>
                  {t('devices.browseIntegrations', 'Browse integrations')}
                </Button>
              }
            />
          ) : picked === null ? (
            <ProviderPicker
              onSelect={() => undefined}
              onClose={onClose}
              source={{
                providers: targets.map((target) => ({
                  addonId: target.addonId,
                  name: target.name,
                  description: target.description,
                  ...(target.iconUrl !== null ? { iconUrl: target.iconUrl } : {}),
                  footer: (
                    <span className="text-xs font-medium text-foreground-subtle">
                      {target.instances.length === 0
                        ? t('devices.addDevice.setUp', 'Set up')
                        : t('devices.addDevice.instanceCount', {
                            count: target.instances.length,
                            defaultValue_one: '{{count}} integration',
                            defaultValue_other: '{{count}} integrations',
                          })}
                    </span>
                  ),
                })),
                onPick: pick,
              }}
            />
          ) : (
            <div className="space-y-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPickedAddonId(null)}
                data-testid="add-device-back"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {t('common.back', 'Back')}
              </Button>
              <SelectorInlineList
                kind="menu"
                label={t('devices.addDevice.pickInstanceLabel', 'Integration')}
                options={instanceRows}
                onPick={(instanceId) => leave(addDeviceUrl(picked.addonId, instanceId))}
                emptyMessage={labels.noOptions}
                labels={labels}
                renderOption={(option) => (
                  <span className="flex items-center gap-2">
                    <ProviderIcon type={picked.addonId} size="sm" />
                    <span className="min-w-0 flex-1">
                      <InstanceRowBody
                        addonId={picked.addonId}
                        instanceId={option.value}
                        brand={picked.name}
                        name={option.label}
                        deviceCount={counts === null ? null : (counts.get(option.value) ?? 0)}
                      />
                    </span>
                  </span>
                )}
              />
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
