/** The controls of one row: its buttons side by side, its bars and choices each on their own line. */
import {
  type DetailControl,
  lightPresetRgb,
  lightPresetShown,
  type TileText,
} from '@dominevo/types'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { View } from 'react-native'
import { askOfAction } from '../../dashboards/model/detail-asks'
import { ColorDot } from './ColorDot'
import { type ControlsContext, SheetControl } from './SheetControls'

const isButton = ({ kind }: DetailControl): boolean => kind === 'action' || kind === 'toggle'

interface SheetRowProps {
  readonly controls: readonly DetailControl[]
  /** The control drawn tall, where the row has it. */
  readonly tall: string | undefined
  /** What the hub says the row is in. */
  readonly status: TileText | null
  readonly context: ControlsContext
}

/** A colour or a white of a light: drawn as itself. */
function dotOf(
  control: DetailControl,
  status: TileText | null,
  context: ControlsContext,
): ReactElement | null {
  if (control.kind !== 'action') return null
  const rgb = lightPresetRgb(control.id)
  if (!rgb) return null
  const { id, label } = control
  return (
    <ColorDot
      key={id}
      rgb={rgb}
      label={label.text}
      selected={status !== null && lightPresetShown(status, id)}
      disabled={context.disabled}
      onPress={() =>
        context.ask({
          command: { via: 'control', control: id },
          label: label.text,
          confirm: askOfAction(context.tile, control),
        })
      }
    />
  )
}

export function SheetRow({ controls, tall, status, context }: SheetRowProps): ReactElement {
  const { spacing } = useKitTheme()
  const isDot = (one: DetailControl): boolean =>
    one.kind === 'action' && lightPresetRgb(one.id) !== null
  const dots = controls.filter(isDot)
  const buttons = controls.filter((one) => isButton(one) && !isDot(one))
  const draw = (control: DetailControl): ReactElement => (
    <SheetControl key={control.id} control={control} tall={control.id === tall} {...context} />
  )
  const line = {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
  } as const
  return (
    <>
      {dots.length === 0 ? null : (
        <View style={line}>{dots.map((one) => dotOf(one, status, context))}</View>
      )}
      {buttons.length === 0 ? null : <View style={line}>{buttons.map(draw)}</View>}
      {controls.filter((one) => !isButton(one)).map(draw)}
    </>
  )
}
