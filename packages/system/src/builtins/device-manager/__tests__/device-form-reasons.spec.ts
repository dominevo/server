/**
 * Why a change of form is refused or waits, as the hub stores and says it (planning#1462): a code
 * and what it is about. What an earlier version stored as sentences still reads.
 */
import { DeviceFormReasonSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { applyForm, folded, type FoldWorld, need, rowOf } from './fold-world.js'

const formsOf = (w: FoldWorld) => w.h.provider.getDeviceForms({ deviceId: w.parent })
const store = (w: FoldWorld, data: Record<string, unknown>) =>
  w.h.settingsStore.backend.updateWhere({
    collection: 'device-manager:devices',
    filter: { where: { id: String(w.parent) } },
    data,
  })
const THING = { owner: 'core-blocks', kind: 'automation', refId: 'porch', label: 'Porch light' }

describe('what an earlier version stored in words', () => {
  it('a thing left behind is still listed, and given back by a pick', async () => {
    const { w } = await folded()
    const porch = need(w.automations.findIndex((a) => a.id === 'porch'))
    await applyForm(w, 'container')
    await w.settled()
    const holder = w.automations[porch]
    if (holder !== undefined) holder.devices = [w.parent]
    await store(w, {
      formLeft: [{ key: 'ep1', at: 1, references: [{ ...THING, detail: 'words of then' }] }],
    })
    await w.restart()

    expect((await formsOf(w))?.left).toMatchObject([
      { ...THING, reason: 'cannot-move', cause: { code: 'noted-before' } },
    ])
    expect(await applyForm(w, 'container')).toMatchObject({ status: 'applied', refusals: [] })
    expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
  })

  it.each([
    { stored: 'core-blocks: Porch light (porch) did not move: words of then' },
    { stored: { code: 'a-code-of-another-version' } },
  ])('a change under way is not forgotten for the reason it waits ($stored)', async (given) => {
    const { w } = await folded()
    w.integration.createsChildren = false
    await applyForm(w, 'container')
    const change = Object((await rowOf(w))['formChange'])
    await store(w, {
      formChange: { ...change, retryAt: Date.now() + 3_600_000, waitingFor: [given.stored] },
    })
    expect(await formsOf(w)).toMatchObject({ changeable: false })

    w.integration.createsChildren = true
    await w.restart()
    expect(w.holdersOf('porch')).toEqual([need(await w.childId('ep1'))])
    expect((await rowOf(w))['formChange']).toBeNull()
  })
})

describe('a reason', () => {
  it('is stored as it is said', async () => {
    const { w } = await folded()
    const answer = w.hook.answerRepoint
    w.hook.answerRepoint = async (input) =>
      input.only !== undefined && !input.dryRun
        ? { read: 'failed', error: 'the bridge is down', references: [] }
        : ((await answer?.(input)) ?? { read: 'ok', error: null, references: [] })
    const { refusals } = await applyForm(w, 'container')
    const { waitingFor } = Object((await rowOf(w))['formChange'])
    expect(DeviceFormReasonSchema.array().parse(waitingFor)).toEqual(
      refusals.filter((reason) => reason.code !== 'keeps-trying'),
    )
    expect((await formsOf(w))?.reasons).toEqual([{ code: 'under-way' }, ...waitingFor])
  })
})
