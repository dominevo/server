/** Who may save an automatic list or a computed value (planning#765). */
import type { DashboardContent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ALICE, BOB, doc, make, ROOT, tile, world, type WidgetSpec } from './support.js'

const LAMP = 8
const METER = 9
const SECRET = 41

const listOf = (test: string, over: WidgetSpec['config'] = {}): WidgetSpec => ({
  id: 'widgetlist',
  widgetId: 'auto-list',
  devices: [],
  config: { rule: { kind: 'light', test }, sort: 'room', limit: 10, empty: 'say', ...over },
})
const meterValue = (op: string, deviceId = METER, devices = [deviceId]): WidgetSpec => ({
  id: 'widgetvalue',
  widgetId: 'computed-value',
  devices,
  config: { op, inputs: [{ name: 'a', deviceId, cap: 'power-meter', path: 'power' }] },
})

const RIGHTS = {
  alice: { sees: [LAMP, METER], command: [LAMP] },
  bob: { sees: [LAMP], command: [LAMP] },
}

/** A dashboard an administrator made, that Bob may edit. */
async function shared(content: DashboardContent) {
  const w = await world({ rights: RIGHTS })
  const id = await make(w, ROOT, content)
  await w.share(id, BOB.userId, 'edit')
  const save = (next: DashboardContent, caller = BOB) =>
    w.service.update({ caller, id, baseRevision: 1, content: next })
  return { w, id, save }
}

describe('saving a rule or a computed value', () => {
  it('is refused to anybody but an administrator, with the widgets by name', async () => {
    const w = await world({ rights: RIGHTS })
    const content = doc('Mine', [listOf('active'), meterValue('sum'), tile('widget01', LAMP)])
    expect(await w.service.create({ caller: ALICE, content })).toEqual({
      status: 'refused',
      code: 'admin-only',
      widgetIds: ['widgetlist', 'widgetvalue'],
    })
    expect((await w.service.create({ caller: ROOT, content })).status).toBe('saved')
  })

  it('is refused to an editor who changes one, and nothing is written', async () => {
    const { w, id, save } = await shared(doc('Shared', [listOf('active')]))
    expect(await save(doc('Shared', [listOf('inactive')]))).toMatchObject({ code: 'admin-only' })
    const now = await w.service.get({ caller: ROOT, id })
    expect(now).toMatchObject({ dashboard: { revision: 1 } })
    expect((await save(doc('Shared', [listOf('inactive')]), ROOT)).status).toBe('saved')
  })

  it('is no matter to an editor who leaves it as it is', async () => {
    const { save } = await shared(doc('Shared', [listOf('active'), meterValue('sum')]))
    const next = doc('Renamed', [
      tile('widget01', LAMP),
      meterValue('sum'),
      listOf('active', { title: 'Lights', limit: 3 }),
    ])
    // Bob does not see the meter: it was there before him, and he does not touch it.
    expect((await save(next)).status).toBe('saved')
  })

  it('lets an editor take one away', async () => {
    const { save } = await shared(doc('Shared', [listOf('active'), tile('widget01', LAMP)]))
    expect((await save(doc('Shared', [tile('widget01', LAMP)]))).status).toBe('saved')
  })

  it('names a device a value reads even when the widget does not open it', async () => {
    const w = await world({ rights: { root: { unknown: [SECRET] } } })
    const content = doc('Mine', [meterValue('sum', SECRET, [])])
    await expect(w.service.create({ caller: ROOT, content })).rejects.toThrow(/does not know/)
  })

  it('answers a rule that is not one as an invalid document', async () => {
    const w = await world({ rights: RIGHTS })
    const good = doc('Mine', [listOf('active')])
    const bad: unknown = JSON.parse(JSON.stringify(good).replace('"light"', '"unicorn"'))
    expect(await w.service.create({ caller: ROOT, content: bad })).toMatchObject({
      code: 'invalid',
      message: expect.stringContaining('widgetlist'),
    })
  })

  it('makes a copy for somebody who may not write one', async () => {
    const { w, id } = await shared(doc('Shared', [listOf('active'), tile('widget01', LAMP)]))
    const copy = await w.service.duplicate({ caller: BOB, id, title: 'My copy' })
    expect(copy.status).toBe('saved')
  })
})
