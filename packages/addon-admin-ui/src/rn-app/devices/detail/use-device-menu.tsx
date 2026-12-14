/**
 * useDeviceMenu — the device's actions, behind the toolbar's `⋯`: reboot, the linked smart switch
 * (power on / off / force restart), restart of the serving addon, enable or disable, remove. Which of
 * them a device offers is `deviceMenuItems`; each is a one-shot action, and every one that interrupts
 * something asks first, naming the device.
 */
import React from 'react'
import {
  Icon,
  useConfirm,
  useNotice,
  type KitHeaderAction,
  type KitIconComponent,
} from '@dominevo/viewer-kit'
import { useRestartAddon } from '../../system/system-api.js'
import { useAdminT } from '../../shared/use-admin-t.js'
import { useDisableDevice, useEnableDevice, useRemoveDevice } from '../devices-api.js'
import type { DeviceRow } from '../devices-schemas.js'
import { usePowerCommand, useRebootDevice } from './detail-api.js'
import { parsePowerAnswer, type PowerStatus } from './detail-schemas.js'
import { deviceMenuItems, type DeviceMenuItemId } from './device-header-model.js'

/** A catalog icon as the component a toolbar action takes. */
function toolbarIcon(name: string): KitIconComponent {
  return function ToolbarIcon({ size, color }) {
    return <Icon name={name} size={typeof size === 'number' ? size : undefined} color={color} />
  }
}

const MENU_ICONS: Readonly<Record<DeviceMenuItemId, KitIconComponent>> = {
  reboot: toolbarIcon('rotate-cw'),
  powerOn: toolbarIcon('power'),
  powerOff: toolbarIcon('power-off'),
  forceRestart: toolbarIcon('zap'),
  restartAddon: toolbarIcon('refresh-cw'),
  enable: toolbarIcon('circle-play'),
  disable: toolbarIcon('circle-pause'),
  remove: toolbarIcon('trash-2'),
}

/** The actions that ask before they run, and whether the confirmation is drawn as destructive. */
const CONFIRM_DESTRUCTIVE: Readonly<Record<DeviceMenuItemId, boolean | null>> = {
  reboot: true,
  powerOn: null,
  powerOff: true,
  forceRestart: true,
  restartAddon: true,
  enable: false,
  disable: true,
  remove: true,
}

export interface DeviceMenuInput {
  readonly device: DeviceRow
  /** `null` while the device record is unknown. */
  readonly features: readonly string[] | null
  /** `null` while the power status is unknown. */
  readonly power: PowerStatus | null
  /** What "Restart …" names (the integration, or the addon). */
  readonly restartTarget: string
  /** Called after an action was answered, to read the device again. */
  readonly onChanged: () => void
  /** Called after the hub removed the device. */
  readonly onRemoved: () => void
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function useDeviceMenu({
  device,
  features,
  power,
  restartTarget,
  onChanged,
  onRemoved,
}: DeviceMenuInput): readonly KitHeaderAction[] {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const enable = useEnableDevice()
  const disable = useDisableDevice()
  const remove = useRemoveDevice()
  const reboot = useRebootDevice()
  const powerOn = usePowerCommand('powerOn')
  const powerOff = usePowerCommand('powerOff')
  const forceRestart = usePowerCommand('forceRestart')
  const restartAddon = useRestartAddon()

  const names = {
    device: device.name,
    target: restartTarget,
    switch: power?.switchName ?? '',
  }
  const input = { deviceId: device.id }

  const send = (id: DeviceMenuItemId): Promise<unknown> => {
    switch (id) {
      case 'reboot':
        return reboot.mutateAsync(input)
      case 'powerOn':
        return powerOn.mutateAsync(input)
      case 'powerOff':
        return powerOff.mutateAsync(input)
      case 'forceRestart':
        return forceRestart.mutateAsync(input)
      case 'restartAddon':
        return restartAddon.mutateAsync({ addonId: device.addonId })
      case 'enable':
        return enable.mutateAsync(input)
      case 'disable':
        return disable.mutateAsync(input)
      case 'remove':
        return remove.mutateAsync(input)
    }
  }

  const isPowerCommand = (id: DeviceMenuItemId): boolean =>
    id === 'powerOn' || id === 'powerOff' || id === 'forceRestart'

  const run = async (id: DeviceMenuItemId): Promise<void> => {
    const destructive = CONFIRM_DESTRUCTIVE[id]
    if (destructive !== null) {
      const ok = await confirm({
        title: t(`devices.actions.${id}Title`, names),
        message: t(`devices.actions.${id}Message`, { ...names, defaultValue: '' }) || undefined,
        confirmLabel: t(`devices.actions.${id}`, names),
        destructive,
      })
      if (!ok) return
    }
    try {
      const answer = await send(id)
      // A power command the hub refused answers with its own reason instead of throwing.
      const refused = isPowerCommand(id) ? parsePowerAnswer(answer) : null
      if (refused !== null && !refused.accepted) {
        notice({
          title: t(`devices.actions.${id}Failed`, names),
          message: refused.message === '' ? undefined : refused.message,
        })
      }
    } catch (err) {
      notice({
        title: t(`devices.actions.${id}Failed`, names),
        message: messageOf(err),
      })
      onChanged()
      return
    }
    if (id === 'remove') onRemoved()
    else onChanged()
  }

  return deviceMenuItems({ features, disabled: device.disabled, power }).map((id) => ({
    id,
    icon: MENU_ICONS[id],
    label: t(`devices.actions.${id}`, names),
    overflow: true,
    onPress: () => void run(id),
  }))
}
