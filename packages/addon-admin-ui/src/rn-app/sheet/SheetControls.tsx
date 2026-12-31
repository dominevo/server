/** The controls the hub offers on a device, drawn from its detail: nothing here knows a device type. */
import type { DetailControl, DeviceTile } from '@dominevo/types'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Text, View } from 'react-native'
import { askOfAction, askOfToggle, movesByNumber } from '../../dashboards/model/detail-asks'
import { withUnit } from '../../dashboards/model/tenths'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { Button } from '../kit-parts'
import { useWords } from '../words'
import { SheetLevel } from './SheetLevel'

export interface ControlsContext {
  readonly tile: DeviceTile
  readonly language: string
  readonly disabled: boolean
  readonly waiting: boolean
  readonly ask: (ask: TileAsk) => void
}

interface SheetControlProps extends ControlsContext {
  readonly control: DetailControl
  /** The brightness of a light, drawn tall. */
  readonly tall: boolean
}

export function SheetControl(props: SheetControlProps): ReactElement | null {
  const { control, tile, language, disabled, waiting, ask, tall } = props
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const command = { via: 'control', control: control.id } as const
  const label = control.label.text
  const said = {
    color: colors.foreground,
    fontSize: typography.size.md,
    textAlign: 'center',
  } as const
  switch (control.kind) {
    case 'action':
      return (
        <Button
          label={label}
          kind={control.emphasis === 'primary' ? 'primary' : 'secondary'}
          disabled={disabled}
          onPress={() => ask({ command, label, confirm: askOfAction(tile, control) })}
        />
      )
    case 'toggle': {
      const value = control.on === true ? 'off' : 'on'
      const state =
        control.on === null ? '—' : text(`dashboardsApp.sheet.${control.on ? 'on' : 'off'}`)
      return (
        <Button
          label={`${label}: ${state}`}
          kind={control.on === true ? 'primary' : 'secondary'}
          disabled={disabled}
          onPress={() =>
            ask({
              command,
              label,
              value,
              confirm: value === 'on' ? askOfToggle(tile, control) : null,
            })
          }
        />
      )
    }
    case 'slider': {
      const words = (value: number | null): string => withUnit(value, control.unit, language)
      // The position of a way in is only shown: it opens and closes with its own question.
      if (!movesByNumber(tile))
        return <Text style={said}>{`${label}: ${words(control.value)}`}</Text>
      return (
        <SheetLevel
          label={label}
          value={control.value}
          min={control.min}
          max={control.max}
          step={control.step}
          tall={tall}
          disabled={disabled}
          waiting={waiting}
          words={words}
          onSet={(value) => ask({ command, label, value })}
        />
      )
    }
    case 'picker':
      return (
        <View style={{ alignSelf: 'stretch', alignItems: 'center', gap: spacing.sm }}>
          <Text style={said}>{label}</Text>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: spacing.sm,
            }}
          >
            {control.options.map((option) => (
              <Button
                key={option.value}
                label={option.label.text}
                kind={option.value === control.current ? 'primary' : 'secondary'}
                disabled={disabled}
                onPress={() => ask({ command, label, value: option.value })}
              />
            ))}
          </View>
        </View>
      )
    // What is typed stays on the web page: the value is shown.
    case 'number':
    case 'text':
      return <Text style={said}>{`${label}: ${control.value ?? '—'}`}</Text>
  }
}
