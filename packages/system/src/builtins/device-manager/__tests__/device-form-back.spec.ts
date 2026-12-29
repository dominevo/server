/**
 * The way back of a fold and the change of form (planning#1462): a folded device becomes a container
 * again, its child is created again with a new id and gets back what the fold took from it, and
 * nothing else; from one form to another is that, then the next fold, as one confirmed operation. A
 * hub killed at any step ends in the same place, once.
 */
import { DeviceType, EventCategory, type SetDeviceFormResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { readDeviceRow } from './settings-store-api.js'
import { ADDON, FORMS, type FoldWorld, foldWorld } from './fold-world.js'

const rowOf = (w: FoldWorld) => readDeviceRow(w.h.settingsStore, w.parent)

const need = (id: number | null): number => {
  if (id === null) throw new Error('the child does not exist')
  return id
}

async function applyForm(w: FoldWorld, key: string): Promise<SetDeviceFormResult> {
  const preview = await w.h.provider.setDeviceForm({ deviceId: w.parent, key, dryRun: true })
  expect(preview).toMatchObject({ status: 'dry-run', refusals: [] })
  const stamp = preview.stamp
  if (stamp === null) throw new Error('a dry run answers a stamp')
  return await w.h.provider.setDeviceForm({ deviceId: w.parent, key, dryRun: false, stamp })
}

/**
 * A lock folded into its node. `porch` named the lock, `night` the node, `both` the two of them.
 */
async function folded(): Promise<{ w: FoldWorld; oldChild: number }> {
  const w = await foldWorld()
  const oldChild = need(await w.childId('ep1'))
  w.automations.push(
    { id: 'porch', devices: [oldChild] },
    { id: 'night', devices: [w.parent] },
    { id: 'both', devices: [oldChild, w.parent] },
  )
  expect((await applyForm(w, 'ep1')).status).toBe('applied')
  await w.settled()
  expect(w.holdersOf('porch')).toEqual([w.parent])
  return { w, oldChild }
}

describe('back to a container', () => {
  it('the preview says what is created, what moves, what stays and why, and changes nothing', async () => {
    const { w } = await folded()
    const before = await rowOf(w)

    const preview = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'container',
      dryRun: true,
    })

    expect(preview.status).toBe('dry-run')
    expect(preview.report).toBeNull()
    expect(preview.back).toMatchObject({
      from: 'ep1',
      creates: { key: 'ep1', type: DeviceType.Lock, label: 'Lock', stableId: 'node-1-ep1' },
      recorded: true,
      childDeviceId: null,
    })
    expect(preview.back?.moves.map((r) => r.refId)).toEqual(['porch'])
    expect(preview.back?.stays.map((r) => [r.refId, r.reason]).toSorted()).toEqual([
      ['both', 'merged'],
      ['night', 'own'],
    ])
    expect(await rowOf(w)).toEqual(before)
    expect(w.holdersOf('porch')).toEqual([w.parent])
  })

  it('creates the child with a new id, gives it back only what was its own, and keeps the parent', async () => {
    const { w, oldChild } = await folded()

    const result = await applyForm(w, 'container')
    await w.settled()

    expect(result).toMatchObject({ status: 'applied', choice: 'container', refusals: [] })
    const child = need(await w.childId('ep1'))
    expect(child).not.toBe(oldChild)
    expect(result.back?.childDeviceId).toBe(child)
    expect(w.holdersOf('porch')).toEqual([child])
    expect(w.holdersOf('night')).toEqual([w.parent])
    expect(w.holdersOf('both')).toEqual([w.parent])
    expect(await rowOf(w)).toMatchObject({
      type: 'container',
      fold: null,
      formChoice: 'container',
      formChange: null,
      name: 'Door node',
    })
    expect((await rowOf(w))['foldedChildKeys'] ?? []).toEqual([])
    expect(await w.h.provider.getDeviceForms({ deviceId: w.parent })).toMatchObject({
      current: 'container',
      changeable: true,
      reason: null,
    })
  })

  it('refuses an apply without the stamp of a preview, and one whose state changed since', async () => {
    const { w } = await folded()
    const ask = { deviceId: w.parent, key: 'container' }
    const preview = await w.h.provider.setDeviceForm({ ...ask, dryRun: true })
    const blind = await w.h.provider.setDeviceForm({ ...ask, dryRun: false })
    expect(blind.status).toBe('refused')
    expect(blind.refusals[0]).toContain('preview')

    w.automations.push({ id: 'new', devices: [w.parent] })
    const stale = await w.h.provider.setDeviceForm({
      ...ask,
      dryRun: false,
      stamp: preview.stamp ?? undefined,
    })

    expect(stale.status).toBe('refused')
    expect(stale.refusals[0]).toMatch(/^state-changed/)
    // The refusal carries the preview to confirm now.
    expect(stale.back?.stays.map((r) => r.refId)).toContain('new')
    expect(stale.stamp).not.toBe(preview.stamp)
    expect(await w.childId('ep1')).toBeNull()
    expect((await rowOf(w))['formChange']).toBeNull()
  })

  it('judges again once it is alone on the device: a change made in between is refused too', async () => {
    const { w } = await folded()
    const ask = { deviceId: w.parent, key: 'container' }
    const { stamp } = await w.h.provider.setDeviceForm({ ...ask, dryRun: true })
    const answer = w.hook.answerUse
    w.hook.answerUse = (deviceId) => {
      const now = answer?.(deviceId) ?? { read: 'ok' as const, error: null, references: [] }
      // The first judging of the apply saw the state the operator confirmed; it changes right after.
      if (!w.automations.some((a) => a.id === 'late')) {
        w.automations.push({ id: 'late', devices: [w.parent] })
      }
      return now
    }
    const result = await w.h.provider.setDeviceForm({
      ...ask,
      dryRun: false,
      stamp: stamp ?? undefined,
    })
    expect(result.refusals[0]).toMatch(/^state-changed/)
    expect(await w.childId('ep1')).toBeNull()
  })

  it('a device that is not folded is held to a stamp too, when one is given', async () => {
    const w = await foldWorld()
    const ask = { deviceId: w.parent, key: 'ep1' }
    const { stamp } = await w.h.provider.setDeviceForm({ ...ask, dryRun: true })
    w.automations.push({ id: 'new', devices: [need(await w.childId('ep1'))] })
    const result = await w.h.provider.setDeviceForm({
      ...ask,
      dryRun: false,
      stamp: stamp ?? undefined,
    })
    expect(result.refusals[0]).toMatch(/^state-changed/)
    expect(await w.childId('ep1')).not.toBeNull()
  })

  it('a fold from before the record moves nothing back, and the preview says so per reference', async () => {
    const { w } = await folded()
    const { repointed: _gone, ...fold } = Object(await rowOf(w))['fold']
    await w.h.settingsStore.backend.updateWhere({
      collection: 'device-manager:devices',
      filter: { where: { id: String(w.parent) } },
      data: { fold },
    })
    await w.restart()

    const preview = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'container',
      dryRun: true,
    })
    expect(preview.back).toMatchObject({ recorded: false, moves: [] })
    expect(new Set(preview.back?.stays.map((r) => r.reason))).toEqual(new Set(['unrecorded']))
    expect(preview.back?.stays).toHaveLength(3)
    expect((await applyForm(w, 'container')).status).toBe('applied')
    expect(w.holdersOf('porch')).toEqual([w.parent])
    expect(await w.childId('ep1')).not.toBeNull()
  })

  it('a reference its owner will not move stays, named in the preview', async () => {
    const { w } = await folded()
    const porch = w.automations.find((a) => a.id === 'porch')
    if (porch !== undefined) porch.stuck = true
    const preview = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'container',
      dryRun: true,
    })
    expect(preview.back?.moves).toEqual([])
    expect(preview.back?.stays).toContainEqual(
      expect.objectContaining({ refId: 'porch', reason: 'cannot-move', detail: 'edited by hand' }),
    )
  })

  it('an owner that does not know how to move a selection is never asked to write', async () => {
    const { w } = await folded()
    const answer = w.hook.answerRepoint
    w.hook.answerRepoint = (input) => {
      const { selected: _old, ...rest } = answer?.({ ...input, only: undefined }) ?? {
        read: 'ok' as const,
        error: null,
        references: [],
      }
      return rest
    }
    const writes = w.hook.repointCalls.filter((c) => !c.dryRun).length
    const preview = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'container',
      dryRun: true,
    })
    expect(preview.back?.stays).toContainEqual(
      expect.objectContaining({ refId: 'porch', reason: 'cannot-move' }),
    )
    await applyForm(w, 'container')
    await w.settled()
    expect(w.hook.repointCalls.filter((c) => !c.dryRun)).toHaveLength(writes)
    expect(w.holdersOf('night')).toEqual([w.parent])
  })

  it('is pending while the integration cannot create the child, and finishes by itself when it does', async () => {
    const { w } = await folded()
    w.integration.createsChildren = false
    const result = await applyForm(w, 'container')
    expect(result.status).toBe('pending')
    expect(await w.h.provider.getDeviceForms({ deviceId: w.parent })).toMatchObject({
      changeable: false,
    })
    const again = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'ep2',
      dryRun: true,
    })
    expect(again.status).toBe('refused')
    expect(again.refusals[0]).toContain('under way')

    w.integration.createsChildren = true
    await w.restart()

    expect(w.holdersOf('porch')).toEqual([need(await w.childId('ep1'))])
    expect((await rowOf(w))['formChange']).toBeNull()
  })

  it('a hub that restarts alone asks the integration for the child itself', async () => {
    const { w } = await folded()
    w.integration.createsChildren = false
    await applyForm(w, 'container')
    w.integration.createsChildren = true
    w.integration.restores = false
    await w.restart()
    expect(w.holdersOf('porch')).toEqual([need(await w.childId('ep1'))])
    expect((await rowOf(w))['formChange']).toBeNull()
  })

  it('an instance still in the old form that registers once more does not undo the change', async () => {
    const { w } = await folded()
    w.integration.createsChildren = false
    await applyForm(w, 'container')
    w.integration.createsChildren = true
    await w.h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1',
      id: w.parent,
      type: DeviceType.Lock,
      name: 'Door node',
      parentDeviceId: null,
      config: {},
      forms: FORMS,
    })
    expect((await rowOf(w))['type']).toBe('container')
    await w.settled()
    // It was built again, which created the child.
    expect(w.holdersOf('porch')).toEqual([need(await w.childId('ep1'))])
  })

  it('a provider that lists no forms but declares a fold can go back, and does not fold again', async () => {
    const w = await foldWorld({ fold: { type: DeviceType.Lock, primaryChildKey: 'ep1' } })
    expect(await w.h.provider.getDeviceForms({ deviceId: w.parent })).toMatchObject({
      forms: [
        { key: 'ep1', type: 'lock', label: 'Lock' },
        { key: 'container', type: 'container' },
      ],
      automatic: 'ep1',
      current: 'ep1',
      changeable: true,
    })
    expect((await applyForm(w, 'container')).status).toBe('applied')
    await w.settled()
    await w.restart()
    expect(await w.childId('ep1')).not.toBeNull()
    expect(await rowOf(w)).toMatchObject({ type: 'container', fold: null, formChoice: 'container' })
  })
})

