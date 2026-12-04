/**
 * DeleteSheet — remove a device from the CCU, optionally factory-resetting it and optionally even when
 * it does not answer; the write hook asks the final confirmation, naming the device.
 */
import React, { useState } from 'react'
import { ToggleRow } from '@dominevo/viewer-kit'
import { OkResultSchema, type CcuDeviceRow } from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { useCcuWrite } from './ccu-api.js'
import { ActionButton, Block, Muted, CardRow } from './CcuUi.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

export function DeleteSheet({
  trpc,
  integrationId,
  device,
  onClose,
  onDeleted,
}: {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly device: CcuDeviceRow
  readonly onClose: () => void
  readonly onDeleted: () => void
}): React.JSX.Element {
  const t = useCcuT()
  const write = useCcuWrite(trpc)
  const [reset, setReset] = useState(false)
  const [force, setForce] = useState(false)
  const [busy, setBusy] = useState(false)
  const name = device.name ?? device.address

  const run = async (): Promise<void> => {
    setBusy(true)
    try {
      const done = await write({
        action: 'deleteCcuDevice',
        input: { integrationId, address: device.address, reset, force },
        schema: OkResultSchema,
        title: t('devices.deleteTitle'),
        message: t(reset ? 'devices.deleteMessageReset' : 'devices.deleteMessage', { name }),
        confirmLabel: t('devices.deleteConfirm'),
        destructive: true,
      })
      if (done !== null) onDeleted()
    } finally {
      setBusy(false)
    }
  }

  return (
    <SheetFrame
      title={t('devices.deleteDialogTitle', { name })}
      onClose={onClose}
      testID="ccu-delete-sheet"
    >
      <Block title={t('devices.deleteResetLabel')}>
        <CardRow first>
          <Muted text={t('devices.deleteResetHint')} />
        </CardRow>
        <ToggleRow
          label={t('devices.deleteResetOption')}
          value={reset}
          onValueChange={setReset}
          last
        />
      </Block>
      <Block title={t('devices.deleteForceLabel')}>
        <CardRow first>
          <Muted text={t('devices.deleteForceHint')} />
        </CardRow>
        <ToggleRow
          label={t('devices.deleteForceOption')}
          value={force}
          onValueChange={setForce}
          last
        />
      </Block>
      <ActionButton
        label={t('devices.deleteContinue')}
        tone="danger"
        icon="trash"
        disabled={busy}
        onPress={() => void run()}
      />
    </SheetFrame>
  )
}
