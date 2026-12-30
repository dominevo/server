/**
 * A board an earlier version adopted becomes its single control at the first connect after the update
 * (planning#1462). The connect stores what the board is made of, which builds the device again; what the
 * replaced instance still had pending (its late reconcile, half a second on) must not reach the hub.
 *
 * The real kernel, the real device-manager and the real board device: see `updated-board-world.ts`.
 */
import { DeviceType } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { espLinkHub } from '../../../../../addon-provider-esphome/src/esphome-link-hub.js'
import { pass, type UpdatedBoardWorld, updatedBoardWorld } from './updated-board-world.js'

/** Well past the late reconcile (500 ms) and every call of a slow owner. */
const LONG_AFTER = 20_000

/** The addon starts on the rows of the earlier version, then the board connects for the first time. */
async function firstConnect(ownerMs: number): Promise<UpdatedBoardWorld> {
  const w = await updatedBoardWorld(ownerMs)
  await w.restore()
  expect(await w.row()).toMatchObject({ type: DeviceType.Container })
  w.connect()
  return w
}

async function expectSwitch(w: UpdatedBoardWorld): Promise<void> {
  expect(await w.row()).toMatchObject({
    type: DeviceType.Switch,
    fold: {
      type: DeviceType.Switch,
      primaryChildKey: 'switch-relay',
      appliedAt: expect.any(Number),
    },
    foldedChildKeys: ['switch-relay'],
  })
  // The relay is the board now; the button is still its part, with the id it had.
  expect(await w.childStableIds()).toEqual([expect.stringMatching(/:board-button-restart$/)])
  expect(w.board()?.type).toBe(DeviceType.Switch)
  expect((await w.devices.getChildren(w.boardId)).map((d) => d.id)).toEqual([w.buttonId])
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
})
afterEach(() => {
  espLinkHub.clear()
  vi.useRealTimers()
})

describe('the first connect after the update', () => {
  it.each([
    ['slowly', 400],
    ['at once', 0],
  ])('makes the board its only control, with an owner that answers %s', async (_how, ownerMs) => {
    const w = await firstConnect(ownerMs)
    await pass(LONG_AFTER)
    await expectSwitch(w)
  })

  it('is made up for by the next one when the rebuild could not be loaded', async () => {
    const w = await updatedBoardWorld(0)
    await w.restore()
    w.failing.add('loadRuntimeState')
    w.connect()
    await pass(LONG_AFTER)
    // Stored, and the instance that was live still is.
    expect(await w.dm.provider.loadConfig({ deviceId: w.boardId })).toMatchObject({ partsRule: 2 })
    expect(await w.row()).toMatchObject({ type: DeviceType.Container })
    w.failing.clear()
    w.disconnect()
    w.connect()
    await pass(LONG_AFTER)
    await expectSwitch(w)
  })

  it('keeps a fold that an owner blocks, so the owner that comes up finishes it', async () => {
    const w = await updatedBoardWorld(0)
    w.owner.repointThrows = new Error('still starting')
    await w.restore()
    w.connect()
    await pass(LONG_AFTER)
    const blocked = await w.row()
    expect(blocked).toMatchObject({
      type: DeviceType.Container,
      fold: { type: DeviceType.Switch, primaryChildKey: 'switch-relay' },
    })
    expect(blocked['fold']).not.toHaveProperty('appliedAt')
    expect((await w.devices.getChildren(w.boardId)).map((d) => d.id).toSorted()).toEqual(
      [w.relayId, w.buttonId].toSorted(),
    )
    delete w.owner.repointThrows
    w.ownerReady()
    await pass(LONG_AFTER)
    await expectSwitch(w)
  })
})
