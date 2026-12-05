/**
 * FoundDeviceCard — a device that appeared on the CCU while pairing: its picture, type and address,
 * and a name to give it. Save renames the device and every channel to `<name>:<index>`, so the person
 * names a new device once, where they just paired it.
 */
import React, { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { DataListRow, useKitTheme } from '@dominevo/viewer-kit'
import { DeviceRenameResultSchema, type CcuDeviceRow } from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuWrite } from './ccu-api.js'
import { pairingRenameInput, renameReady } from './ccu-model.js'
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
  readonly onRenamed: () => void
}

export function FoundDeviceCard({
  trpc,
  integrationId,
  device,
  onRenamed,
}: FoundDeviceCardProps): React.JSX.Element {
  const t = useCcuT()
  const { colors } = useKitTheme()
  const write = useCcuWrite(trpc)
  const thumbnailFor = useThumbnail()
  const [name, setName] = useState(device.name ?? '')
  const [busy, setBusy] = useState(false)
  const current = device.name ?? ''

  // save-discard: a one-shot Save on a device that was just paired, not a settings draft
  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const done = await write({
        action: 'renameCcuDevice',
        input: pairingRenameInput(integrationId, device.address, name),
        schema: DeviceRenameResultSchema,
        title: t('rename.deviceTitle'),
        message: t('rename.deviceMessageChannels', {
          from: device.name ?? device.address,
          to: name.trim(),
        }),
        confirmLabel: t('rename.deviceConfirm'),
      })
      if (done !== null) onRenamed()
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
        label={t('app.found.save')}
        tone="primary"
        disabled={busy || !renameReady(name, current)}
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
