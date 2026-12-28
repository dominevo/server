// @vitest-environment node
/**
 * Two devices that follow each other through links, with the time a real device takes to report
 * what it was told (planning#1714): they settle, and the brake says why it stepped in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { builtinAutomationTemplate } from '../../template/builtin-automation-templates.js'
import { expandAutomationTemplate } from '../../template/automation-template.js'
import {
  LINKED_TRIGGER_TEMPLATE_ID,
  type LinkedTriggerActionParams,
  linkedTriggerActionValues,
} from '../../template/linked-trigger.js'
import type { AutomationRecipe } from '../recipe.js'
import {
  LINK_BRAKE_MAX_STARTS,
  LINK_BRAKE_PAUSE_MS,
  LINK_BRAKE_STAGGER_MS,
} from '../run/link-brake.js'
import { runAutomation } from '../run/run-automation.js'
import { FakeHost, turn } from './fake-host.js'

const PLUG = 1
const LAMP = 2
const CONTACT = 9

function recipeOf(params: LinkedTriggerActionParams): AutomationRecipe {
  const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
  if (payload === undefined) throw new Error('no template')
  const values = linkedTriggerActionValues(params)
  const out = expandAutomationTemplate(payload, values)
  if (!out.ok) throw new Error('not expanded')
  // what the template engine stamps on every instance
  return {
    ...out.recipe,
    template: { templateId: LINKED_TRIGGER_TEMPLATE_ID, values },
  }
}

const link = (from: number, becomes: boolean, to: number, cap = 'switch', fieldPath = 'on') =>
  recipeOf({
    targetDeviceId: to,
    action: { actionId: becomes ? 'switch.on' : 'switch.off' },
    sources: [{ kind: 'device-becomes', deviceId: from, cap, fieldPath, becomes }],
  })
const both = (from: number, to: number) => [link(from, true, to), link(from, false, to)]
const PAIR = [...both(PLUG, LAMP), ...both(LAMP, PLUG)]

/** Every recipe in a host of its own, as on a hub, over switches that take `latencyMs` to report. */
function home(recipes: readonly AutomationRecipe[], latencyMs: number, on: readonly number[] = []) {
  const running = recipes.map((recipe, i) => ({ recipe, host: new FakeHost(`b${i}`, 0), taken: 0 }))
  const state = new Map([
    [PLUG, on.includes(PLUG)],
    [LAMP, on.includes(LAMP)],
  ])
  const publish = (deviceId: number, value: boolean): void => {
    state.set(deviceId, value)
    for (const { host } of running) host.slices.set(`${deviceId}|switch`, { on: value })
    for (const { host } of running) host.emit('device.state-changed', { deviceId }, deviceId)
  }
  for (const [deviceId, value] of state) publish(deviceId, value)
  const commandedAt: number[] = []
  // only what is new is read: a swing makes long lists
  const obey = setInterval(() => {
    for (const each of running) {
      const fresh = each.host.calls.slice(each.taken)
      each.taken += fresh.length
      for (const { what, input } of fresh) {
        if (what !== 'switch.setState') continue
        commandedAt.push(performance.now())
        setTimeout(() => publish(Object(input).deviceId, Object(input).on), latencyMs)
      }
    }
  }, 20)
  const stops = running.map(({ host, recipe }) => runAutomation(host.host(), recipe))
  return {
    hosts: running.map(({ host }) => host),
    publish,
    same: () => state.get(PLUG) === state.get(LAMP),
    state,
    sent: () => commandedAt.length,
    sentAfter: (ms: number) => commandedAt.filter((at) => at > ms).length,
    end: () => {
      clearInterval(obey)
      for (const stop of stops) stop()
    },
  }
}
const braked = (host: FakeHost) =>
  host.traces().filter((trace) => trace.trigger.reason?.includes('paused') === true)

