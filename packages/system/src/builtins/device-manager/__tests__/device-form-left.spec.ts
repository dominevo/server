/**
 * What a change of form cannot give back at once (planning#1462): it is asked for again at spaced
 * times, kept on the device when that fails, and given back when the form is picked again. And what
 * the preview says of it: the state after the way back, and what a thing left behind may do.
 */
import { DeviceType, EventCategory, type SetDeviceFormResult } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADDON,
  applyForm,
  FORMS,
  type FoldWorld,
  folded,
  foldWorld,
  need,
  rowOf,
} from './fold-world.js'
import { readDeviceRow } from './settings-store-api.js'

const HOUR = 3_600_000
const settingsOf = (w: FoldWorld, id: number) => w.deviceSettings.get(id) ?? {}
const formsOf = (w: FoldWorld) => w.h.provider.getDeviceForms({ deviceId: w.parent })
const previewOf = (w: FoldWorld, key: string): Promise<SetDeviceFormResult> =>
  w.h.provider.setDeviceForm({ deviceId: w.parent, key, dryRun: true })
const writesOf = (w: FoldWorld): number => w.hook.repointCalls.filter((c) => !c.dryRun).length

/** The devices of the integration register again, as they do many times while it starts. */
async function registerAgain(w: FoldWorld, times: number): Promise<void> {
  const child = need(await w.childId('ep1'))
  for (let i = 0; i < times; i += 1) {
    await w.h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1-ep1',
      id: child,
      type: DeviceType.Lock,
      name: 'ep1',
      parentDeviceId: w.parent,
      config: {},
    })
  }
  await w.settled()
}

const BRIDGE_DOWN = {
  code: 'owner-refused',
  owner: 'core-blocks',
  detail: 'the bridge is down',
}

/** An owner that accepted in the preview and refuses the move itself, until told otherwise. */
function refuseMoves(w: FoldWorld): { refuses: boolean } {
  const state = { refuses: true }
  const answer = w.hook.answerRepoint
  w.hook.answerRepoint = async (input) => {
    if (state.refuses && !input.dryRun && input.only !== undefined) {
      return {
        read: 'ok',
        error: null,
        selected: true,
        references: [
          {
            owner: 'core-blocks',
            kind: 'automation',
            refId: 'porch',
            label: 'Automation porch',
            outcome: 'cannot-repoint',
            detail: 'the bridge is down',
          },
        ],
      }
    }
    return (await answer?.(input)) ?? { read: 'ok', error: null, references: [] }
  }
  return state
}

