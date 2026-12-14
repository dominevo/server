import { type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useAddDeviceFlowModel } from '../../hooks/use-add-device-flow-model'
import { AddDeviceModal } from './AddDeviceModal'
import { MatterPairingPanel } from './MatterPairingPanel'

interface AddDeviceFlowModalProps {
  readonly addonId: string
  readonly integrationId: string
  readonly onClose: () => void
  /**
   * A children-only integration points at "Add a standalone camera": the host decides where that
   * set-up opens. Absent, the modal goes to the integration wizard page.
   */
  readonly onSetUpIntegration?: (addonId: string) => void
}

/**
 * The ONE Add device modal of an integration instance, with everything it needs resolved from the
 * instance itself (kind, scan, children-only, a Matter pairing tab). The integration page and the
 * Devices page both open this, so the two never drift apart. Nothing is drawn until the integration
 * kind is known: the wrong dialog must never open in that window.
 */
export function AddDeviceFlowModal({
  addonId,
  integrationId,
  onClose,
  onSetUpIntegration,
}: AddDeviceFlowModalProps): ReactElement | null {
  const { t } = useTranslation()
  const model = useAddDeviceFlowModel(addonId, integrationId)
  if (model.kind === null) return null
  return (
    <AddDeviceModal
      addonId={addonId}
      integrationId={integrationId}
      kind={model.kind}
      canScan={model.canScan}
      scanFailure={model.scanFailure}
      childrenOnly={model.childrenOnly}
      {...(onSetUpIntegration !== undefined ? { onSetUpIntegration } : {})}
      {...(model.brokerKind === 'matter'
        ? {
            pairing: {
              label: t('integrations.addMatter.tab', 'Pairing code'),
              networkLabel: t('integrations.addMatter.tabNetwork', 'Paired nodes'),
              render: () => <MatterPairingPanel brokerId={model.ownBrokerId} onClose={onClose} />,
            },
          }
        : {})}
      onClose={onClose}
    />
  )
}
