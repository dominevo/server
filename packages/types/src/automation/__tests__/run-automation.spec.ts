// @vitest-environment node
/**
 * What `runAutomation` promises the process that hosts it (D1305): many automations in one process,
 * each on its own host, and nothing left behind by one that is stopped. How an automation behaves is
 * covered through the generated block (`generated-block.spec.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AutomationRecipe, AutomationRecipeSchema } from '../recipe.js'
import type { AutomationCodeSteps } from '../run/code-steps.js'
import { runAutomation } from '../run/run-automation.js'
import { FakeHost, turn } from './fake-host.js'

const press = (label: string) => ({
  kind: 'command' as const,
  target: { kind: 'devices' as const, ids: [616] },
  actionId: 'button.press',
  args: { label },
})

const recipeOf = (actions: readonly unknown[], when: unknown = { kind: 'manual' }) =>
  AutomationRecipeSchema.parse({ when, actions })

describe('runAutomation', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }))
  afterEach(() => void vi.useRealTimers())

  const start = (host: FakeHost, recipe: AutomationRecipe, code?: AutomationCodeSteps) =>
    runAutomation(host.host(), recipe, code)

  it('two automations of one process know nothing of each other', async () => {
    const recipe = recipeOf([press('start'), { kind: 'wait', seconds: 10 }, press('end')])
    const [a, b] = [new FakeHost('a', 1_000_000), new FakeHost('b', 9_000_000)]
    const stopA = start(a, recipe)
    const stopB = start(b, recipe)
    await turn()
    a.runByHand(true)
    await turn(1_000)
    b.runByHand(true)
    await turn(1_000)
    expect([a.presses(), b.presses()]).toEqual([['start'], ['start']])

    stopA()
    await turn(20_000)
    // the stopped one does not go on, the other one does; neither run was an overlap of the other
    expect(a.presses()).toEqual(['start'])
    expect(b.presses()).toEqual(['start', 'end'])
    expect(b.outcomes()).toEqual(['ran'])
    stopB()
  })

  it('stopping ends every timer and subscription, in the middle of a run too', async () => {
    const host = new FakeHost('a', 0)
    const when = {
      kind: 'any',
      children: [
        { kind: 'manual' },
        { kind: 'schedule', cron: '* * * * *' },
        {
          kind: 'device-is',
          deviceId: 7,
          cap: 'contact',
          fieldPath: 'open',
          operator: 'eq',
          value: true,
        },
      ],
    }
    const stop = start(host, recipeOf([{ kind: 'wait', seconds: 600 }], when))
    await turn()
    host.runByHand(false)
    await turn(1_000)
    expect(host.timers.size).toBeGreaterThan(1)
    expect(host.subscriptions.size).toBeGreaterThan(1)

    stop()
    await turn()
    expect([host.timers.size, host.subscriptions.size]).toEqual([0, 0])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a run refused by its conditions is over at once: the next trigger of that instant is no overlap', async () => {
    const host = new FakeHost('a', 0)
    const when = {
      kind: 'all',
      children: [
        { kind: 'manual' },
        {
          kind: 'device-is',
          deviceId: 7,
          cap: 'contact',
          fieldPath: 'open',
          operator: 'eq',
          value: true,
        },
      ],
    }
    const stop = start(host, recipeOf([press('go')], when))
    await turn()
    host.runByHand(true, false)
    await turn()
    expect(host.outcomes()).toEqual(['skipped-conditions', 'ran'])
    expect(host.presses()).toEqual(['go'])
    stop()
  })

  it('a code step is found by its path; one that was not handed in fails the run and names itself', async () => {
    const recipe = recipeOf([press('before'), { kind: 'code', code: 'x' }, press('after')])
    const seen: unknown[] = []
    const given = new FakeHost('a', 0)
    const stopGiven = start(given, recipe, {
      'actions.1': async ({ vars }) => void seen.push(vars['kind']),
    })
    const missing = new FakeHost('b', 0)
    const stopMissing = start(missing, recipe)
    await turn()
    given.runByHand(true)
    missing.runByHand(true)
    await turn()

    expect(seen).toEqual(['manual'])
    expect(given.presses()).toEqual(['before', 'after'])
    expect(missing.presses()).toEqual(['before'])
    expect(missing.outcomes()).toEqual(['failed'])
    expect(JSON.stringify(missing.calls)).toContain(
      'the code of step actions.1 is not in this block',
    )
    stopGiven()
    stopMissing()
  })
})