describe('a reference its owner refuses', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'Date'],
      shouldAdvanceTime: true,
    })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function pending(): Promise<{ w: FoldWorld; owner: { refuses: boolean } }> {
    const { w } = await folded()
    const owner = refuseMoves(w)
    const result = await applyForm(w, 'container')
    expect(result.status).toBe('pending')
    expect(result.refusals).toMatchObject([
      { code: 'thing-stays', cause: BRIDGE_DOWN },
      { code: 'keeps-trying' },
    ])
    await w.settled()
    return { w, owner }
  }

  it('is not given up by a burst of registers, and moves hours later when the owner accepts', async () => {
    const { w, owner } = await pending()
    const writes = writesOf(w)
    await registerAgain(w, 10)
    expect(writesOf(w)).toBe(writes)
    expect((await rowOf(w))['formChange']).not.toBeNull()
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    await w.settled()
    expect(writesOf(w)).toBeLessThan(writes + 10)
    expect(w.holdersOf('porch')).toEqual([w.parent])

    owner.refuses = false
    await vi.advanceTimersByTimeAsync(5 * HOUR)
    await w.settled()

    expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
    expect((await rowOf(w))['formChange']).toBeNull()
    expect((await formsOf(w))?.left).toEqual([])
  })

  it('a restart neither starts the tries over nor uses them up', async () => {
    const { w } = await pending()
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await w.settled()
    const before = Object((await rowOf(w))['formChange'])
    expect(before.tries).toBeGreaterThan(0)
    for (let i = 0; i < 12; i += 1) await w.restart()
    const after = Object((await rowOf(w))['formChange'])
    expect(after.tries).toBe(before.tries)
    expect(after.retryAt).toBeGreaterThanOrEqual(before.retryAt)
  })

  it('an owner that becomes ready brings the next try forward', async () => {
    const { w, owner } = await pending()
    owner.refuses = false
    w.h.emitBusEvent(EventCategory.SystemReadyState, {
      capName: 'device-removal-hook',
      state: 'ready',
      scope: { type: 'global' },
      generation: 1,
    })
    await vi.waitFor(async () => expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')]))
  })

  it('after about a day it stays, on the record, and picking the form again gives it back', async () => {
    const { w, owner } = await pending()
    await vi.advanceTimersByTimeAsync(20 * HOUR)
    await w.settled()
    expect((await formsOf(w))?.changeable).toBe(false)
    await vi.advanceTimersByTimeAsync(10 * HOUR)
    await w.settled()
    const left = [
      expect.objectContaining({
        refId: 'porch',
        reason: 'cannot-move',
        cause: BRIDGE_DOWN,
        risk: 'may-stop',
      }),
    ]
    expect(await formsOf(w)).toMatchObject({ current: 'container', changeable: true, left })
    const writes = writesOf(w)
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    expect(writesOf(w)).toBe(writes)
    await w.restart()
    expect((await formsOf(w))?.left).toEqual(left)

    const still = await applyForm(w, 'container')
    expect(still.refusals).toMatchObject([{ code: 'thing-stays', cause: BRIDGE_DOWN }])
    expect((await formsOf(w))?.left).toEqual(left)

    owner.refuses = false
    expect(await applyForm(w, 'container')).toMatchObject({ status: 'applied', refusals: [] })
    expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
    expect((await formsOf(w))?.left).toEqual([])
  })

  it('an owner uninstalled meanwhile holds nothing up: what it held stays, with the reason', async () => {
    const { w } = await pending()
    w.hooks.splice(w.hooks.indexOf(w.hook), 1)
    await vi.advanceTimersByTimeAsync(60_000)
    await w.settled()
    expect(await formsOf(w)).toMatchObject({
      changeable: true,
      left: [{ refId: 'porch', cause: { code: 'owner-removed' } }],
    })
  })
})

describe('what the confirmed preview said would stay', () => {
  async function relayWithLeft(): Promise<FoldWorld> {
    const { w } = await folded()
    const porch = w.automations.find((a) => a.id === 'porch')
    if (porch !== undefined) porch.stuck = true
    expect(await applyForm(w, 'ep2')).toMatchObject({ status: 'applied' })
    await w.settled()
    return w
  }

  it('does not hold up the next form, is shown, and is given back by the same pick', async () => {
    const w = await relayWithLeft()
    expect(await formsOf(w)).toMatchObject({
      current: 'ep2',
      left: [
        {
          refId: 'porch',
          cause: { code: 'owner-refused', owner: 'core-blocks', detail: 'edited by hand' },
          risk: 'other-control',
        },
      ],
    })
    expect((await applyForm(w, 'ep2')).status).toBe('refused')
    for (const automation of w.automations) automation.stuck = false
    expect(await applyForm(w, 'ep2')).toMatchObject({ status: 'applied', choice: 'ep2' })
    expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
    expect((await formsOf(w))?.left).toEqual([])
  })

  it('goes back with its child when that child was folded again in between', async () => {
    const { w } = await folded()
    const porch = w.automations.find((a) => a.id === 'porch')
    if (porch !== undefined) porch.stuck = true
    await applyForm(w, 'container')
    expect((await formsOf(w))?.left).toHaveLength(1)
    await applyForm(w, 'ep1')
    await w.settled()
    expect((await formsOf(w))?.left).toEqual([])
    if (porch !== undefined) porch.stuck = false
    await applyForm(w, 'container')
    expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
  })
})

