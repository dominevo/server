/**
 * An hour is walked only once ALL of it was read (planning#1368). The walk lists one quality after
 * the other (`high` before `low`); a lookup that came in between was told that the hour was read,
 * and answered "no footage" for the quality that was still to be listed.
 */

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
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
function lookups(index: RecordingIndex, roots: readonly string[]) {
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
      // The first quality is in the index; the walk stands before the next one.
      adoptWalkedHour: async () => {
        adoptions += 1
        if (adoptions === 1) {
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
  return { walk, find, release: () => release(), isHeld }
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
    const low = await r.find('low')
    r.release()
    await first

    expect(low).not.toBeNull()
    expect(index.hydrationOf(DEVICE, AT, AT + 1)).toBe('hydrated')
  })

  it('stays not walked when the walk fails', async () => {
    const root = await rootWith('high', 'low')
    const index = new RecordingIndex()
    const location = recordingsLocationOfMode({ id: 'loc', type: 'recordings', root }, 'active')

    await expect(
      hydrateWindowFromStorage(index, DEVICE, AT, AT + 1, [location], logger, {
        adoptWalkedHour: async () => {
          throw new Error('the ledger does not answer')
        },
      }),
    ).rejects.toThrow('the ledger')

    expect(index.hydrationOf(DEVICE, AT, AT + 1)).not.toBe('hydrated')
  })
})
