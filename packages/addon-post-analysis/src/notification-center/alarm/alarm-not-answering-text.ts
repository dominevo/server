/**
 * The words for the devices that do not answer (D1311), said beside what is open. Worded at
 * delivery, in the reader's language, from the facts frozen on the row. They are a part of their
 * own around the body, not a variant of it: a body the operator worded says them too.
 */
import type { NcSystemEventKind } from '@dominevo/types'
import { ncClockText } from '../clock-text.js'
import { localizedSensorState } from '../sensor-state-label.js'
import type { NcTextCatalog } from '../text-catalog.js'
import { ncDayText, ncOnDayText, type NcWhenInput } from '../when-text.js'
import type { NcAlarmSilentDevice } from './alarm-not-answering.js'

export interface NcNotAnsweringTextInput {
  readonly texts: NcTextCatalog
  readonly body: string
  readonly kind: NcSystemEventKind
  readonly devices: readonly NcAlarmSilentDevice[] | undefined
  /** When the alarm said it: "today" and "yesterday" are of that day. */
  readonly atMs: number
  readonly timeZone?: string | undefined
}

/** The last state in words; empty when it is not known, or has no word in this catalog. */
function stateWord(texts: NcTextCatalog, { state }: NcAlarmSilentDevice): string {
  if (state === null) return ''
  return localizedSensorState(texts, state, undefined) || localizedSensorState(texts, state, 'lock')
}

function isSameDay(when: NcWhenInput): boolean {
  return ncDayText(when) === when.texts.text({ key: 'summary.when.today' })
}

function line(input: NcNotAnsweringTextInput, device: NcAlarmSilentDevice): string {
  const { texts, atMs, timeZone } = input
  const { name, lastSeenAt } = device
  const state = stateWord(texts, device)
  if (state === '') return texts.text({ key: 'alarm.notAnswering.noState', vars: { name } })
  if (lastSeenAt === null) {
    return texts.text({ key: 'alarm.notAnswering.noTime', vars: { name, state } })
  }
  const when: NcWhenInput = { texts, atMs: lastSeenAt, nowMs: atMs, timeZone }
  const time = ncClockText(texts.language, lastSeenAt, timeZone)
  return isSameDay(when)
    ? texts.text({ key: 'alarm.notAnswering.today', vars: { name, state, time } })
    : texts.text({
        key: 'alarm.notAnswering.day',
        vars: { name, state, day: ncOnDayText(when), time },
      })
}

/**
 * The body with them: before what the arm skips and watches, and after what refused it, where
 * "Arm anyway" is about the open ones.
 */
export function withNotAnswering(input: NcNotAnsweringTextInput): string {
  const { texts, body, kind, devices = [] } = input
  if (devices.length === 0) return body
  const said = [
    texts.text({ key: 'alarm.notAnswering.title' }),
    ...devices.map((device) => `• ${line(input, device)}`),
  ].join('\n')
  const parts = kind === 'alarm-arm-refused' ? [body, said] : [said, body]
  return parts.filter((part) => part.length > 0).join('\n')
}

/** The same for one drawn row, beside the name: `locked · 18:10`. */
export function notAnsweringValue(
  input: Pick<NcNotAnsweringTextInput, 'texts' | 'atMs' | 'timeZone'>,
  device: NcAlarmSilentDevice,
): string {
  const { texts, atMs, timeZone } = input
  const state = stateWord(texts, device)
  if (state === '') return texts.text({ key: 'alarm.content.reason.stateNotKnown' })
  const { lastSeenAt } = device
  if (lastSeenAt === null) return state
  const when: NcWhenInput = { texts, atMs: lastSeenAt, nowMs: atMs, timeZone }
  const time = ncClockText(texts.language, lastSeenAt, timeZone)
  return `${state} · ${isSameDay(when) ? time : `${ncDayText(when)} ${time}`}`
}
