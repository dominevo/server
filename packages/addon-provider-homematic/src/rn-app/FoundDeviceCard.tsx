/**
 * FoundDeviceCard — a device that appeared on the CCU while pairing: its picture, type and address,
 * and a name to give it. Save renames the device and every channel to `<name>:<index>` when the name
 * changed, then takes the device out of the CCU inbox (what "Done" does on the CCU), behind one
 * confirmation; a device whose name is already right is only confirmed out of the inbox.
 */
import React, { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { DataListRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  ConfirmInboxResultSchema,
  DeviceRenameResultSchema,
  type CcuDeviceRow,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuWriteSequence } from './ccu-api.js'
import { confirmInboxInput, foundSaveAction, pairingRenameInput } from './ccu-model.js'
import { glyphOf } from './ccu-table.js'
import { ActionButton, Muted, Primary } from './CcuUi.js'
import { HAS_DATA_LIST } from './DeviceTable.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './ccu-tokens.js'
import { useThumbnail } from './use-thumbnail.js'
import { useCcuT } from './use-ccu-t.js'

export interface FoundDeviceCardProps {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly device: CcuDeviceRow
  /** A save ran at least one step; `confirmed` says the device left the CCU inbox. */
  readonly onSaved: (result: {
    readonly address: string
    readonly name: string
    readonly confirmed: boolean
    /** Every step ran; a partial save (renamed, confirm failed) is not announced as done. */
    readonly complete: boolean
  }) => void
}

export function FoundDeviceCard({
  trpc,
  integrationId,
  device,
  onSaved,
}: FoundDeviceCardProps): React.JSX.Element {
  const t = useCcuT()
  const { colors } = useKitTheme()
  const writeSequence = useCcuWriteSequence(trpc)
  const thumbnailFor = useThumbnail()
  const [name, setName] = useState(device.name ?? '')
  const [busy, setBusy] = useState(false)
  const current = device.name ?? ''

  const saveAction = foundSaveAction(name, current, device.inbox)
  const label = device.name ?? device.address

  // save-discard: a one-shot Save on a device that was just paired, not a settings draft
  const save = async (): Promise<void> => {
    if (saveAction === null) return
    const renames = saveAction === 'rename'
    const confirms = device.inbox === true
    const steps = [
      ...(renames
        ? [
            {
              action: 'renameCcuDevice',
              input: pairingRenameInput(integrationId, device.address, name),
              schema: DeviceRenameResultSchema,
            },
          ]
        : []),
      ...(confirms
        ? [
            {
              action: 'confirmCcuInboxDevice',
              input: confirmInboxInput(integrationId, device.address),
              schema: ConfirmInboxResultSchema,
            },
          ]
        : []),
    ]
    setBusy(true)
    try {
      const done = await writeSequence({
        steps,
        title: confirms ? t('inbox.confirmTitle') : t('rename.deviceTitle'),
        message:
          renames && confirms
            ? t('inbox.renameAndConfirmMessage', { from: label, to: name.trim() })
            : renames
              ? t('rename.deviceMessageChannels', { from: label, to: name.trim() })
              : t('inbox.confirmMessage', { name: label }),
        confirmLabel: confirms ? t('inbox.confirmLabel') : t('rename.deviceConfirm'),
      })
      if (done > 0) {
        onSaved({
          address: device.address,
          name: renames ? name.trim() : label,
          confirmed: confirms && done === steps.length,
          complete: done === steps.length,
        })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.card}>
      {HAS_DATA_LIST ? (
        <DataListRow
          title={device.name ?? device.address}
          subtitle={`${device.address} · ${device.type}`}
          thumbnail={thumbnailFor(device.imageRef, glyphOf(device.type))}
        />
      ) : (
        <>
          <Primary text={device.name ?? device.address} />
          <Muted text={`${device.address} · ${device.type}`} />
        </>
      )}
      <TextInput
        style={[
          styles.input,
          {
            color: colors.foreground,
            backgroundColor: colors.background,
            borderColor: colors.border,
          },
        ]}
        value={name}
        onChangeText={setName}
        editable={!busy}
        accessibilityLabel={t('app.found.name')}
        placeholder={t('app.found.name')}
        placeholderTextColor={colors.foregroundSubtle}
        autoCorrect={false}
      />
      <ActionButton
        label={t(saveAction === 'confirm' ? 'app.found.done' : 'app.found.save')}
        tone="primary"
        disabled={busy || saveAction === null}
        onPress={() => void save()}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  card: { gap: SPACING.md },
  input: {
    minHeight: 40,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: TYPOGRAPHY.size.md,
  },
})
