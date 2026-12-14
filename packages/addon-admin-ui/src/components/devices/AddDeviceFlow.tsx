import { useModalUrlOpenState } from '@dominevo/ui-library'
import { devicePath } from '@dominevo/types'
import { type ReactNode, useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AddDeviceChoice } from '../../lib/add-device-targets'
import { AddDeviceFlowModal } from '../integrations/AddDeviceFlowModal'
import { IntegrationWizard } from '../integrations/IntegrationWizard'
import { AddDevicePicker } from './AddDevicePicker'

/** The step the Add device flow is on; all of them are modals over the Devices page. */
type FlowStep = { readonly kind: 'picker' } | AddDeviceChoice

const PICKER: FlowStep = { kind: 'picker' }

export interface AddDeviceFlowControls {
  readonly open: boolean
  readonly step: FlowStep
  /** Open the flow on the integration picker. */
  readonly openPicker: () => void
  /** Open the flow straight on one instance's Add device modal (a group's Add button). */
  readonly openAdd: (addonId: string, integrationId: string) => void
  /** Open the flow straight on an integration's set-up (a group's Set up button). */
  readonly openSetup: (addonId: string) => void
  readonly close: () => void
  readonly choose: (choice: AddDeviceChoice) => void
}

/**
 * State of the Devices page's Add device flow. The open flag is the URL-owned `dlg=add-device`
 * entry (Back closes the whole flow and stays on Devices); which step shows is local, because a
 * step is derived from a click and a reload is best served by the first one.
 */
export function useAddDeviceFlow(): AddDeviceFlowControls {
  const [open, setOpen] = useModalUrlOpenState('dlg', 'add-device')
  const [step, setStep] = useState<FlowStep>(PICKER)
  const start = useCallback(
    (next: FlowStep): void => {
      setStep(next)
      setOpen(true)
    },
    [setOpen],
  )
  return {
    open,
    step,
    openPicker: useCallback(() => start(PICKER), [start]),
    openAdd: useCallback(
      (addonId, integrationId) => start({ kind: 'add', addonId, integrationId }),
      [start],
    ),
    openSetup: useCallback((addonId) => start({ kind: 'setup', addonId }), [start]),
    close: useCallback(() => setOpen(false), [setOpen]),
    choose: setStep,
  }
}

/**
 * "Add device" on the Devices page, end to end, without leaving it: choose the integration, then
 * its Add device modal (scan, manual, pairing) or its set-up wizard, each a modal on top of the
 * page. A children-only integration's "Add a standalone camera" and a wizard that just created an
 * instance land on the next modal here too. Only an adopted camera's own page is navigated to.
 */
export function AddDeviceFlow({ flow }: { readonly flow: AddDeviceFlowControls }): ReactNode {
  const navigate = useNavigate()
  const { open, step, close, choose } = flow
  if (!open) return null
  return (
    <>
      {/* Mounted only on its own step: a picker that hands over reports its dialog closing, and
          that must not close the whole flow. */}
      {step.kind === 'picker' && <AddDevicePicker open onClose={close} onChoose={choose} />}
      {step.kind === 'add' && (
        <AddDeviceFlowModal
          addonId={step.addonId}
          integrationId={step.integrationId}
          onClose={close}
          onSetUpIntegration={(addonId) => choose({ kind: 'setup', addonId })}
        />
      )}
      {step.kind === 'setup' && (
        <IntegrationWizard
          open
          onClose={close}
          seed={{ addonId: step.addonId, name: step.addonId, config: {} }}
          onLanding={(landing) => {
            if (landing.kind === 'add-device') {
              choose({
                kind: 'add',
                addonId: landing.addonId,
                integrationId: landing.integrationId,
              })
            } else if (landing.kind === 'device') {
              // The modal's own history entry is replaced: a close first would pop the new page.
              navigate(devicePath(landing.deviceId), { replace: true })
            } else {
              close()
            }
          }}
        />
      )}
    </>
  )
}
