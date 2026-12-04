/**
 * RenameSheet — rename a CCU device (optionally every channel to `<name>:<index>`), or one channel at a
 * time; each rename asks first (the write hook).
 */
import React, { useState } from 'react'
import { StyleSheet, Text, TextInput } from 'react-native'
import { ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  DeviceRenameResultSchema,
  NamedObjectSchema,
  type CcuChannelRow,
  type CcuDeviceRow,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuWrite } from './ccu-api.js'
import { ActionButton, Block, CardRow } from './CcuUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './ccu-tokens.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

function NameInput({
  value,
  onChangeText,
  label,
  placeholder,
}: {
  readonly value: string
  readonly onChangeText: (text: string) => void
  readonly label: string
  readonly placeholder?: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <TextInput
      style={[
        styles.input,
        {
          color: colors.foreground,
          backgroundColor: colors.background,
          borderColor: colors.border,
        },
      ]}
      value={value}
      onChangeText={onChangeText}
      accessibilityLabel={label}
      placeholder={placeholder ?? label}
      placeholderTextColor={colors.foregroundSubtle}
      autoCorrect={false}
    />
  )
}

function ChannelRow({
  channel,
  first,
  onRename,
}: {
  readonly channel: CcuChannelRow
  readonly first: boolean
  readonly onRename: (channel: CcuChannelRow, name: string) => Promise<void>
}): React.JSX.Element {
  const t = useCcuT()
  const { colors } = useKitTheme()
  const [name, setName] = useState(channel.name ?? '')
  const [busy, setBusy] = useState(false)
  const changed = name.trim() !== '' && name.trim() !== (channel.name ?? '')
  const run = async (): Promise<void> => {
    setBusy(true)
    try {
      await onRename(channel, name)
    } finally {
      setBusy(false)
    }
  }
  return (
    <CardRow first={first}>
      <Text style={[styles.index, { color: colors.foregroundSubtle }]}>:{channel.index}</Text>
      <NameInput
        value={name}
        onChangeText={setName}
        label={t('rename.channelName', { index: channel.index })}
        placeholder={channel.type ?? ''}
      />
      <ActionButton
        label={t('rename.channelSave')}
        disabled={!changed || busy}
        onPress={() => void run()}
      />
    </CardRow>
  )
}

export interface RenameSheetProps {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly device: CcuDeviceRow
  readonly onClose: () => void
  /** A rename changed what the device list shows. */
  readonly onChanged: () => void
}

export function RenameSheet({
  trpc,
  integrationId,
  device,
  onClose,
  onChanged,
}: RenameSheetProps): React.JSX.Element {
  const t = useCcuT()
  const write = useCcuWrite(trpc)
  const [name, setName] = useState(device.name ?? '')
  const [renameChannels, setRenameChannels] = useState(false)
  const [busy, setBusy] = useState(false)

  const renameDevice = async (): Promise<void> => {
    setBusy(true)
    try {
      const done = await write({
        action: 'renameCcuDevice',
        input: { integrationId, address: device.address, name, renameChannels },
        schema: DeviceRenameResultSchema,
        title: t('rename.deviceTitle'),
        message: t(renameChannels ? 'rename.deviceMessageChannels' : 'rename.deviceMessage', {
          from: device.name ?? device.address,
          to: name.trim(),
        }),
        confirmLabel: t('rename.deviceConfirm'),
      })
      if (done !== null) {
        onChanged()
        onClose()
      }
    } finally {
      setBusy(false)
    }
  }

  const renameChannel = async (channel: CcuChannelRow, next: string): Promise<void> => {
    const done = await write({
      action: 'renameCcuChannel',
      input: { integrationId, address: channel.address, name: next },
      schema: NamedObjectSchema,
      title: t('rename.channelTitle'),
      message: t('rename.channelMessage', {
        from: channel.name ?? channel.address,
        to: next.trim(),
      }),
      confirmLabel: t('rename.channelConfirm'),
    })
    if (done !== null) onChanged()
  }

  return (
    <SheetFrame
      title={t('rename.title', { name: device.name ?? device.address })}
      onClose={onClose}
      testID="ccu-rename-sheet"
    >
      <Block title={t('rename.deviceName')}>
        <CardRow first>
          <NameInput value={name} onChangeText={setName} label={t('rename.deviceName')} />
        </CardRow>
        <ToggleRow
          label={t('rename.renameChannels')}
          value={renameChannels}
          onValueChange={setRenameChannels}
          last
        />
      </Block>
      <ActionButton
        label={t('rename.deviceSave')}
        tone="primary"
        disabled={name.trim() === '' || busy}
        onPress={() => void renameDevice()}
      />
      {device.channels.length > 0 ? (
        <Block title={t('rename.channels')}>
          {device.channels.map((channel, index) => (
            <ChannelRow
              key={channel.address}
              channel={channel}
              first={index === 0}
              onRename={renameChannel}
            />
          ))}
        </Block>
      ) : null}
    </SheetFrame>
  )
}

const styles = StyleSheet.create({
  input: {
    minHeight: 40,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: TYPOGRAPHY.size.md,
  },
  index: { fontSize: TYPOGRAPHY.size.sm },
})
