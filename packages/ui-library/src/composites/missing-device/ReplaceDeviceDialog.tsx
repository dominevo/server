import type { JSX } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { DeviceValuePicker } from '../device-value-picker/DeviceValuePicker'
import { ItemFormDialog } from '../item-form-dialog'

export interface ReplaceDeviceDialogProps {
  /** The device that is gone, kept out of the choices. */
  readonly deviceId: number
  readonly onCancel: () => void
  readonly onPick: (deviceId: number) => void
}

/** The device picker in a dialog: one row picks the device that takes the place of a missing one. */
export function ReplaceDeviceDialog({
  deviceId,
  onCancel,
  onPick,
}: ReplaceDeviceDialogProps): JSX.Element {
  const t = useUiText()
  return (
    <ItemFormDialog
      open
      onClose={onCancel}
      title={t('uiLibrary.missingDevice.replaceTitle', 'Replace device #{{id}}', { id: deviceId })}
      testId="replace-device-dialog"
    >
      <DeviceValuePicker
        pick="device"
        variant="embedded"
        excludeIds={[deviceId]}
        value={null}
        onChange={(picked) => {
          if (picked !== null) onPick(picked.deviceId)
        }}
      />
    </ItemFormDialog>
  )
}
