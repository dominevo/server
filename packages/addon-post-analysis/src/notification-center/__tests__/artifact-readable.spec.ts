/**
 * Who is told of the pictures a rule filed (planning#1662, D1301): the same readers as of its
 * deliveries, in the page, in the count and by id.
 */
import type { NcRule } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestObjectEvent } from '../../__tests__/support/events.js'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'
import {
  ANNA,
  COVE,
  HIGH,
  openTidesCenter,
  ROOT,
  ruleInput,
  tides,
  type World,
} from './support/tides-world.js'

const BOB = { userId: 'bob', isAdmin: false }
const CLARA = { userId: 'clara', isAdmin: false }
const STILL = Buffer.from('still').toString('base64')
const EVERY = { limit: 50, offset: 0 }

let opened: Awaited<ReturnType<typeof openTidesCenter>>
let world: World
let stored: ReturnType<typeof makeNcRecords>

beforeEach(async () => {
  world = tides()
  stored = makeNcRecords()
  opened = await openTidesCenter(world, {
    stored,
    media: () => [
      makeTestMediaFile({ kind: 'keyFrame', base64: STILL, sizeBytes: 5, timestamp: world.now }),
    ],
  })
})
afterEach(async () => {
  await opened.made.stop()
})

const everyPicture = (): number => ncTable(stored, 'artifacts').size

const often = { throttle: { cooldownSec: 0, scope: 'rule' as const } }

const annasRule = async (over: Parameters<typeof ruleInput>[1] = {}): Promise<NcRule> =>
  (
    await opened.viewer['nc.createRule'](
      { rule: ruleInput(COVE, { name: 'Annas', ...often, ...over }) },
      ANNA,
    )
  ).rule
const houseRule = async (): Promise<NcRule> =>
  (
    await opened.provider.createRule({
      caller: ROOT,
      rule: ruleInput(undefined, { name: 'House', ...often }),
    })
  ).rule

/** `deliveries`: how many the event makes, each with its picture. */
async function fire(trackId: string, deliveries: number): Promise<void> {
  const filed = everyPicture()

  world.now += 1_000
  opened.made.onObjectEventPersisted(
    makeTestObjectEvent({ deviceId: 101, className: 'person', timestamp: world.now, trackId }),
  )
  await opened.made.runDrainTickForTest()
  await vi.waitFor(() => expect(everyPicture()).toBe(filed + deliveries))
}

/** A personal rule of the administrator, who may send it to somebody else's phone. */
const rootsRule = async (gate?: typeof HIGH): Promise<NcRule> =>
  (
    await opened.provider.createRule({
      caller: ROOT,
      rule: ruleInput(gate, {
        name: 'Roots',
        ...often,
        ownerUserId: 'root',
        targets: [{ targetId: 't3' }],
      }),
    })
  ).rule

const listed = (caller: typeof ROOT, query: { readonly ruleId?: string } = {}) =>
  opened.viewer['nc.listArtifacts']({ ...EVERY, kinds: ['event-still'], ...query }, caller)
const rulesOf = async (caller: typeof ROOT): Promise<readonly (string | undefined)[]> =>
  (await listed(caller)).artifacts.map(({ ruleId }) => ruleId).toSorted()

