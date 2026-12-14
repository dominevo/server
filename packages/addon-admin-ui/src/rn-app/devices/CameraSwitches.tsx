/**
 * CameraSwitches — a camera's function switches, exactly as the hub composes them: which functions
 * exist, their labels, whether each can be switched and what switching it off costs all arrive with
 * the read. A switch stores nothing here: the write goes to the authority that owns the function and
 * the hub answers with the group read again, so this screen never guesses a state.
 */
import React from 'react'
import { Section, ToggleRow, useConfirm, useNotice } from '@dominevo/viewer-kit'
import type { AdminRead } from '../shared/admin-read.js'
import { ReadGate } from '../shared/AdminUi.js'
import { useAdminT } from '../shared/use-admin-t.js'
import type { Translate } from '../i18n/index.js'
import { useSetCameraSwitch } from './devices-api.js'
import type { CameraSwitch } from './devices-schemas.js'

export interface CameraSwitchesProps {
  readonly deviceId: number
  readonly deviceName: string
  readonly switches: AdminRead<readonly CameraSwitch[]>
  /** Called after a write was answered: a switch may have moved what the device list shows. */
  readonly onChanged: () => void
}

const REASON_KEYS: Readonly<Record<string, string>> = {
  'no-provider': 'devices.switches.reasonNoProvider',
  'source-unreachable': 'devices.switches.reasonSourceUnreachable',
  'device-disabled': 'devices.switches.reasonDeviceDisabled',
}

function unavailableText(row: CameraSwitch, t: Translate): string | undefined {
  if (row.available) return undefined
  return t(REASON_KEYS[row.unavailableReason ?? ''] ?? 'devices.switches.unavailable')
}

export function CameraSwitches({
  deviceId,
  deviceName,
  switches,
  onChanged,
}: CameraSwitchesProps): React.JSX.Element {
  const t = useAdminT()
  const confirm = useConfirm()
  const notice = useNotice()
  const write = useSetCameraSwitch()

  const onToggle = async (row: CameraSwitch, enabled: boolean): Promise<void> => {
    const names = { name: row.label, device: deviceName }
    const ok = await confirm(
      enabled
        ? {
            title: t('devices.switches.onTitle', names),
            confirmLabel: t('devices.switches.turnOn'),
          }
        : {
            title: t('devices.switches.offTitle', names),
            message: row.costWhenOff === '' ? undefined : row.costWhenOff,
            confirmLabel: t('devices.switches.turnOff'),
            destructive: true,
          },
    )
    if (!ok) return
    try {
      await write.mutateAsync({ deviceId, switchId: row.id, enabled })
    } catch (err) {
      notice({
        title: t('devices.switches.failed', names),
        message: err instanceof Error ? err.message : String(err),
      })
    }
    switches.reload()
    onChanged()
  }

  return (
    <ReadGate read={switches} label={t('devices.switches.title')} compact>
      {(rows) =>
        rows.length === 0 ? null : (
          <Section title={t('devices.switches.title')}>
            {rows.map((row, index) => (
              <ToggleRow
                key={row.id}
                label={row.label}
                description={unavailableText(row, t)}
                value={row.enabled}
                disabled={!row.available || write.isPending}
                haptic="action"
                last={index === rows.length - 1}
                // save-discard: a camera function switch is an instant control by design: it writes
                // the authority that owns the function, behind a confirmation, and holds no draft.
                onValueChange={(next) => void onToggle(row, next)}
              />
            ))}
          </Section>
        )
      }
    </ReadGate>
  )
}
