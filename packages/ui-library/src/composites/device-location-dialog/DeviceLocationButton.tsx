/**
 * The location action of a device card: a pin button that opens {@link DeviceLocationDialog}. It
 * is drawn only for a device with a `location` binding (`useHasLocationBinding`), the one place
 * that gate lives, so every card path (the hero model and its fallback) agrees.
 */
import { MapPin } from 'lucide-react'
import { type JSX, useState } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { useDeviceManagerGetBindings } from '../../generated/system-hooks'
import { IconButton } from '../../primitives/icon-button'
import { DeviceLocationDialog } from './DeviceLocationDialog'

/** True only once the bindings ANSWERED and include `location`; unanswered reads as no. */
export function useHasLocationBinding(deviceId: number): boolean {
  const bindings = useDeviceManagerGetBindings({ deviceId })
  return bindings.data?.entries.some((e) => e.capName === 'location') === true
}

export interface DeviceLocationButtonProps {
  readonly deviceId: number
  /** Names the device in the dialog title; absent, the title is just "Location". */
  readonly deviceName?: string
}

/** The button and its dialog. Gate it with {@link useHasLocationBinding}. */
export function DeviceLocationButton({
  deviceId,
  deviceName,
}: DeviceLocationButtonProps): JSX.Element {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton
        data-testid="hero-location-button"
        aria-label={t('uiLibrary.deviceLocation.button', 'Location')}
        icon={MapPin}
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
      />
      <DeviceLocationDialog
        open={open}
        onClose={() => setOpen(false)}
        deviceId={deviceId}
        {...(deviceName === undefined ? {} : { deviceName })}
      />
    </>
  )
}