describe('the pictures of a personal rule under a service condition', () => {
  it('are listed, counted and read by its owner, and by nobody else', async () => {
    const [annas, house] = [await annasRule(), await houseRule()]
    await fire('a', 2)
    expect(await rulesOf(ANNA)).toEqual([annas.id, house.id].toSorted())
    const hers = (await listed(ANNA, { ruleId: annas.id })).artifacts[0]
    expect(hers).toBeDefined()
    const read = async (caller: typeof ROOT) =>
      (await opened.viewer['nc.getArtifact']({ artifactId: hers?.id ?? '' }, caller)).artifact
    expect(await read(ANNA)).toMatchObject({ ruleId: annas.id })
    for (const reader of [ROOT, BOB, CLARA]) {
      expect(await rulesOf(reader)).toEqual([house.id])
      expect(await listed(reader)).toMatchObject({ total: 1, hasMore: false })
      expect(await listed(reader, { ruleId: annas.id })).toMatchObject({ artifacts: [], total: 0 })
      expect(await read(reader)).toBeNull()
    }
  })

  it('take no place in a page of somebody else', async () => {
    const house = await houseRule()
    await fire('a', 1)
    await annasRule()
    await fire('b', 2)
    const page = await opened.viewer['nc.listArtifacts'](
      { limit: 2, offset: 0, kinds: ['event-still'] },
      ROOT,
    )
    expect(page.artifacts.map(({ ruleId }) => ruleId)).toEqual([house.id, house.id])
    expect(page).toMatchObject({ total: 2, hasMore: false })
  })

  it('are told to whoever received them, as the notification was', async () => {
    const roots = await rootsRule(HIGH)
    await fire('a', 1)
    expect(await rulesOf(ROOT)).toEqual([roots.id])
    expect(await rulesOf(BOB)).toEqual([roots.id])
    expect(await rulesOf(CLARA)).toEqual([])
  })

  it('stay hers when the rule loses its condition, and when it is deleted', async () => {
    const annas = await annasRule()
    await fire('a', 1)
    await opened.provider.updateRule({
      caller: ROOT,
      ruleId: annas.id,
      patch: { conditions: { classes: ['person'], serviceValue: null } },
    })
    expect(await rulesOf(ROOT)).toEqual([])
    await opened.viewer['nc.deleteRule']({ ruleId: annas.id }, ANNA)
    expect(await rulesOf(ROOT)).toEqual([])
    expect(await rulesOf(ANNA)).toEqual([annas.id])
  })

  it('filed before the rule had its condition are judged by the rule as it is', async () => {
    const roots = await rootsRule()
    await fire('a', 1)
    expect(await rulesOf(CLARA)).toEqual([roots.id])
    await opened.provider.updateRule({
      caller: ROOT,
      ruleId: roots.id,
      patch: { conditions: { classes: ['person'], serviceValue: HIGH } },
    })
    expect(await rulesOf(CLARA)).toEqual([])
    expect(await rulesOf(ROOT)).toEqual([roots.id])
    expect(await rulesOf(BOB)).toEqual([roots.id])
  })

  it('are not there for an administrator who asks to remove them', async () => {
    await annasRule()
    await fire('a', 1)
    const id = (await listed(ANNA)).artifacts[0]?.id ?? ''
    const none = { deleted: false, removedIds: [] }
    expect(await opened.viewer['nc.deleteArtifact']({ artifactId: id }, ROOT)).toEqual(none)
    expect(await rulesOf(ANNA)).toHaveLength(1)
  })

  it('are the owner’s to remove, and nobody else’s who received them', async () => {
    const annas = await annasRule()
    const house = await houseRule()
    await fire('a', 2)
    const remove = async (artifactId: string, caller: typeof ROOT) =>
      (await opened.viewer['nc.deleteArtifact']({ artifactId }, caller)).deleted
    const idOf = async (ruleId: string) =>
      (await listed(ANNA, { ruleId })).artifacts[0]?.id ?? 'none'
    const [hers, houses] = [await idOf(annas.id), await idOf(house.id)]
    expect(await remove(hers, CLARA)).toBe(false)
    expect(await remove(houses, ANNA)).toBe(false)
    expect(await remove(hers, ANNA)).toBe(true)
    expect(await rulesOf(ANNA)).toEqual([house.id])
    expect(await remove(houses, ROOT)).toBe(true)
  })

  it('received from somebody else’s rule are not theirs to remove', async () => {
    await rootsRule(HIGH)
    await fire('a', 1)
    const id = (await listed(BOB)).artifacts[0]?.id ?? 'none'
    const remove = async (caller: typeof ROOT) =>
      (await opened.viewer['nc.deleteArtifact']({ artifactId: id }, caller)).deleted
    expect(await remove(BOB)).toBe(false)
    expect(await remove(ROOT)).toBe(true)
  })
})
