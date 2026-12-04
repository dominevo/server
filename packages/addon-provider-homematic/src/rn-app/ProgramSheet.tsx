/**
 * ProgramSheet — create or edit the one key-event program of a HmIP button: which device, which keys
 * (short and long press, no action). The caller asks for the confirmation and writes.
 */
import React, { useMemo, useState } from 'react'
import { SelectRow } from '@dominevo/viewer-kit'
import type { CcuProgram, ProgramKey } from '../ccu/ccu-schemas.js'
import { deviceChoices, deviceAddressOf, toggleIn } from './ccu-model.js'
import { ActionButton, Block, CardRow, Muted } from './CcuUi.js'
import { CheckList } from './FormUi.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

export interface ProgramDraft {
  readonly deviceAddress: string
  readonly channelAddresses: readonly string[]
}

export function ProgramSheet({
  program,
  keys,
  onClose,
  onSave,
}: {
  readonly program: CcuProgram | null
  readonly keys: readonly ProgramKey[]
  readonly onClose: () => void
  readonly onSave: (draft: ProgramDraft) => Promise<void>
}): React.JSX.Element {
  const t = useCcuT()
  const choices = useMemo(() => deviceChoices(keys), [keys])
  const first = program?.channels[0]
  const locked = first === undefined ? '' : deviceAddressOf(first.address)
  const [deviceAddress, setDeviceAddress] = useState(
    locked !== '' ? locked : (choices[0]?.address ?? ''),
  )
  const [selected, setSelected] = useState<readonly string[]>(
    () => program?.channels.map((c) => c.address) ?? [],
  )
  const [busy, setBusy] = useState(false)
  const deviceKeys = choices.find((c) => c.address === deviceAddress)?.keys ?? []
  const picked = deviceKeys
    .filter((key) => selected.includes(key.address))
    .map((key) => key.address)
  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      await onSave({ deviceAddress, channelAddresses: picked })
    } finally {
      setBusy(false)
    }
  }
  return (
    <SheetFrame
      title={program === null ? t('programs.formTitleNew') : t('programs.formTitleEdit')}
      onClose={onClose}
      testID="ccu-program-sheet"
    >
      <Muted text={t('programs.formHint')} />
      {program === null ? (
        <SelectRow
          label={t('programs.fieldDevice')}
          value={deviceAddress}
          onChange={(next) => {
            setDeviceAddress(next)
            setSelected([])
          }}
          options={choices.map((c) => ({ value: c.address, label: c.label }))}
          last
        />
      ) : (
        <Muted text={program.name} />
      )}
      <Block title={t('programs.fieldKeys')}>
        <CardRow first>
          <Muted text={t('programs.fieldKeysHint')} />
        </CardRow>
        {deviceKeys.length === 0 ? (
          <CardRow>
            <Muted text={t('programs.noKeys')} />
          </CardRow>
        ) : (
          <CheckList
            items={deviceKeys.map((key) => ({
              id: key.address,
              label: key.name ?? key.address,
              detail: key.address,
            }))}
            selected={selected}
            onToggle={(id) => setSelected((prev) => toggleIn(prev, id))}
          />
        )}
      </Block>
      <ActionButton
        label={t('programs.save')}
        disabled={picked.length === 0 || busy || deviceAddress === ''}
        onPress={() => void save()}
      />
    </SheetFrame>
  )
}
