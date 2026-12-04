/**
 * SetValueSheet — type one VALUES parameter's new value, shaped by its description (range, unit,
 * enum). The caller asks for the confirmation and writes.
 */
import React, { useState } from 'react'
import type { ConfigValue, ValueParam } from '../ccu/ccu-schemas.js'
import { asEditable, parseValueEdit } from '../ui/param-edit.js'
import { ActionButton, Block, CardRow } from './CcuUi.js'
import { ParamEditor } from './FormUi.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

export function SetValueSheet({
  param,
  channelLabel,
  onClose,
  onSet,
}: {
  readonly param: ValueParam
  readonly channelLabel: string
  readonly onClose: () => void
  readonly onSet: (value: ConfigValue) => Promise<void>
}): React.JSX.Element {
  const t = useCcuT()
  const [edit, setEdit] = useState<string | boolean | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const parsed = edit === undefined ? undefined : parseValueEdit(param, edit)
  const submit = async (): Promise<void> => {
    if (parsed === undefined) return
    setBusy(true)
    try {
      await onSet(parsed)
    } finally {
      setBusy(false)
    }
  }
  return (
    <SheetFrame
      title={t('panel.setTitle', { parameter: param.parameter, channel: channelLabel })}
      onClose={onClose}
      testID="ccu-set-value-sheet"
    >
      <Block title={param.parameter}>
        <CardRow first>
          <ParamEditor param={asEditable(param)} edit={edit} onEdit={setEdit} />
        </CardRow>
      </Block>
      <ActionButton
        label={t('panel.set')}
        disabled={parsed === undefined || busy}
        onPress={() => void submit()}
      />
    </SheetFrame>
  )
}
