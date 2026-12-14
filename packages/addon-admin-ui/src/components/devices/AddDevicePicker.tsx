import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorBox,
  Skeleton,
  useDeviceManagerListAll,
  useIntegrationsGetAvailableTypes,
  useIntegrationsList,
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
  type AddDeviceChoice,
  computeAddDeviceTargets,
  countDevicesByIntegration,
  type AddDeviceTarget,
} from '../../lib/add-device-targets'
import { IntegrationCard, IntegrationCardGrid } from '../integrations/integration-card'
import { ProviderPicker } from '../integrations/ProviderPicker'

interface AddDevicePickerProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The operator chose where to go: the flow opens that step as a modal, on this page. */
  readonly onChoose: (choice: AddDeviceChoice) => void
}

/** One tile of the instance step: the instance, its device count and what Add device does in it. */
function InstanceCard({
  addonId,
  instanceId,
  name,
  deviceCount,
  onOpen,
}: {
  readonly addonId: string
  readonly instanceId: string
  readonly name: string
  readonly deviceCount: number | null
  readonly onOpen: () => void
}): ReactNode {
  const { t } = useTranslation()
  const mode = useInstanceAddDeviceMode(addonId, instanceId)
  const line = addDeviceModeLine(mode, name)
  return (
    <IntegrationCard
      testId={`instance-card-${instanceId}`}
      buttonTestId={`instance-pick-${instanceId}`}
      addonId={addonId}
      name={name}
      openLabel={name}
      onOpen={onOpen}
      body={
        line === null ? (
          <span />
        ) : (
          <p className="line-clamp-2 text-xs text-foreground-muted">
            {t(line.key, { defaultValue: line.fallback, name: line.name })}
          </p>
        )
      }
      footer={
        deviceCount === null ? undefined : (
          <span className="text-xs font-medium text-foreground-subtle">
            {t('devices.addDevice.deviceCount', {
              count: deviceCount,
              defaultValue_one: '{{count}} device',
              defaultValue_other: '{{count}} devices',
            })}
          </span>
        )
      }
    />
  )
}

/**
 * "Add device" on the Devices page, in at most two steps, both drawn as the same large tiles.
 * Step 1 is the Integrations catalog's own provider picker (same tiles, icons and sections) over
 * the installed integrations. A provider with several instances asks which one (step 2, one tile
 * per instance); with one it opens that instance's Add device modal; with none it opens the
 * integration's set-up. Nothing here adds a device itself and nothing leaves the Devices page:
 * the choice goes to `onChoose` and the flow opens the next step as a modal on top of it.
 */
export function AddDevicePicker({ open, onClose, onChoose }: AddDevicePickerProps): ReactNode {
  const { t } = useTranslation()
  const navigate = useNavigate()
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

  // Browse integrations is the one way off this page: an empty install base has nothing to add to.
  // It REPLACES the dialog's history entry: closing first is a history back, which would land
  // after the push and pop the page we are opening.
  const leave = (url: string): void => {
    navigate(url, { replace: true })
  }
  const choose = (choice: AddDeviceChoice): void => {
    setPickedAddonId(null)
    onChoose(choice)
  }
  const pick = (addonId: string): void => {
    const target = targets?.find((entry) => entry.addonId === addonId)
    if (target === undefined) return
    const route = addDeviceRoute(target)
    if (route.kind === 'pick-instance') setPickedAddonId(addonId)
    else choose(route)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent width="xl" placement="sheet-on-mobile">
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
              <IntegrationCardGrid>
                {picked.instances.map((instance) => (
                  <InstanceCard
                    key={instance.id}
                    addonId={picked.addonId}
                    instanceId={instance.id}
                    name={instance.name}
                    deviceCount={counts === null ? null : (counts.get(instance.id) ?? 0)}
                    onOpen={() =>
                      choose({
                        kind: 'add',
                        addonId: picked.addonId,
                        integrationId: instance.id,
                      })
                    }
                  />
                ))}
              </IntegrationCardGrid>
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