describe('a pick whose move is accepted in the preview and refused by the owner', () => {
  it('leaves both sides as they were: what had moved is back on the child, no form is stored', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    w.automations.push({ id: 'porch', devices: [child] }, { id: 'gate', devices: [child] })
    const gate = w.automations.find((a) => a.id === 'gate')
    w.hook.onRepoint = async (call) => {
      if (gate !== undefined && call.only === undefined) gate.stuck = !call.dryRun
    }

    const result = await applyForm(w, 'ep1')
    await w.settled()

    expect(result.status).toBe('refused')
    expect(w.hook.repointCalls.some((c) => !c.dryRun && c.toDeviceId === w.parent)).toBe(true)
    expect(w.holdersOf('porch')).toEqual([child])
    expect(w.holdersOf('gate')).toEqual([child])
    expect(await w.childId('ep1')).toBe(child)
    const row = await rowOf(w)
    expect(row['type']).toBe(DeviceType.Container)
    expect(row['formChange'] ?? null).toBeNull()
    expect((await formsOf(w))?.choice ?? null).toBeNull()
  })
})

describe('the container picked after a fold that moved half of it', () => {
  async function halfDone(): Promise<{ w: FoldWorld; child: number }> {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    w.automations.push({ id: 'porch', devices: [child] }, { id: 'gate', devices: [child] })
    const gate = w.automations.find((a) => a.id === 'gate')
    w.hook.onRepoint = async (call) => {
      // Accepted when judged, refused when moved: the fold stops with one reference on the parent.
      if (gate !== undefined && call.only === undefined) gate.stuck = !call.dryRun
    }
    await w.h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1',
      id: w.parent,
      type: DeviceType.Container,
      name: 'Door node',
      parentDeviceId: null,
      config: {},
      forms: { ...FORMS, automatic: 'ep1' },
      fold: { type: DeviceType.Lock, primaryChildKey: 'ep1' },
    })
    await w.settled()
    expect(w.holdersOf('porch')).toEqual([w.parent])
    expect((await rowOf(w))['formChange']).not.toBeNull()
    return { w, child }
  }

  it('gives back what had moved before it answers applied', async () => {
    const { w, child } = await halfDone()
    const result = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'container',
      dryRun: false,
    })
    expect(result).toMatchObject({ status: 'applied', refusals: [] })
    expect(w.holdersOf('porch')).toEqual([child])
    expect((await rowOf(w))['formChange']).toBeNull()
  })

  it('answers pending, with the reason, while the owner cannot answer', async () => {
    const { w } = await halfDone()
    const answer = w.hook.answerRepoint
    w.hook.answerRepoint = () => ({ read: 'failed', error: 'starting', references: [] })
    const result = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'container',
      dryRun: false,
    })
    expect(result.status).toBe('pending')
    expect(result.refusals).toMatchObject([
      { code: 'giving-back' },
      { code: 'owner-failed', detail: 'starting' },
    ])
    w.hook.answerRepoint = answer
    await w.restart()
    expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
  })
})

describe('the settings of the integration', () => {
  async function lockWithSettings(): Promise<FoldWorld> {
    const w = await foldWorld()
    await applyForm(w, 'ep1')
    await w.settled()
    w.deviceSettings.set(w.parent, { invert: true })
    return w
  }

  it('made while folded are in the preview and go with the child', async () => {
    const w = await lockWithSettings()
    const preview = await previewOf(w, 'container')
    expect(preview.back?.moves.map((r) => r.label)).toEqual(['Setting invert'])
    await applyForm(w, 'container')
    await w.settled()
    expect(settingsOf(w, need(await w.childId('ep1')))).toEqual({ invert: true })
    expect(settingsOf(w, w.parent)).toEqual({})
  })

  it('of one form never apply to the next, and the preview of the next says what the apply does', async () => {
    const w = await lockWithSettings()
    w.deviceSettings.set(need(await w.childId('ep2')), { invert: false })
    const preview = await previewOf(w, 'ep2')
    const shown = preview.report?.repoint?.references.map((r) => [r.refId, r.outcome])
    expect(shown).toEqual([['invert', 'would-repoint']])
    expect((await applyForm(w, 'ep2')).status).toBe('applied')
    await w.settled()
    expect(settingsOf(w, w.parent)).toEqual({ invert: false })
    expect(settingsOf(w, need(await w.childId('ep1')))).toEqual({ invert: true })
  })
})

