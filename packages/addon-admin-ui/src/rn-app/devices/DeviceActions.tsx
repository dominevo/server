/**
 * DeviceActions — enable or disable the device, and remove it. Each is a one-shot action behind a
 * confirmation that names the device. Disabling goes through the device manager, the authority that
 * owns "this device is switched off".
 */
import React from 'react'
import { MenuRow, Section, useConfirm, useNotice } from '@dominevo/viewer-kit'
import { useAdminT } from '../shared/use-admin-t.js'
import { useDisableDevice, useEnableDevice, useRemoveDevice } from './devices-api.js'
import type { DeviceRow } from './devices-schemas.js'

export interface DeviceActionsProps {
  readonly device: DeviceRow
  /** Called after enable / disable was answered, to read the list again. */
  readonly onChanged: () => void
  /** Called after the hub removed the device. */
  readonly onRemoved: () => void
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function DeviceActions({
  device,
  onChanged,
  onRemoved,
}: DeviceActionsProps): React.JSX.Element {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const enable = useEnableDevice()
  const disable = useDisableDevice()
  const remove = useRemoveDevice()
  const busy = enable.isPending || disable.isPending || remove.isPending
  const names = { device: device.name }
  const input = { deviceId: device.id }

  const onEnable = async (): Promise<void> => {
    const ok = await confirm({
      title: t('devices.actions.enableTitle', names),
      confirmLabel: t('devices.actions.enable'),
    })
    if (!ok) return
    try {
      await enable.mutateAsync(input)
    } catch (err) {
      notice({
        title: t('devices.actions.enableFailed', names),
        message: messageOf(err),
      })
    }
    onChanged()
  }

  const onDisable = async (): Promise<void> => {
    const ok = await confirm({
      title: t('devices.actions.disableTitle', names),
      message: t('devices.actions.disableMessage'),
      confirmLabel: t('devices.actions.disable'),
      destructive: true,
    })
    if (!ok) return
    try {
      await disable.mutateAsync(input)
    } catch (err) {
      notice({
        title: t('devices.actions.disableFailed', names),
        message: messageOf(err),
      })
    }
    onChanged()
  }

  const onRemove = async (): Promise<void> => {
    const ok = await confirm({
      title: t('devices.actions.removeTitle', names),
      message: t('devices.actions.removeMessage'),
      confirmLabel: t('devices.actions.remove'),
      destructive: true,
    })
    if (!ok) return
    try {
      await remove.mutateAsync(input)
    } catch (err) {
      notice({
        title: t('devices.actions.removeFailed', names),
        message: messageOf(err),
      })
      onChanged()
      return
    }
    onRemoved()
  }

  return (
    <Section title={t('devices.actions.title')}>
      {device.disabled ? (
        <MenuRow
          label={t('devices.actions.enable')}
          disabled={busy}
          onPress={() => void onEnable()}
        />
      ) : (
        <MenuRow
          label={t('devices.actions.disable')}
          disabled={busy}
          onPress={() => void onDisable()}
        />
      )}
      <MenuRow
        label={t('devices.actions.remove')}
        destructive
        disabled={busy}
        onPress={() => void onRemove()}
      />
    </Section>
  )
}
