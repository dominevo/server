/** What the hub offers on a device, under its name: its main button and its rows. */
import type { DetailControl, DeviceDetail, DeviceTile, TileRowAction } from '@dominevo/types'
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Text, View } from 'react-native'
import { askOfAction } from '../../dashboards/model/detail-asks'
import { localNumbers } from '../../dashboards/model/tenths'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { mainAction } from '../../dashboards/model/tile-controls'
import { onlyLooked } from '../commands/offered'
import { Button } from '../kit-parts'
import { PowerKey } from './PowerKey'
import type { ControlsContext } from './SheetControls'
import { SheetRow } from './SheetRow'

type ActionControl = Extract<DetailControl, { readonly kind: 'action' }>

interface BodyProps {
  readonly detail: DeviceDetail
  readonly context: ControlsContext
}

/** A power is a round button by the name, as a switch is; anything else is a wide button. */
const isPower = (main: TileRowAction): boolean =>
  main.command.via === 'run' &&
  (main.command.action === 'turnOn' || main.command.action === 'turnOff')

/**
 * The control that offers the main button's words: it is drawn as that button, not twice. One of a
 * set, as a cover's three or a player's three, stays in its row.
 */
function offeredMain(detail: DeviceDetail, main: TileRowAction | null): ActionControl | undefined {
  return detail.rows
    .flatMap((row) => row.controls)
    .find(
      (one): one is ActionControl => one.kind === 'action' && one.label.text === main?.label.text,
    )
}

const askOfMain = (
  main: TileRowAction,
  offered: ActionControl | undefined,
  tile: DeviceTile,
): TileAsk => {
  const { command, label, confirm, needsInput } = main
  if (!offered) return { command, label: label.text, confirm, needsInput }
  const control = { via: 'control', control: offered.id } as const
  return { command: control, label: label.text, confirm: askOfAction(tile, offered) }
}

export function SheetBody({ detail, context }: BodyProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  const quiet = {
    color: colors.foregroundMuted,
    fontSize: typography.size.sm,
    textAlign: 'center',
  } as const
  const looked = onlyLooked(context.tile)
  const main = looked ? null : mainAction(context.tile)
  const offered = offeredMain(detail, main)
  const inSet = detail.rows.some(
    ({ controls }) =>
      controls.some((one) => one.id === offered?.id) &&
      controls.filter((one) => one.kind === 'action').length > 1,
  )
  const written = (one: string): string => localNumbers(one, context.language)
  const readings = [
    ...detail.facts.map((one) => one.text.text),
    ...detail.badges.map((one) => one.label.text),
  ]
    .filter((one) => one !== context.tile.value?.text)
    .map(written)
  const tall =
    context.tile.kind === 'light'
      ? detail.rows.flatMap((row) => row.controls).find((one) => one.kind === 'slider')?.id
      : undefined
  return (
    <>
      {main && !isPower(main) && !inSet ? (
        <Button
          label={main.label.text}
          kind="primary"
          size="lg"
          disabled={context.disabled}
          onPress={() => context.ask(askOfMain(main, offered, context.tile))}
        />
      ) : null}
      {readings.length === 0 ? null : <Text style={quiet}>{readings.join(' · ')}</Text>}
      {detail.rows.map((row) => {
        const said = [row.label?.text, row.status?.text, ...row.pills.map((one) => one.text.text)]
        const heading = written(said.filter(Boolean).join(' · '))
        const controls = looked ? [] : row.controls.filter((one) => inSet || one.id !== offered?.id)
        return (
          <View key={row.id} style={{ gap: spacing.sm }}>
            {heading === '' ? null : <Text style={quiet}>{heading}</Text>}
            <SheetRow controls={controls} tall={tall} status={row.status} context={context} />
          </View>
        )
      })}
    </>
  )
}

/** The power of the device, by its name. */
export function PowerButton({ detail, context }: BodyProps): ReactElement | null {
  const main = onlyLooked(context.tile) ? null : mainAction(context.tile)
  if (!main || !isPower(main)) return null
  const offered = offeredMain(detail, main)
  return (
    <PowerKey
      label={main.label.text}
      lit={context.tile.lit === true}
      disabled={context.disabled}
      onPress={() => context.ask(askOfMain(main, offered, context.tile))}
    />
  )
}