describe('the preview of the next form', () => {
  it('is not refused for something the way back takes away first', async () => {
    const { w } = await folded()
    w.automations.push({ id: 'pump', devices: [need(await w.childId('ep2'))] })
    const answer = w.hook.answerRepoint
    // An owner that allows one of its things per device, as a customization is.
    w.hook.answerRepoint = async (input) => {
      const gone = (input.targetWithout?.refs ?? []).map((ref) => ref.refId)
      const taken = w.automations.some(
        (a) => a.id === 'porch' && a.devices.includes(input.toDeviceId) && !gone.includes(a.id),
      )
      const result = (await answer?.(input)) ?? { read: 'ok', error: null, references: [] }
      if (input.only !== undefined || !taken) return result
      return {
        ...result,
        references: result.references.map((ref) => ({
          ...ref,
          outcome: 'cannot-repoint',
          detail: 'the device already has one',
        })),
      }
    }
    expect((await previewOf(w, 'ep2')).refusals).toEqual([])
    expect((await applyForm(w, 'ep2')).status).toBe('applied')
    expect(w.holdersOf('pump')).toEqual([w.parent])
  })
})

describe('what the answer says', () => {
  it('a thing left behind may stop, or act on the other control', async () => {
    const { w } = await folded()
    const risks = async (key: string) =>
      (await previewOf(w, key)).back?.stays.map((s) => [s.refId, s.risk]).toSorted()
    expect(await risks('container')).toEqual([
      ['both', 'may-stop'],
      ['night', 'may-stop'],
    ])
    expect(await risks('ep2')).toEqual([
      ['both', 'other-control'],
      ['night', 'other-control'],
    ])
  })

  it('an apply whose addon dropped the stamp says to update that addon', async () => {
    const { w } = await folded()
    const ask = { deviceId: w.parent, key: 'container', dryRun: false }
    const old = await w.h.provider.setDeviceForm(ask)
    expect(old.refusals).toEqual([{ code: 'confirm-lost', owner: 'matter-broker' }])
    const none = await w.h.provider.setDeviceForm({ ...ask, stamp: null })
    expect(none.refusals).toEqual([{ code: 'confirm-first' }])
  })

  it('an export that keeps its identity is not listed as a new device', async () => {
    const { w } = await folded()
    const answer = w.hook.answerRepoint
    w.hook.answerRepoint = async (input) => {
      const result = (await answer?.(input)) ?? { read: 'ok', error: null, references: [] }
      const camera = {
        owner: 'core-blocks',
        kind: 'export' as const,
        outcome: 'would-repoint' as const,
        detail: '',
      }
      return {
        ...result,
        references: [
          { ...camera, refId: 'a:1', label: 'Kept', keepsIdentity: true },
          { ...camera, refId: 'b:1', label: 'New' },
        ],
      }
    }
    expect((await previewOf(w, 'container')).back?.externalIdentityChange).toEqual([
      { owner: 'core-blocks', label: 'New' },
    ])
  })

  it('a fold from before the record stays unrecorded when a later run removes the child it left', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    w.automations.push({ id: 'porch', devices: [child] })
    const left = await readDeviceRow(w.h.settingsStore, child)
    await applyForm(w, 'ep1')
    await w.settled()
    const { repointed: _gone, ...fold } = Object(await rowOf(w))['fold']
    await w.h.settingsStore.backend.updateWhere({
      collection: 'device-manager:devices',
      filter: { where: { id: String(w.parent) } },
      data: { fold },
    })
    await w.h.settingsStore.backend.set({
      collection: 'device-manager:devices',
      key: String(child),
      value: left,
    })
    await w.restart()
    expect(await w.childId('ep1')).toBeNull()
    const { back } = await previewOf(w, 'container')
    expect(back).toMatchObject({
      recorded: false,
      stays: [{ refId: 'porch', reason: 'unrecorded' }],
    })
  })
})
