/** One command to the hub: sent now or not at all, and what came of it. It is never sent twice. */
import { type DeviceTile, deviceTilesCapability, type Locale } from '@dominevo/types'
import type { KitCapClient } from '@dominevo/viewer-kit'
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
  | { readonly kind: 'unknown' }

/** An error that does not say the device did nothing. */
const NOT_PROOF = new Set(['TIMEOUT', 'INTERNAL_SERVER_ERROR'])

const readOf = (error: unknown, key: 'failure' | 'code'): unknown =>
  typeof error === 'object' && error !== null ? Reflect.get(error, key) : undefined

function failed(error: unknown): Sent {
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
    return failed(error)
  }
}
