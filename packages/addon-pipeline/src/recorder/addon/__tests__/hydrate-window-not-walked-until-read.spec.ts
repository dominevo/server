/**
 * An hour is walked only once ALL of it was read (planning#1368). The walk lists one quality after
 * the other (`high` before `low`); a lookup that came in between was told that the hour was read,
 * and answered "no footage" for the quality that was still to be listed.
 */

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecordingIndex } from '../../recording-index.js'
import { segmentRelPath } from '../../segment-path.js'
import { hydrateWindowFromStorage, recordingsLocationOfMode } from '../roots.js'

const HOUR_MS = 3_600_000
const HOUR0 = Math.floor(1_700_000_000_000 / HOUR_MS) * HOUR_MS
const DEVICE = 7
const AT = HOUR0 + 5_000

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
} as unknown as IScopedLogger

const tmpDirs: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const dir of tmpDirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

async function rootWith(...profiles: readonly ('high' | 'low')[]): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hydrate-walking-spec-'))
  tmpDirs.push(root)
  for (const profile of profiles) {
    const rel = segmentRelPath(DEVICE, profile, HOUR0, 10_000, 1_000)
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true })
    await fs.writeFile(path.join(root, rel), new Uint8Array(4))
  }
  return root
}

/** A lookup as `locateSegment` makes it: walk the window unless it was walked. */
function lookups(index: RecordingIndex, roots: readonly string[], heldAt = 1) {
  const locations = roots.map((root, i) =>
    recordingsLocationOfMode({ id: `loc-${String(i)}`, type: 'recordings', root }, 'active'),
  )
  let release = (): void => {}
  let reached = (): void => {}
  const held = new Promise<void>((done) => (release = done))
  const isHeld = new Promise<void>((done) => (reached = done))
  let adoptions = 0
  const walk = (): Promise<void> =>
    hydrateWindowFromStorage(index, DEVICE, AT, AT + 1, locations, logger, {
      // The quality is in the index; the walk stands before the next one.
      adoptWalkedHour: async () => {
        adoptions += 1
        if (adoptions === heldAt) {
          reached()
          await held
        }
        return null
      },
    })
  const find = async (profile: string) => {
    if (index.hydrationOf(DEVICE, AT, AT + 1) !== 'hydrated') await walk()
    return index.segmentAt(DEVICE, profile, AT)
  }
  return { walk, find, release: () => release(), isHeld, adoptions: () => adoptions }
}

describe('a window that is still being walked', () => {
  it.each([
    ['one root', [['high', 'low']] as const],
    ['a second root', [['high'], ['low']] as const],
  ])('%s: a lookup of the quality that is not listed yet finds it', async (_name, layout) => {
    const roots = await Promise.all(layout.map((profiles) => rootWith(...profiles)))
    const index = new RecordingIndex()
    const r = lookups(index, roots)

    const first = r.walk()
    await r.isHeld
    const later = r.find('low')
    r.release()
    const low = await later
    await first

    expect(low).not.toBeNull()
    expect(index.hydrationOf(DEVICE, AT, AT + 1)).toBe('hydrated')
  })

  it('stays not walked when the walk fails', async () => {
    const root = await rootWith('high', 'low')
    const index = new RecordingIndex()
    vi.spyOn(index, 'hydrateHour').mockImplementation(() => {
      throw new Error('the index does not take it')
    })

    await expect(lookups(index, [root]).walk()).rejects.toThrow('the index')

    expect(index.hydrationOf(DEVICE, AT, AT + 1)).not.toBe('hydrated')
  })
})

/** The listings of hour directories, as the walk asked for them. */
function hourListings(): () => readonly string[] {
  const readdir = vi.spyOn(fs, 'readdir')
  return () => readdir.mock.calls.map(([dir]) => String(dir)).filter((dir) => /\/\d\d$/.test(dir))
}

describe('lookups of one hour during a cold walk', () => {
  it.each([
    ['the first quality', 1],
    ['the second quality', 2],
  ])('share one read of each quality, begun while %s is adopted', async (_name, heldAt) => {
    const index = new RecordingIndex()
    const r = lookups(index, [await rootWith('high', 'low')], heldAt)
    const listed = hourListings()

    const first = r.walk()
    await r.isHeld
    const later = [r.find('low'), r.find('high'), r.find('low')]
    r.release()
    const found = await Promise.all(later)
    await first

    expect(found.every((segment) => segment !== null)).toBe(true)
    expect(listed()).toHaveLength(2)
    expect(r.adoptions()).toBe(2)
  })
})

describe('an hour whose adoption keeps failing', () => {
  it('is served from what the walk read, said once, and not walked at every lookup', async () => {
    const index = new RecordingIndex()
    const location = recordingsLocationOfMode(
      { id: 'loc', type: 'recordings', root: await rootWith('high', 'low') },
      'active',
    )
    const warn = vi.fn()
    const listed = hourListings()
    let adoptions = 0
    const walk = (verifyClosedHours = false): Promise<void> =>
      hydrateWindowFromStorage(
        ...([index, DEVICE, AT, AT + 1, [location], { ...logger, warn }] as const),
        {
          adoptWalkedHour: async () => {
            adoptions += 1
            throw new Error('the ledger does not answer')
          },
        },
        { verifyClosedHours },
      )

    await walk()
    await walk()

    expect(index.segmentAt(DEVICE, 'low', AT)).not.toBeNull()
    expect(index.segmentAt(DEVICE, 'high', AT)).not.toBeNull()
    expect(listed()).toHaveLength(2)
    expect(adoptions).toBe(2)
    // One that asks the array again fails again, and is not said again.
    await walk(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ tags: { deviceId: DEVICE } })
  })
})
