import type { JSX } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { Button } from '../../primitives/button'

export interface MissingDeviceMarkerProps {
  readonly deviceId: number
  /** Opens the picker that chooses the device to take its place. */
  readonly onReplace: () => void
  /** Takes the device out of the rule. */
  readonly onRemove: () => void
}

/**
 * "Device #N no longer exists" with Replace and Remove, drawn where a rule still
 * names a device the registry lost (a step target, a trigger, a condition). The rule is
 * kept as it is until the operator picks one of the two, so a save is never refused
 * for a device they cannot see.
 */
export function MissingDeviceMarker({
  deviceId,
  onReplace,
  onRemove,
}: MissingDeviceMarkerProps): JSX.Element {
  const t = useUiText()
  return (
    <div
      data-testid="missing-device"
      className="flex flex-wrap items-center gap-2 rounded border border-warning/40 bg-warning/10 px-2 py-1 text-xs text-warning"
    >
      <span className="min-w-0 flex-1 break-words">
        {t('uiLibrary.missingDevice.message', 'Device #{{id}} no longer exists', { id: deviceId })}
      </span>
      <Button variant="outline" size="sm" onClick={onReplace}>
        {t('uiLibrary.missingDevice.replace', 'Replace')}
      </Button>
      <Button variant="ghost" size="sm" onClick={onRemove}>
        {t('uiLibrary.missingDevice.remove', 'Remove')}
      </Button>
    </div>
  )
}
