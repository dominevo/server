// @vitest-environment node
/**
 * Every two-state reading of the catalogue as the origin of an automation (planning#1714):
 * what counts as a change, and what does not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CAP_VOCABULARY_BY_NAME } from '../../device/cap-vocabulary/index.js'
import { AutomationRecipeSchema } from '../recipe.js'
import { runAutomation } from '../run/run-automation.js'
import { RECONCILE_MS } from '../run/triggers.js'
import { FakeHost, turn } from './fake-host.js'

const ORIGIN = 7

interface Reading {
  readonly cap: string
  readonly field: string
}

const READINGS: readonly Reading[] = Object.entries(CAP_VOCABULARY_BY_NAME).flatMap(
  ([cap, entry]) =>
    (entry?.state ?? []).flatMap((s) => (s.kind === 'boolean' ? [{ cap, field: s.field }] : [])),
)

const recipeOf = ({ cap, field }: Reading, becomes: boolean) =>
  AutomationRecipeSchema.parse({
    when: { kind: 'device-becomes', deviceId: ORIGIN, cap, fieldPath: field, becomes },
    actions: [
      {
        kind: 'command',
        target: { kind: 'devices', ids: [616] },
        actionId: 'button.press',
        args: { label: 'fired' },
      },
    ],
  })

const SWITCH: Reading = { cap: 'switch', field: 'on' }
const CONTACT: Reading = { cap: 'contact', field: 'entryOpen' }

describe('a two-state reading as the origin of an automation', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }))
  afterEach(() => void vi.useRealTimers())

  async function started(reading: Reading, becomes: boolean, first: unknown) {
    const host = new FakeHost('b', 0)
    const key = `${ORIGIN}|${reading.cap}`
    const report = async (value: unknown): Promise<void> => {
      host.slices.set(key, value === undefined ? undefined : { [reading.field]: value })
      host.emit('device.state-changed', { deviceId: ORIGIN }, ORIGIN)
      await turn(1_000)
    }
    host.slices.set(key, first === undefined ? undefined : { [reading.field]: first })
    const stop = runAutomation(host.host(), recipeOf(reading, becomes))
    await turn(1_000)
    return { host, report, stop, fired: () => host.presses().length }
  }

  it.each(READINGS)('$cap.$field fires on each of its two edges, once', async (reading) => {
    for (const becomes of [true, false]) {
      const run = await started(reading, becomes, !becomes)
      expect(run.fired()).toBe(0)
      await run.report(becomes)
      expect(run.fired()).toBe(1)
      // the same report again, and the backstop read, are not a change
      await run.report(becomes)
      await turn(RECONCILE_MS * 2)
      expect(run.fired()).toBe(1)
      run.stop()
    }
  })

  it('the first reading after a start is not a change, whatever it is', async () => {
    const run = await started(CONTACT, true, true)
    await turn(RECONCILE_MS * 2)
    expect(run.fired()).toBe(0)
    run.stop()
  })

  it('a device that does not answer, then answers the same, did not change', async () => {
    const run = await started(CONTACT, true, true)
    await run.report(undefined)
    await run.report(true)
    expect(run.fired()).toBe(0)
    run.stop()
  })

  it('a state that is not known is no state: on, not known, on is not turning on', async () => {
    const run = await started(SWITCH, true, true)
    await run.report(null)
    await run.report(true)
    expect(run.fired()).toBe(0)
    run.stop()
  })

  it('a state first known after the start is the first reading, not a change', async () => {
    const run = await started(SWITCH, true, null)
    await run.report(true)
    expect(run.fired()).toBe(0)
    await run.report(false)
    await run.report(true)
    expect(run.fired()).toBe(1)
    run.stop()
  })

  it('a change that went by while the state was not known is still seen', async () => {
    const run = await started(SWITCH, false, true)
    await run.report(null)
    await run.report(false)
    expect(run.fired()).toBe(1)
    run.stop()
  })

  it('reads what the device reported, never a command still on its way', async () => {
    const run = await started(SWITCH, true, false)
    await run.report(true)
    const reads = run.host.inputsOf('deviceState.getCapSlice')
    expect(reads.length).toBeGreaterThan(1)
    for (const read of reads) expect(read).toMatchObject({ confirmed: true })
    run.stop()
  })
})
