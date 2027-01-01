/** A line that brings pictures and sound in bunches: what is heard and seen, and what it costs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type LineScene, lineScene, type Noticed } from './line-scene'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const EVERY_MS = 4_000

/** Every four seconds the line holds everything back for `lateMs`. */
async function bunches(scene: LineScene, lateMs: number, forMs: number): Promise<Noticed> {
  for (let passed = 0; passed < forMs; passed += EVERY_MS) {
    scene.holdsBack(lateMs)
    await scene.runs(EVERY_MS)
  }
  return scene.noticed()
}

async function playing(): Promise<LineScene> {
  const scene = await lineScene()
  await scene.runs(3_000)
  scene.noticed()
  return scene
}

describe('a line that brings everything 640 ms late every four seconds', () => {
  it('costs the first two bunches, and then nothing for thirty seconds', async () => {
    const scene = await playing()
    const first = await bunches(scene, 640, 2 * EVERY_MS)
    // Not known yet: the picture stands and the sound is gone, as before.
    expect(first.silences).toBeLessThanOrEqual(3)
    expect(first.silentMs).toBeLessThanOrEqual(700)
    expect(first.stoodMs).toBeGreaterThan(300)
    const then = await bunches(scene, 640, 30_000)
    expect(then).toEqual({
      silences: 0,
      silentMs: 0,
      longestSilentMs: 0,
      stoodMs: 0,
      speedChanges: 0,
    })
    const { heldMs, lateBunches, longestLateMs } = scene.live.lineDelay
    expect(lateBunches).toBe(10)
    expect(longestLateMs).toBeGreaterThanOrEqual(600)
    // What the line was late by and something to spare, less the usual 250 ms.
    expect(heldMs).toBeGreaterThanOrEqual(400)
    expect(heldMs).toBeLessThanOrEqual(550)
    expect(scene.lagMs()).toBeLessThanOrEqual(800)
    // The sink's own count of it, for the report: what was quiet was the first two.
    const { quiets, quietMs, stalls } = scene.sound.tally
    expect({ quiets, stalls }).toEqual({ quiets: 1, stalls: 0 })
    expect(quietMs).toBeGreaterThanOrEqual(150)
    expect(scene.soundFailures).toEqual([])
  })

  it('is given back when the line was good for as long as it is remembered, in one go', async () => {
    const scene = await playing()
    await bunches(scene, 640, 12_000)
    expect(scene.live.lineDelay.heldMs).toBeGreaterThan(400)
    // Nothing is tried meanwhile: the delay stays as it is.
    await scene.runs(25_000)
    expect(scene.noticed()).toMatchObject({ silentMs: 0, stoodMs: 0, speedChanges: 0 })
    expect(scene.live.lineDelay.heldMs).toBeGreaterThan(400)
    await scene.runs(15_000)
    expect(scene.live.lineDelay.heldMs).toBe(0)
    // A little faster once, and back: the picture never stands for it.
    expect(scene.noticed()).toMatchObject({ stoodMs: 0, speedChanges: 2 })
    expect(scene.lagMs()).toBeLessThanOrEqual(460)
  })
})

describe('what a line is not waited for', () => {
  it('a single bunch: the picture catches up as it did', async () => {
    const scene = await playing()
    scene.holdsBack(640)
    await scene.runs(20_000)
    expect(scene.live.lineDelay).toEqual({ lateBunches: 1, longestLateMs: 620, heldMs: 0 })
    expect(scene.lagMs()).toBeLessThanOrEqual(460)
  })

  it('a clean line: the usual delay, and nothing is changed', async () => {
    const scene = await playing()
    await scene.runs(30_000)
    expect(scene.noticed()).toEqual({
      silences: 0,
      silentMs: 0,
      longestSilentMs: 0,
      stoodMs: 0,
      speedChanges: 0,
    })
    expect(scene.live.lineDelay).toEqual({ lateBunches: 0, longestLateMs: 0, heldMs: 0 })
    expect(scene.lagMs()).toBeLessThanOrEqual(260)
    expect(scene.late).not.toHaveBeenCalled()
  })

  it('for more than 800 ms behind the newest picture, however late it is', async () => {
    const scene = await playing()
    await bunches(scene, 1_200, 20_000)
    expect(scene.live.lineDelay.heldMs).toBe(550)
    // Its sound cannot be had so near: that is said, and the owner tries again later.
    expect(scene.soundFailures).toEqual(['cannot keep up'])
  })
})
