/**
 * After a restart the first state of a device is a baseline (planning#1580): only
 * what really changed while the hub was away is said, once.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRESUMED_ONLINE_SETTLE_MS } from '../presumed-online.js'
import { DEVICE_KINDS, MINUTE, RolloutWorld } from './support/update-rollout-world.js'

const DAY = '2026-12-24T10:00:00Z'
const CAMERA = 7
const worlds: RolloutWorld[] = []

async function start(): Promise<RolloutWorld> {
  const world = await RolloutWorld.start(DAY, DEVICE_KINDS)
  worlds.push(world)
  return world
}

async function restart(world: RolloutWorld): Promise<void> {
  await world.stop()
  await world.pass(MINUTE)
  await world.boot()
}

/** Seen online first, then announced as `online`. */
async function announced(world: RolloutWorld, online: boolean): Promise<void> {
  world.deviceStatus(CAMERA, { online: true })
  await world.pass(MINUTE)
  if (!online) {
    world.deviceStatus(CAMERA, { online: false })
    await world.pass(5 * MINUTE)
    expect(world.sent).toHaveLength(1)
    world.sent.length = 0
  }
}

afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.stop()))
  vi.useRealTimers()
})

describe('a device announced unreachable before the restart', () => {
  it('is not announced back while its online is only presumed, nor unreachable again', async () => {
    const world = await start()
    await announced(world, false)
    await restart(world)
    world.deviceStatus(CAMERA, { online: true, presumed: true })
    await world.pass(5 * MINUTE)
    world.deviceStatus(CAMERA, { online: false })
    await world.pass(5 * MINUTE)
    expect(world.sent).toEqual([])
  })

  it('is announced back once the driver reached it', async () => {
    const world = await start()
    await announced(world, false)
    await restart(world)
    world.deviceStatus(CAMERA, { online: true, presumed: true })
    await world.pass(MINUTE)
    world.deviceStatus(CAMERA, { online: true })
    await world.pass(5 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toMatch(/online/i)
  })

  it('a long presumption becomes the baseline in silence, so the next outage is said', async () => {
    const world = await start()
    await announced(world, false)
    await restart(world)
    world.deviceStatus(CAMERA, { online: true, presumed: true })
    await world.pass(PRESUMED_ONLINE_SETTLE_MS + 2 * MINUTE)
    expect(world.sent).toEqual([])
    world.deviceStatus(CAMERA, { online: false })
    await world.pass(5 * MINUTE)
    expect(world.sent).toHaveLength(1)
  })
})

describe('a device that changed while the hub was away', () => {
  it('died meanwhile: announced once', async () => {
    const world = await start()
    await announced(world, true)
    await restart(world)
    world.deviceStatus(CAMERA, { online: false, unknown: true })
    world.deviceStatus(CAMERA, { online: false })
    await world.pass(5 * MINUTE)
    world.deviceStatus(CAMERA, { online: false })
    await world.pass(5 * MINUTE)
    expect(world.sent).toHaveLength(1)
  })

  it('unchanged: nothing is said', async () => {
    const world = await start()
    await announced(world, true)
    await restart(world)
    world.deviceStatus(CAMERA, { online: true })
    await world.pass(5 * MINUTE)
    expect(world.sent).toEqual([])
  })
})

describe('recording over a restart', () => {
  it('a stall announced before is not announced again, and its end is said once', async () => {
    const world = await start()
    world.recordingStalled(CAMERA)
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
    await restart(world)
    world.recordingStalled(CAMERA, true)
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
    world.recordingHealthy(CAMERA)
    world.recordingHealthy(CAMERA)
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(2)
  })

  it('recording as before: the first healthy says nothing', async () => {
    const world = await start()
    await restart(world)
    world.recordingHealthy(CAMERA)
    await world.pass(MINUTE)
    expect(world.sent).toEqual([])
  })

  it('a stall that began while the hub was away is announced once', async () => {
    const world = await start()
    await restart(world)
    world.recordingStalled(CAMERA, true)
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
  })

  it('a stall the recorder dates is always news, whatever the ledger holds', async () => {
    const world = await start()
    world.recordingStalled(CAMERA)
    await world.pass(MINUTE)
    // Its "healthy" was lost on the way.
    world.recordingStalled(CAMERA)
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(2)
  })
})
