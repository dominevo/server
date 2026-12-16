/**
 * PhoneCameraChooser — the camera the test push renders from. On a viewer that carries the kit
 * `Selector` (host API 14) it is that selector (a sheet on a phone, searchable from 8 cameras up);
 * on an older viewer it is the kit's `SelectRow`. Chosen by the presence of the export
 * (`kit-extras.ts`), never by a version number. No hooks: the owner holds the draft.
 */
import React from 'react'
import { SelectRow } from '@dominevo/viewer-kit'
import { KitSelector } from './kit-extras.js'
import { CardRow } from './NcUi.js'

/** The "no camera" choice's value. */
export const NO_CAMERA = 0

export interface PhoneCameraChoice {
  readonly value: number
  readonly label: string
}

export interface PhoneCameraChooserProps {
  readonly label: string
  readonly choices: readonly PhoneCameraChoice[]
  readonly cameraId: number | null
  readonly onChange: (cameraId: number | null) => void
}

export function PhoneCameraChooser({ label, choices, cameraId, onChange }: PhoneCameraChooserProps): React.JSX.Element {
  if (KitSelector !== undefined) {
    return (
      <CardRow>
        <KitSelector
          kind="single"
          label={label}
          options={choices.map((choice) => ({ value: String(choice.value), label: choice.label }))}
          value={String(cameraId ?? NO_CAMERA)}
          onChange={(id) => onChange(Number(id) === NO_CAMERA ? null : Number(id))}
          testID="phone-test-camera"
        />
      </CardRow>
    )
  }
  return (
    <SelectRow<number>
      label={label}
      value={cameraId ?? NO_CAMERA}
      onChange={(id) => onChange(id === NO_CAMERA ? null : id)}
      options={[...choices]}
    />
  )
}
