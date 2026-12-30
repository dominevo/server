/** The same rule in a clip: a command that the next one overtakes is not answered, and not waited for. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIP, clipRig } from './clip-hub'
import { does, faultsOfPace, GAPS_MS, ORDERS, wantedAfter } from './overtaking'
import { flush } from './view-rig'

const BEGINS_MS = 2_000
const placeOf = (at: number): number => (at + 1) * 20_000

interface Case {
  readonly way: 'stream' | 'file'
  readonly answersPosition: boolean
  readonly isPaused: boolean
}

async function faultsOf(
  { isPaused, ...hub }: Case,
  commands: (typeof ORDERS)[number],
  gapMs: number,
): Promise<readonly string[]> {
  const view = clipRig({
    hub: { ...hub, durationMs: 200_000, jumpMs: 300 },
    start: { kind: 'clip', ...CLIP, offsetMs: BEGINS_MS },
  })
  view.clips.readMs = 300
  view.session.start()
  await view.plays(800)
  if (isPaused) {
    view.session.clip.pause()
    await view.plays(200)
  }
  for (const [at, command] of commands.entries()) {
    if (at > 0) await view.plays(gapMs)
    does(view.session.clip, command, at, placeOf)
  }
  await view.plays(2_500)
  const wanted = wantedAfter(isPaused, commands)
  const before = view.offset() ?? 0
  const faults: string[] = []
  const state = view.clipStates().at(-1)
  if (state !== (wanted.isPaused ? 'paused' : 'playing')) faults.push(`is ${String(state)}`)
  await view.plays(1_000)
  const from = wanted.placeAt === null ? BEGINS_MS : placeOf(wanted.placeAt)
  // Four positions a second are told.
  const pace = faultsOfPace(wanted, from, before, view.offset() ?? 0, 290)
  faults.push(...pace)
  if (view.of('refused').length > 0) faults.push('refused')
  if (view.of('over').length > 0) faults.push(`over ${JSON.stringify(view.of('over'))}`)
  if (view.clips.dials !== 1) faults.push('opened again')
  view.session.close()
  await flush()
  vi.clearAllTimers()
  return faults.map((fault) => `${commands.join(' + ')}, ${String(gapMs)} ms: ${fault}`)
}

describe('commands sent before a picture of a clip comes', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const cases: readonly Case[] = (['stream', 'file'] as const).flatMap((way) =>
    [true, false].flatMap((answersPosition) =>
      [true, false].map((isPaused) => ({ way, answersPosition, isPaused })),
    ),
  )
  it.each(
    cases,
  )('leave it as the last says: $way, position answered: $answersPosition, paused: $isPaused', async (one) => {
    const faults: string[] = []
    for (const commands of ORDERS) {
      for (const gapMs of GAPS_MS) faults.push(...(await faultsOf(one, commands, gapMs)))
    }
    expect(faults).toEqual([])
  }, 120_000)
})