describe('from one form to another', () => {
  it('goes back and folds the other child in one operation, shown in one preview', async () => {
    const { w } = await folded()
    const relay = need(await w.childId('ep2'))
    w.automations.push({ id: 'pump', devices: [relay] })
    const preview = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'ep2',
      dryRun: true,
    })
    expect(preview.back?.moves.map((r) => r.refId)).toEqual(['porch'])
    expect(preview.report?.repoint?.references.map((r) => r.refId)).toEqual(['pump'])

    const result = await applyForm(w, 'ep2')
    await w.settled()

    expect(result).toMatchObject({ status: 'applied', choice: 'ep2' })
    expect(w.holdersOf('porch')).toEqual([need(await w.childId('ep1'))])
    expect(w.holdersOf('pump')).toEqual([w.parent])
    expect(await w.childId('ep2')).toBeNull()
    expect(await rowOf(w)).toMatchObject({
      type: 'switch',
      formChoice: 'ep2',
      formChange: null,
      foldedChildKeys: ['ep2'],
      fold: { primaryChildKey: 'ep2' },
    })
  })

  it('the form it is in is refused', async () => {
    const { w } = await folded()
    const same = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'ep1',
      dryRun: true,
    })
    expect(same.status).toBe('refused')
  })
})

describe('killed at any step', () => {
  /** Stop the hub after 0, 1, 2 … effects of `run`, restart it, and check the end, until `run` survives. */
  async function everyStep(
    prepare: () => Promise<FoldWorld>,
    key: string,
    check: (w: FoldWorld, started: boolean) => Promise<void>,
  ): Promise<{ readonly unchanged: number; readonly resumed: number }> {
    let unchanged = 0
    let resumed = 0
    for (let step = 0; step < 80; step += 1) {
      const w = await prepare()
      const ask = { deviceId: w.parent, key }
      const { stamp } = await w.h.provider.setDeviceForm({ ...ask, dryRun: true })
      w.killAfter(step)
      void w.h.provider
        .setDeviceForm({ ...ask, dryRun: false, stamp: stamp ?? undefined })
        .catch(() => undefined)
      await w.settled()
      const died = w.killed()
      await w.restart()
      const started = (await rowOf(w))['formChoice'] === key
      await check(w, started)
      if (!died) return { unchanged, resumed }
      if (started) resumed += 1
      else unchanged += 1
    }
    throw new Error('the operation never finished')
  }

  it('the fold: never half done, never double, and the record is never empty', async () => {
    const seen = await everyStep(
      async () => {
        const w = await foldWorld()
        w.automations.push({ id: 'porch', devices: [need(await w.childId('ep1'))] })
        return w
      },
      'ep1',
      async (w, started) => {
        if (!started) {
          expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
          return
        }
        expect(await w.childId('ep1')).toBeNull()
        expect(w.holdersOf('porch')).toEqual([w.parent])
        const row = await rowOf(w)
        expect(row).toMatchObject({ type: 'lock', foldedChildKeys: ['ep1'], formChange: null })
        // A resumed run finds nothing left on the child: what it records is what the journal says.
        expect(Object(row['fold']).repointed.references).toMatchObject([
          { refId: 'porch', outcome: 'repointed' },
        ])
        expect((await applyForm(w, 'container')).status).toBe('applied')
        expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
      },
    )
    expect(seen.unchanged).toBeGreaterThan(0)
    expect(seen.resumed).toBeGreaterThan(3)
  }, 120_000)

  it('the way back', async () => {
    const seen = await everyStep(
      async () => (await folded()).w,
      'container',
      async (w, started) => {
        const child = await w.childId('ep1')
        expect((await rowOf(w))['formChange']).toBeNull()
        if (!started) {
          expect(child).toBeNull()
          expect(w.holdersOf('porch')).toEqual([w.parent])
          return
        }
        expect(await w.childCount()).toBe(2)
        expect(w.holdersOf('porch')).toEqual([need(child)])
        expect(w.holdersOf('night')).toEqual([w.parent])
        expect(await rowOf(w)).toMatchObject({ type: 'container', fold: null })
      },
    )
    expect(seen.unchanged).toBeGreaterThan(0)
    expect(seen.resumed).toBeGreaterThan(3)
  }, 120_000)

  it('the change of form', async () => {
    const seen = await everyStep(
      async () => {
        const { w } = await folded()
        w.automations.push({ id: 'pump', devices: [need(await w.childId('ep2'))] })
        return w
      },
      'ep2',
      async (w, started) => {
        expect((await rowOf(w))['formChange']).toBeNull()
        expect(await w.childCount()).toBe(1)
        if (!started) {
          expect(w.holdersOf('porch')).toEqual([w.parent])
          return
        }
        expect(w.holdersOf('porch')).toEqual([need(await w.childId('ep1'))])
        expect(w.holdersOf('pump')).toEqual([w.parent])
        expect(await rowOf(w)).toMatchObject({ type: 'switch', foldedChildKeys: ['ep2'] })
      },
    )
    expect(seen.unchanged).toBeGreaterThan(0)
    expect(seen.resumed).toBeGreaterThan(6)
  }, 120_000)
})

