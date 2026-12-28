/** Every mode of an alarm on its own button, with its word, at any size. */
import type { ReactNode } from 'react'
import { AlarmControl } from '../large/AlarmControl'
import type { ControlProps } from './control-props'
import { Block } from './parts'

const WIDE = 4

export function AlarmForm(control: ControlProps): ReactNode {
  const { size, name, look, problem, ...props } = control
  const pads = (
    <AlarmControl
      tile={props.tile}
      deviceId={props.deviceId}
      commands={props.commands}
      grid={size.h === 1 ? 'row' : size.w >= WIDE ? 'wide' : 'narrow'}
    />
  )
  if (size.h > 1) {
    return (
      <Block control={control} look={look}>
        <div className="min-h-0 flex-1">{pads}</div>
      </Block>
    )
  }
  return (
    <div data-look={look} className="flex h-full flex-col gap-1 bg-surface p-2">
      <p className="sr-only">{name}</p>
      <div className="min-h-0 flex-1">{pads}</div>
      {problem !== null && (
        <p role="status" className="truncate px-1 text-xs leading-4 text-danger">
          {problem}
        </p>
      )}
    </div>
  )
}
