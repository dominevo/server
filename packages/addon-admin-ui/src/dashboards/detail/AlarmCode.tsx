/**
 * An alarm that asks for a code, armed or turned off from the sheet: which mode, the code, and a key
 * that names what it does. The code lives in the pad and in the one call that sends it: the pad is
 * drawn anew after every try and whenever its key does something else, so digits typed for one command
 * never run another. Nothing here writes it anywhere.
 */
import {
  ALARM_CHANGED_MEANWHILE_CODE,
  ALARM_OPEN_DEVICES_CODE,
  ALARM_OUTSIDE_SCHEDULE_CODE,
  AlarmPanelStatusSchema,
  type DeviceTile,
} from '@dominevo/types'
import { alarmModeLabel, Button, CodePad, useTrpcClient, useUiText } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { callFailureOf } from '../data/call-failure'
import { hubCodeOf } from '../data/read-errors'
import { sendNow } from '../admin/send-now'
import { useDeviceStatus } from '../data/use-device-status'
import { MODES, type Mode, modesOf, OFF } from '../widgets/large/alarm-modes'
import type { CommandEffects } from '../widgets/use-tile-commands'
import { callProblem } from './call-problem'

/** An alarm that took the command and has not moved by then is said to be as it was. */
const CHANGE_WAIT_MS = 10_000

const REFUSED: ReadonlyMap<unknown, string> = new Map([
  [ALARM_OUTSIDE_SCHEDULE_CODE, 'dashboards.tile.refused.outsideSchedule'],
  [ALARM_CHANGED_MEANWHILE_CODE, 'dashboards.tile.refused.changedMeanwhile'],
  [ALARM_OPEN_DEVICES_CODE, 'dashboards.tile.refused.openDevices'],
])

/** A panel does not say that it was the code: what it refuses without a reason is told as that. */
function refusalOf(error: unknown, t: TFunction): string {
  const known = REFUSED.get(hubCodeOf(error))
  if (known !== undefined) return t(known)
  if (callFailureOf(error).code === 'hub-error') return t('dashboards.detail.code.refused')
  return callProblem(error, t)
}

/** The mode the main action of the tile brings to. */
function mainModeOf({ primary }: DeviceTile): Mode {
  const modes: readonly Mode[] = [OFF, 'home', 'night', 'away']
  return modes.find((mode) => MODES[mode].actions.some((one) => one === primary?.id)) ?? OFF
}

type Sending =
  | { readonly step: 'typing'; readonly problem: string | null }
  | { readonly step: 'sending' }
  /** The alarm took it: `from` is what it said before. */
  | { readonly step: 'sent'; readonly from: string }

const TYPING: Sending = { step: 'typing', problem: null }
const saidBy = ({ state, stateText }: DeviceTile): string => `${state} ${stateText.text}`

export interface AlarmCodeProps {
  readonly tile: DeviceTile
  readonly deviceId: number
  readonly effects: CommandEffects
  /** The alarm cannot be reached. */
  readonly away: boolean
  readonly onDone: () => void
}

export function AlarmCode({ tile, deviceId, effects, away, onDone }: AlarmCodeProps): ReactNode {
  const { t } = useTranslation()
  const words = useUiText()
  const client = useTrpcClient()
  const read = useDeviceStatus({
    cap: 'alarm-panel',
    deviceId,
    read: (input) => client.alarmPanel.getStatus.query(input),
    schema: AlarmPanelStatusSchema,
  })
  const { current, shown } = modesOf(tile, read.status === 'ok' ? read.data : null)
  const [chosen, choose] = useState<Mode | null>(null)
  const [tries, setTries] = useState(0)
  const [sending, setSending] = useState<Sending>(TYPING)
  const offered = shown.filter((mode) => mode !== current)
  const mode = chosen !== null && offered.includes(chosen) ? chosen : mainModeOf(tile)

  const moved = sending.step === 'sent' && sending.from !== saidBy(tile)
  useEffect(() => {
    if (moved) onDone()
  }, [moved, onDone])
  useEffect(() => {
    if (sending.step !== 'sent') return undefined
    const problem = t('dashboards.detail.code.unchanged')
    const timer = setTimeout(() => setSending({ step: 'typing', problem }), CHANGE_WAIT_MS)
    return () => clearTimeout(timer)
  }, [sending.step, t])

  const actionOf = (one: Mode): string =>
    one === OFF
      ? words('uiLibrary.deviceCard.alarm.disarm', 'Disarm')
      : `${words('uiLibrary.deviceCard.alarm.arm', 'Arm')} · ${alarmModeLabel(one, words)}`

  const send = async (code: string): Promise<void> => {
    const from = saidBy(tile)
    setSending({ step: 'sending' })
    setTries((n) => n + 1)
    try {
      await sendNow((signal) =>
        mode === OFF
          ? client.alarmPanel.disarm.mutate({ deviceId, code }, { signal })
          : client.alarmPanel.arm.mutate({ deviceId, mode, code }, { signal }),
      )
      setSending({ step: 'sent', from })
    } catch (error) {
      setSending({ step: 'typing', problem: refusalOf(error, t) })
    }
    effects.reload()
    effects.settle()
  }

  return (
    <section
      aria-label={t('dashboards.detail.code.title', { action: actionOf(mode) })}
      className="flex flex-col items-center gap-3 pb-3"
    >
      <fieldset
        disabled={away || !effects.connected || sending.step !== 'typing'}
        aria-busy={sending.step !== 'typing'}
        className="flex w-full min-w-0 flex-col items-center gap-3 disabled:opacity-60"
      >
        {offered.length > 1 && (
          <div className="flex flex-wrap justify-center gap-1.5">
            {offered.map((one) => (
              <Button
                key={one}
                type="button"
                variant={one === mode ? 'primary' : 'outline'}
                aria-pressed={one === mode}
                className="min-h-11"
                onClick={() => choose(one)}
              >
                {one === OFF ? actionOf(one) : alarmModeLabel(one, words)}
              </Button>
            ))}
          </div>
        )}
        <p className="text-base font-semibold text-foreground">
          {t('dashboards.detail.code.title', { action: actionOf(mode) })}
        </p>
        <CodePad
          key={`${tries}-${mode}`}
          testId="alarm-code"
          submitLabel={actionOf(mode)}
          onSubmit={(code) => void send(code)}
          onCancel={onDone}
        />
      </fieldset>
      {sending.step === 'typing' && sending.problem !== null && (
        <p role="alert" className="text-center text-sm text-danger">
          {sending.problem}
        </p>
      )}
      {sending.step !== 'typing' && (
        <p role="status" className="text-center text-sm text-foreground-muted">
          {t('dashboards.detail.code.sending')}
        </p>
      )}
    </section>
  )
}
