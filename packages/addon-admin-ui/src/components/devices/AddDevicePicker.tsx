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
  useIntegrationsGetAvailableTypes,
  useIntegrationsList,
} from '@dominevo/ui-library'
import { Plug } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useSelectorLabels } from '../../lib/use-selector-labels'
import { BROWSE_INTEGRATIONS_URL } from '../../lib/addon-kind-filter'
import {
  addDeviceUrl,
  computeAddDeviceTargets,
  setupIntegrationUrl,
} from '../../lib/add-device-targets'

interface AddDevicePickerProps {
  readonly open: boolean
  readonly onClose: () => void
}

/**
 * "Add device" on the Devices page: pick an installed integration, then land on
 * that integration's own add / scan / adopt flow (`?add=1`). Nothing here adds a
 * device itself.
 */
export function AddDevicePicker({ open, onClose }: AddDevicePickerProps): ReactNode {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const labels = useSelectorLabels()
  const types = useIntegrationsGetAvailableTypes(undefined, { enabled: open })
  const integrations = useIntegrationsList(undefined, { enabled: open })

  const targets = useMemo(
    () =>
      types.data === undefined || integrations.data === undefined
        ? null
        : computeAddDeviceTargets(types.data, integrations.data),
    [types.data, integrations.data],
  )
  const failed = types.isError || integrations.isError

  // One row per way in: an integration with no instance yet sets one up, every
  // instance of an installed one is where devices are added. The value is the URL.
  const rows: readonly SelectorOption[] = (targets ?? []).flatMap((target) =>
    target.instances.length === 0
      ? [{ value: setupIntegrationUrl(target.addonId), label: target.name }]
      : target.instances.map((instance) => ({
          value: addDeviceUrl(target.addonId, instance.id),
          label: target.name,
          ...(instance.name !== target.name ? { detail: instance.name } : {}),
        })),
  )

  const setupUrls = new Set(
    (targets ?? []).flatMap((target) =>
      target.instances.length === 0 ? [setupIntegrationUrl(target.addonId)] : [],
    ),
  )

  const go = (url: string): void => {
    onClose()
    navigate(url)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent width="md" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{t('devices.addDevice.title', 'Add device')}</DialogTitle>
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
                <Button onClick={() => go(BROWSE_INTEGRATIONS_URL)}>
                  {t('devices.browseIntegrations', 'Browse integrations')}
                </Button>
              }
            />
          ) : (
            <SelectorInlineList
              kind="menu"
              label={t('devices.addDevice.title', 'Add device')}
              options={rows}
              onPick={go}
              emptyMessage={t('selector.noOptions')}
              labels={labels}
              renderOption={(option) => (
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate">{option.label}</span>
                  {setupUrls.has(option.value) ? (
                    <span className="text-foreground-subtle">
                      {t('devices.addDevice.setUp', 'Set up')}
                    </span>
                  ) : (
                    option.detail !== undefined && (
                      <span className="truncate text-foreground-subtle">{option.detail}</span>
                    )
                  )}
                </span>
              )}
            />
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
