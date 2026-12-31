/** One command to the hub: sent now or not at all, and what came of it. It is never sent twice. */
import {
  ALARM_CHANGED_MEANWHILE_CODE,
  ALARM_OPEN_DEVICES_CODE,
  ALARM_OUTSIDE_SCHEDULE_CODE,
  type DeviceTile,
  deviceTilesCapability,
  type Locale,
} from '@dominevo/types'
import type { KitCapClient } from '@dominevo/viewer-kit'
import { type Mode, OFF } from '../../dashboards/model/alarm-modes'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { commandInput, REFUSAL_KEY } from '../../dashboards/model/tile-command'

/** How long an answer is waited for before nobody can say what happened. */
export const COMMAND_DEADLINE_MS = 10_000

export type Sent =
  | { readonly kind: 'ran'; readonly tile: DeviceTile | null; readonly pending: boolean }
  /** It never reached the hub. */
  | { readonly kind: 'not-sent' }
  /** The hub said no; `reason` is a key under `dashboardsApp.command`. */
  | { readonly kind: 'refused'; readonly reason: string }
  /** It may have run. */
  | { readonly kind: 'unknown'; readonly reason?: string }

/** An error that does not say the device did nothing. */
const NOT_PROOF = new Set(['TIMEOUT', 'INTERNAL_SERVER_ERROR'])

/** One field of an error: never its message, which may repeat what was sent. */
const readOf = (error: unknown, key: string): unknown =>
  typeof error === 'object' && error !== null ? Reflect.get(error, key) : undefined

export function failedSend(error: unknown): Sent {
  const failure = readOf(error, 'failure')
  if (failure === 'not-sent') return { kind: 'not-sent' }
  const code = readOf(error, 'code')
  if (failure !== 'refused' || (typeof code === 'string' && NOT_PROOF.has(code))) {
    return { kind: 'unknown' }
  }
  const reason = code === 'FORBIDDEN' ? 'refused.noAccess' : 'commandFailed'
  return { kind: 'refused', reason }
}

export interface Sending {
  readonly client: KitCapClient
  readonly locale: Locale
  /** Takes back a command that has not left yet. */
  readonly signal: AbortSignal
}

export async function send(
  { client, locale, signal }: Sending,
  tile: DeviceTile,
  ask: TileAsk,
): Promise<Sent> {
  const { method, input } = commandInput(tile, ask, locale)
  try {
    const answer = await client.mutate('deviceTiles', method, input, {
      signal,
      deadlineMs: COMMAND_DEADLINE_MS,
    })
    const parsed = deviceTilesCapability.methods[method].output.safeParse(answer)
    if (!parsed.success) return { kind: 'unknown' }
    const result = parsed.data
    if (result.status === 'refused') return { kind: 'refused', reason: REFUSAL_KEY[result.reason] }
    return { kind: 'ran', tile: result.tile ?? null, pending: result.pending === true }
  } catch (error) {
    return failedSend(error)
  }
}

/** The panel's own codes: each says that nothing was armed, whatever the error is filed under. */
const NOTHING_ARMED: ReadonlyMap<unknown, string> = new Map([
  [ALARM_OPEN_DEVICES_CODE, 'refused.openDevices'],
  [ALARM_OUTSIDE_SCHEDULE_CODE, 'refused.outsideSchedule'],
  [ALARM_CHANGED_MEANWHILE_CODE, 'refused.changedMeanwhile'],
])

/** Why a call found nobody to take it. */
const UNREACHED: ReadonlySet<unknown> = new Set(['no-provider', 'node-offline'])

function alarmFailed(error: unknown, withCode: boolean): Sent {
  const failure = readOf(error, 'failure')
  if (failure === 'refused') {
    const data = readOf(error, 'data')
    const known = NOTHING_ARMED.get(readOf(readOf(data, 'i18n'), 'code'))
    if (known !== undefined) return { kind: 'refused', reason: known }
    if (UNREACHED.has(readOf(data, 'capRouteReason'))) {
      return { kind: 'refused', reason: 'refused.unreachable' }
    }
  }
  const sent = failedSend(error)
  // A panel has no code of its own for a wrong code: the words ask to look at it, in both cases.
  if (!withCode) return sent
  if (sent.kind === 'unknown') return { kind: 'unknown', reason: 'outcomeUnknownCode' }
  return sent.kind === 'refused' && sent.reason === 'commandFailed'
    ? { kind: 'refused', reason: 'refused.alarmCode' }
    : sent
}

export interface AlarmOrder {
  readonly mode: Mode
  /** What will be done, in words. */
  readonly label: string
}

/**
 * One arm or disarm, to the panel itself: the commands of a tile carry no code. The code is an
 * argument of this call and is kept nowhere. The panel answers nothing: what it did is read.
 */
export async function sendAlarm(
  { client, signal }: Sending,
  deviceId: number,
  { mode }: AlarmOrder,
  code: string | null,
): Promise<Sent> {
  const input = { deviceId, ...(code !== null && { code }) }
  const options = { signal, deadlineMs: COMMAND_DEADLINE_MS }
  try {
    if (mode === OFF) await client.mutate('alarmPanel', 'disarm', input, options)
    else await client.mutate('alarmPanel', 'arm', { ...input, mode }, options)
    return { kind: 'ran', tile: null, pending: true }
  } catch (error) {
    return alarmFailed(error, code !== null)
  }
}