describe('links that follow each other', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }))
  afterEach(() => void vi.useRealTimers())

  it.each([
    100, 500, 900,
  ])('a pair that starts to swing settles in the same state (a device takes %d ms)', async (latency) => {
    const h = home(PAIR, latency)
    await turn(1_000)
    h.publish(PLUG, true)
    await turn(latency * 1.4)
    h.publish(PLUG, false)
    await turn(4 * 60_000)
    expect(h.same()).toBe(true)
    expect(h.sent()).toBeLessThanOrEqual(PAIR.length * (LINK_BRAKE_MAX_STARTS + 1))
    expect(h.sentAfter(LINK_BRAKE_PAUSE_MS * 2)).toBe(0)
    h.end()
  })

  it('two devices that swap their states at the same instant settle too', async () => {
    const h = home(PAIR, 500, [LAMP])
    await turn(1_000)
    h.publish(PLUG, true)
    h.publish(LAMP, false)
    await turn(4 * 60_000)
    expect(h.same()).toBe(true)
    expect(h.sentAfter(LINK_BRAKE_PAUSE_MS + LINK_BRAKE_STAGGER_MS + 30_000)).toBe(0)
    h.end()
  })

  it('says so in the log, on the device, and in the trace', async () => {
    const h = home(PAIR, 500)
    await turn(1_000)
    h.publish(PLUG, true)
    await turn(700)
    h.publish(PLUG, false)
    await turn(2 * 60_000)
    const said = h.hosts.flatMap((host) => host.inputsOf('warn: the link is paused'))
    expect(said.length).toBeGreaterThan(0)
    expect(said[0]).toMatchObject({ tags: { deviceId: expect.any(Number) } })
    const [trace] = h.hosts.flatMap(braked)
    expect(trace).toMatchObject({ outcome: 'skipped-trigger', trigger: { outcome: 'pass' } })
    h.end()
  })

  /** The switch turned on and off by hand, `times` times in all, once every `everyMs`. */
  const flick = async (h: ReturnType<typeof home>, times: number, everyMs: number) => {
    for (let i = 0; i < times; i += 1) {
      h.publish(PLUG, i % 2 === 0)
      await turn(everyMs)
    }
  }

  it('after the pause the target follows the state its origin has THEN, once', async () => {
    const h = home(both(PLUG, LAMP), 50)
    await turn(1_000)
    // on the last time, after both links were paused
    await flick(h, 2 * LINK_BRAKE_MAX_STARTS + 5, 1_000)
    expect(h.state.get(PLUG)).toBe(true)
    expect(h.sent()).toBe(2 * LINK_BRAKE_MAX_STARTS)
    expect(h.same()).toBe(false)
    await turn(LINK_BRAKE_PAUSE_MS)
    expect(h.same()).toBe(true)
    await turn(4 * 60_000)
    expect(h.sent()).toBe(2 * LINK_BRAKE_MAX_STARTS + 1)
    // and it works as before
    h.publish(PLUG, false)
    await turn(1_000)
    expect(h.same()).toBe(true)
    h.end()
  })

  it('an origin that is not known when the pause ends is read again, never guessed', async () => {
    const h = home(both(PLUG, LAMP), 50)
    await turn(1_000)
    await flick(h, 2 * LINK_BRAKE_MAX_STARTS + 5, 1_000)
    const before = h.sent()
    for (const host of h.hosts) host.slices.delete(`${PLUG}|switch`)
    await turn(2 * LINK_BRAKE_PAUSE_MS)
    expect(h.sent()).toBe(before)
    for (const host of h.hosts) host.slices.set(`${PLUG}|switch`, { on: true })
    await turn(60_000)
    expect(h.sent()).toBe(before + 1)
    h.end()
  })

  it('a person who switches six times in half a minute never meets it', async () => {
    const h = home(both(PLUG, LAMP), 50)
    await turn(1_000)
    await flick(h, 2 * LINK_BRAKE_MAX_STARTS, 2_000)
    expect(h.sent()).toBe(2 * LINK_BRAKE_MAX_STARTS)
    expect(h.hosts.flatMap(braked)).toEqual([])
    h.end()
  })

  it('a state no command can change is never braked: a busy door is not a swing', async () => {
    const h = home([link(CONTACT, true, LAMP, 'contact', 'entryOpen')], 50)
    const [host] = h.hosts
    if (host === undefined) throw new Error('no host')
    for (let i = 0; i < 40; i += 1) {
      host.slices.set(`${CONTACT}|contact`, { entryOpen: i % 2 === 1 })
      host.emit('device.state-changed', { deviceId: CONTACT }, CONTACT)
      await turn(500)
    }
    expect(h.sent()).toBe(20)
    h.end()
  })

  it('an automation that is not a link is left alone', async () => {
    const h = home(
      both(PLUG, LAMP).map(({ template: _link, ...recipe }) => recipe),
      50,
    )
    await turn(1_000)
    await flick(h, 40, 500)
    expect(h.sent()).toBe(40)
    h.end()
  })

  it('a stop during the pause leaves no timer and sends nothing more', async () => {
    const h = home(both(PLUG, LAMP), 50)
    await turn(1_000)
    await flick(h, 2 * LINK_BRAKE_MAX_STARTS + 5, 1_000)
    const before = h.sent()
    h.end()
    await turn(2 * LINK_BRAKE_PAUSE_MS)
    expect(h.sent()).toBe(before)
    expect(h.hosts.map((host) => host.timers.size)).toEqual(h.hosts.map(() => 0))
  })
})
