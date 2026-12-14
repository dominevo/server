/**
 * NotificationMute — whether this device notifies at all. The state is the notification centre's own
 * mute list; a list that did not answer is "unknown" and offers no switch, never "not muted". The
 * decision and the write are the web page's model, imported as they are.
 */
import React, { useState } from 'react'
import { Icon, Section, ToggleRow, useNotice, type KitIconComponent } from '@dominevo/viewer-kit'
import {
  notificationMuteWrite,
  resolveNotificationMute,
} from '../../../components/device/device-notification-mute.js'
import { known } from '../../shared/read-model.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import { useMutedDeviceIds, useSetDeviceMuted } from './detail-api.js'

const BellOn: KitIconComponent = ({ size, color }) => (
  <Icon name="bell-ring" size={typeof size === 'number' ? size : undefined} color={color} />
)
const BellOff: KitIconComponent = ({ size, color }) => (
  <Icon name="bell-off" size={typeof size === 'number' ? size : undefined} color={color} />
)

export interface NotificationMuteProps {
  readonly deviceId: number
  readonly deviceName: string
  /** A camera's copy names its tracks and recordings. */
  readonly isCamera: boolean
}

export function NotificationMute({
  deviceId,
  deviceName,
  isCamera,
}: NotificationMuteProps): React.JSX.Element | null {
  const t = useAdminT()
  const notice = useNotice()
  const mutes = useMutedDeviceIds()
  const write = useSetDeviceMuted()
  const [pendingOn, setPendingOn] = useState<boolean | null>(null)

  // Still loading: nothing to say yet. A failed read is said, as "unknown".
  if (mutes.state.status === 'pending') return null
  const state = resolveNotificationMute({
    mutedDeviceIds: known(mutes.state),
    deviceId,
    isCamera,
    pendingOn,
  })

  const onToggle = async (): Promise<void> => {
    const input = notificationMuteWrite(state, deviceId)
    if (input === null) return
    setPendingOn(!input.muted)
    try {
      await write.mutateAsync(input)
    } catch (err) {
      notice({
        title: t('devices.mute.failed', { device: deviceName }),
        message: err instanceof Error ? err.message : String(err),
      })
    }
    setPendingOn(null)
    mutes.reload()
  }

  const description =
    state.on === null
      ? t('devices.mute.unknown')
      : state.on
        ? undefined
        : t(isCamera ? 'devices.mute.cameraCost' : 'devices.mute.deviceCost')
  return (
    <Section title={t('devices.mute.title')}>
      <ToggleRow
        label={t(state.on === false ? 'devices.mute.muted' : 'devices.mute.label')}
        description={description}
        icon={state.on === false ? BellOff : BellOn}
        value={state.on === true}
        disabled={!state.available || write.isPending}
        haptic="action"
        last
        // save-discard: the notification mute is an instant control, as on the web page: it writes
        // the notification centre's own mute list and holds no draft.
        onValueChange={() => void onToggle()}
      />
    </Section>
  )
}
