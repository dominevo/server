/**
 * The body of an alarm's sheet: its modes, the one it is in marked. Choosing one always asks: with
 * the code pad where the panel wants a code, which is then the yes, else with the question of the sheet.
 */
import type { DeviceTile } from '@dominevo/types'
import { useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, useEffect, useState } from 'react'
import { View } from 'react-native'
import { MODES, type Mode, modesOf, OFF, ownAction } from '../../dashboards/model/alarm-modes'
import { drawnDevice } from '../../dashboards/model/containers'
import { modeAsk, onlyLooked } from '../commands/offered'
import { signatureOf } from '../commands/outcome'
import type { AlarmOrder } from '../commands/send'
import type { Commander } from '../commands/use-commander'
import { AlarmModeButton } from '../tiles/AlarmModeButton'
import { useWords } from '../words'
import { AlarmCodePad } from './AlarmCodePad'
import { useAlarmStatus } from './use-alarm-status'

const COLUMNS = 3

interface AlarmSheetProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly connected: boolean
  /** Nothing can be sent: the hub is away, the values are old or the panel cannot be reached. */
  readonly disabled: boolean
  readonly commander: Commander
}

interface Typing {
  readonly mode: Mode
  /** What the tile said when the pad opened: the code is the yes to that. */
  readonly signature: string
  /** A code was given to the commander, and its end is not known here yet. */
  readonly sent: boolean
}

const isMode = (id: string): id is Mode => Object.hasOwn(MODES, id)

export function AlarmSheet(props: AlarmSheetProps): ReactElement {
  const { deviceId, tile, connected, disabled, commander } = props
  const { spacing } = useKitTheme()
  const text = useWords()
  const status = useAlarmStatus(drawnDevice(tile, deviceId), tile, connected)
  const { current, shown } = modesOf(tile, status)
  const [typing, setTyping] = useState<Typing | null>(null)
  // The permission taken away closes an open pad, and its code with it.
  const looked = onlyLooked(tile)
  useEffect(() => {
    if (looked) setTyping(null)
  }, [looked])
  const said = commander.outcomes.get(deviceId)
  const outcome = said?.status
  // On its way: the panel has not answered it yet.
  const sending = outcome === 'running' && said?.answered === null
  const busy = outcome === 'running' || outcome === 'unsure'
  // The hub's own rule: a panel that does not say it takes none, takes one.
  const wantsCode =
    tile.primary?.needsInput === true || (status !== null && status.codeRequired !== false)

  // The panel was read and says neither: it may take none, so it may be asked without one.
  const mayTakeNone = status !== null && status.codeRequired === null

  // Sent: a refusal gives the pad back, any other answer closes it.
  const sent = typing?.sent === true
  useEffect(() => {
    if (!sent || sending) return
    setTyping((one) => (one && outcome === 'failed' ? { ...one, sent: false } : null))
  }, [sent, sending, outcome])

  const name = (mode: Mode): string => text(`dashboardsApp.alarm.mode.${mode}`)
  const orderOf = (mode: Mode): AlarmOrder => ({
    mode,
    label:
      mode === OFF
        ? text('dashboardsApp.alarm.disarm')
        : text('dashboardsApp.alarm.arm', { mode: name(mode) }),
  })
  const choice = (mode: Mode): (() => void) | undefined => {
    if (mode === current || disabled || busy || looked) return undefined
    if (wantsCode) return () => setTyping({ mode, signature: signatureOf(tile), sent: false })
    if (ownAction(mode, tile)) {
      const ask = modeAsk(tile, mode)
      return ask ? () => commander.ask(deviceId, ask) : undefined
    }
    // No command of the tile goes there: only what the panel says it takes is offered.
    return status ? () => commander.askAlarm(deviceId, orderOf(mode)) : undefined
  }

  if (typing) {
    const { mode, signature } = typing
    return (
      <AlarmCodePad
        key={mode}
        title={
          mode === OFF
            ? text('dashboardsApp.alarm.codeToDisarm')
            : text('dashboardsApp.alarm.codeToArm', { mode: name(mode) })
        }
        submitLabel={orderOf(mode).label}
        sending={typing.sent && sending}
        disabled={disabled || busy}
        onSubmit={(code) => {
          // A panel that changed since the pad opened is looked at again: nothing is sent.
          setTyping(signature === signatureOf(tile) ? { mode, signature, sent: true } : null)
          commander.sendCode(deviceId, orderOf(mode), code, signature)
        }}
        onCancel={() => setTyping(null)}
        onWithout={
          mayTakeNone
            ? () => {
                setTyping(null)
                commander.askAlarm(deviceId, orderOf(mode))
              }
            : undefined
        }
      />
    )
  }

  const modes = shown.filter(isMode)
  const rows = Array.from({ length: Math.ceil(modes.length / COLUMNS) }, (_, row) =>
    modes.slice(row * COLUMNS, (row + 1) * COLUMNS),
  )
  return (
    <View style={{ gap: spacing.md }}>
      {rows.map((row) => (
        <View key={row[0]} style={{ flexDirection: 'row', gap: spacing.md }}>
          {row.map((mode) => (
            <AlarmModeButton
              key={mode}
              label={name(mode)}
              spoken={name(mode)}
              current={mode === current}
              onPress={choice(mode)}
            />
          ))}
          {Array.from({ length: COLUMNS - row.length }, (_, at) => (
            <View key={at} style={{ flex: 1 }} />
          ))}
        </View>
      ))}
    </View>
  )
}
