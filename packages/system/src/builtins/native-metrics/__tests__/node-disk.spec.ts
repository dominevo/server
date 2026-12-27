/**
 * How full the disk of a node is, as `getCurrent` answers it (planning#1669): the volume its data
 * lives on, measured, and `null` when it cannot be read.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { NativeMetricsProvider } from '../native-metrics-provider.js'

describe('the disk of a node', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'node-disk-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('is the used share of the volume its data is on', async () => {
    const { blocks, bfree } = await statfs(dir)
    const { diskPercent } = await new NativeMetricsProvider(dir).getCurrent()
    expect(diskPercent).toBeCloseTo((1 - bfree / blocks) * 100, 0)
  })

  it.each([path.join(dir, 'not-there'), undefined])('is unknown, not 0, for %s', async (at) => {
    expect((await new NativeMetricsProvider(at).getCurrent()).diskPercent).toBeNull()
  })
})
