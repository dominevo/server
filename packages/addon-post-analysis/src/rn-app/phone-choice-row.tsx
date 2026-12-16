/**
 * PhoneChoiceRow — one pick among a few named values in the test panel (group, delay, ring time, simulated end).
 * Like the camera chooser it is the kit `Selector` where the viewer carries it (host API 14) and the kit's `SelectRow`
 * otherwise, chosen by the presence of the export (`kit-extras.ts`). Values are strings; the owner holds the draft.
 */
import React from 'react'
import { SelectRow } from '@dominevo/viewer-kit'
import { KitSelector } from './kit-extras.js'
import { CardRow } from './NcUi.js'

export interface PhoneChoice {
  readonly value: string
  readonly label: string
}

export interface PhoneChoiceRowProps {
  readonly label: string
  readonly choices: readonly PhoneChoice[]
  readonly value: string
  readonly onChange: (value: string) => void
  readonly testID: string
}

export function PhoneChoiceRow({
  label,
  choices,
  value,
  onChange,
  testID,
}: PhoneChoiceRowProps): React.JSX.Element {
  if (KitSelector !== undefined) {
    return (
      <CardRow>
        <KitSelector
          kind="single"
          label={label}
          options={[...choices]}
          value={value}
          onChange={onChange}
          testID={testID}
        />
      </CardRow>
    )
  }
  return (
    <SelectRow<string> label={label} value={value} onChange={onChange} options={[...choices]} />
  )
}