describe('a fold that does not go through', () => {
  it('gives its references back when the container is picked while they are moving', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    w.automations.push({ id: 'porch', devices: [child] })
    let overtaken: Promise<SetDeviceFormResult> | null = null
    w.hook.onRepoint = async (call) => {
      if (call.dryRun || overtaken !== null) return
      // The references have moved; the operator picks the container before the fold is stamped.
      overtaken = w.h.provider.setDeviceForm({
        deviceId: w.parent,
        key: 'container',
        dryRun: false,
      })
      await overtaken
    }

    const result = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'ep1',
      dryRun: false,
    })
    await w.settled()

    expect(result.status).toBe('refused')
    expect(await w.childId('ep1')).toBe(child)
    expect(w.holdersOf('porch')).toEqual([child])
    expect(await rowOf(w)).toMatchObject({
      type: 'container',
      fold: null,
      formChoice: 'container',
      formChange: null,
    })
  })

  it('an automatic fold the operator overtakes gives its references back too', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    w.automations.push({ id: 'porch', devices: [child] })
    let picked = false
    w.hook.onRepoint = async (call) => {
      if (call.dryRun || picked) return
      picked = true
      await w.h.provider.setDeviceForm({ deviceId: w.parent, key: 'container', dryRun: false })
    }
    await w.h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1',
      id: w.parent,
      type: DeviceType.Container,
      name: 'Door node',
      parentDeviceId: null,
      config: {},
      forms: FORMS,
      fold: { type: DeviceType.Lock, primaryChildKey: 'ep1' },
    })
    await w.settled()
    expect(picked).toBe(true)
    expect(await w.childId('ep1')).toBe(child)
    expect(w.holdersOf('porch')).toEqual([child])
    expect((await rowOf(w))['formChange']).toBeNull()
  })

  it('a child left behind by a hub killed before its removal is removed, although the type is already right', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    const left = await readDeviceRow(w.h.settingsStore, child)
    await applyForm(w, 'ep1')
    await w.settled()
    await w.h.settingsStore.backend.set({
      collection: 'device-manager:devices',
      key: String(child),
      value: left,
    })
    await w.restart()
    expect((await rowOf(w))['type']).toBe('lock')
    expect(await w.childId('ep1')).toBeNull()
  })

  it('keeps the child when its room, name or icon could not be carried, and the next register finishes', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    await w.h.provider.setName({ deviceId: child, name: 'Front door' })
    const update = w.h.settingsStore.api.updateWhere
    const real = update.mutate
    let failing = true
    update.mutate = async (input) => {
      if (failing && 'userNamed' in input.data) throw new Error('disk full')
      return await real(input)
    }

    await expect(
      w.h.provider.setDeviceForm({ deviceId: w.parent, key: 'ep1', dryRun: false }),
    ).rejects.toThrow('disk full')
    expect(await w.childId('ep1')).toBe(child)

    failing = false
    await w.restart()
    expect(await w.childId('ep1')).toBeNull()
    expect(await rowOf(w)).toMatchObject({ type: 'lock', name: 'Front door' })
  })

  it('says every field it carried, so an open page reads it again', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    await w.h.provider.setName({ deviceId: child, name: 'Front door' })
    await w.h.provider.setDisplay({ deviceId: child, display: { icon: 'door' } })
    const from = w.h.events.length

    await w.h.provider.setDeviceForm({ deviceId: w.parent, key: 'ep1', dryRun: false })

    const said = w.h.events
      .slice(from)
      .filter((e) => e.category === EventCategory.DeviceMetaChanged && e.source.id === w.parent)
      .map((e) => e.data)
    expect(said).toContainEqual(expect.objectContaining({ field: 'name', value: 'Front door' }))
    expect(said).toContainEqual(expect.objectContaining({ field: 'display' }))
  })
})
