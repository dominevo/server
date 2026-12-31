/** The controls of one row: its buttons side by side, its bars and choices each on their own line. */
import type { DetailControl } from '@dominevo/types'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { View } from 'react-native'
import { type ControlsContext, SheetControl } from './SheetControls'

const isButton = ({ kind }: DetailControl): boolean => kind === 'action' || kind === 'toggle'

interface SheetRowProps {
  readonly controls: readonly DetailControl[]
  /** The control drawn tall, where the row has it. */
  readonly tall: string | undefined
  readonly context: ControlsContext
}

export function SheetRow({ controls, tall, context }: SheetRowProps): ReactElement {
  const { spacing } = useKitTheme()
  const buttons = controls.filter(isButton)
  const draw = (control: DetailControl): ReactElement => (
    <SheetControl key={control.id} control={control} tall={control.id === tall} {...context} />
  )
  return (
    <>
      {buttons.length === 0 ? null : (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: spacing.sm,
          }}
        >
          {buttons.map(draw)}
        </View>
      )}
      {controls.filter((one) => !isButton(one)).map(draw)}
    </>
  )
}
