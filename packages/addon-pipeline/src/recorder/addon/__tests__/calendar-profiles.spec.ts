/**
 * Which qualities a camera has footage in (planning#1750): a camera may be asked about before its
 * first segment is written, and that answer must not outlive the segment.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CalendarIndex } from '../calendar-index.js'

const CAMERA = 7
const noopLogger: IScopedLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  child: () => noopLogger,
  withTags: () => noopLogger,
}

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'calendar-profiles-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const calendar = (roots: () => readonly string[] = () => [root]): CalendarIndex =>
  new CalendarIndex({ roots, logger: noopLogger })

async function write(profile: string): Promise<void> {
  const dir = join(root, String(CAMERA), profile)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'segment'), '')
}

it('an empty answer is asked again, and finds the first segment', async () => {
  const index = calendar()
  expect(await index.profilesWithFootageFor(CAMERA)).toEqual([])
  expect(await index.servedProfileFor(CAMERA, 'high')).toBeNull()
  await write('high')
  expect(await index.profilesWithFootageFor(CAMERA)).toEqual(['high'])
  expect(await index.servedProfileFor(CAMERA, 'high')).toBe('high')
})

it('a quality that is written later is there at once, without another look at the disk', async () => {
  await write('high')
  const roots = vi.fn(() => [root])
  const index = calendar(roots)
  expect(await index.profilesWithFootageFor(CAMERA)).toEqual(['high'])
  expect(await index.availabilityProfileFor(CAMERA)).toBe('high')
  roots.mockClear()
  index.segmentWritten(CAMERA, 'low')
  expect(await index.profilesWithFootageFor(CAMERA)).toEqual(['high', 'low'])
  expect(await index.servedProfileFor(CAMERA, 'low')).toBe('low')
  expect(roots).not.toHaveBeenCalled()
  // The one that availability is read from is chosen again among them.
  await write('low')
  expect(await index.availabilityProfileFor(CAMERA)).toBe('low')
})

it('a segment that is written while the disk is read is in the answer that is kept', async () => {
  await write('high')
  const index = calendar()
  const asked = index.profilesWithFootageFor(CAMERA)
  index.segmentWritten(CAMERA, 'low')
  await asked
  expect(await index.profilesWithFootageFor(CAMERA)).toEqual(['high', 'low'])
})

it('a quality that is not recorded yet is asked for again', async () => {
  await write('high')
  const index = calendar()
  expect(await index.servedProfileFor(CAMERA, 'low')).toBe('high')
  expect(await index.servedProfileFor(CAMERA, 'low')).toBe('high')
  await write('low')
  expect(await index.servedProfileFor(CAMERA, 'low')).toBe('low')
})
