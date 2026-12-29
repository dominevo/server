/** What a running engine holds counts as memory the next model can have: it is stopped first. */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { createModelRooms, readUsableMemory } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { residentBytesOf } from '../runtime/engine-memory.js'
import { readNodeFacts } from '../runtime/node-facts.js'
import { createTestLogger } from './support/logger.js'

const GB = 1024 ** 3
const STATUS =
  'Name:\tllama-server\nVmRSS:\t 9000 kB\nRssAnon:\t 3000 kB\nRssFile:\t 5900 kB\nRssShmem:\t 100 kB\n'

describe('the memory of a process', () => {
  it('on Linux leaves out the file it maps, which already counts as available', async () => {
    const bytes = await residentBytesOf(7, {
      platform: 'linux',
      readFile: async (file) => (file === '/proc/7/status' ? STATUS : ''),
    })
    expect(bytes).toBe(3100 * 1024)
  })

  it('elsewhere is what ps says', async () => {
    const asked: number[] = []
    const bytes = await residentBytesOf(7, {
      platform: 'darwin',
      ps: async (pid) => {
        asked.push(pid)
        return '  2048\n'
      },
    })
    expect(bytes).toBe(2048 * 1024)
    expect(asked).toEqual([7])
  })

  it('is not known when it cannot be read, never zero', async () => {
    const fail = async (): Promise<string> => {
      throw new Error('gone')
    }
    expect(await residentBytesOf(7, { platform: 'linux', readFile: fail })).toBeNull()
    expect(await residentBytesOf(7, { platform: 'darwin', ps: fail })).toBeNull()
    expect(await residentBytesOf(7, { platform: 'darwin', ps: async () => '' })).toBeNull()
    expect(await residentBytesOf(7, { platform: 'linux', readFile: async () => 'x' })).toBeNull()
  })

  it('this process has some, on the machine the test runs on', async () => {
    if (process.platform === 'win32') return
    expect(await residentBytesOf(process.pid)).toBeGreaterThan(1024 * 1024)
  })
})

describe('the facts of a node', () => {
  let modelsDir: string
  beforeEach(() => {
    modelsDir = mkdtempSync(path.join(tmpdir(), 'facts-'))
  })
  afterEach(() => rmSync(modelsDir, { recursive: true, force: true }))

  const modelRooms = () =>
    createModelRooms({
      modelsDir,
      nodeId: 'agent-1',
      logger: createTestLogger().logger,
      locations: async () => [{ nodeId: 'agent-1', config: { minFreeGb: 40 } }],
    })
  const facts = (available: number | null, held: number | null) =>
    readNodeFacts({
      nodeId: 'agent-1',
      rooms: modelRooms(),
      logger: createTestLogger().logger,
      availableRamBytes: async () => available,
      engineMemoryBytes: async () => held,
    })

  it('adds what the running engine would give back, never more than there is', async () => {
    expect((await facts(GB / 2, GB / 4)).availableRamBytes).toBe((GB * 3) / 4)
    const { usableBytes } = readUsableMemory()
    expect((await facts(usableBytes, GB)).availableRamBytes).toBe(usableBytes)
  })

  it('does not know the memory when it does not know what the engine holds', async () => {
    expect((await facts(GB, null)).availableRamBytes).toBeNull()
  })

  it('knows the volume, not only what is free of it', async () => {
    const { freeDiskBytes, totalDiskBytes } = await facts(GB, 0)
    expect(totalDiskBytes).toBeGreaterThanOrEqual(freeDiskBytes ?? Infinity)
  })

  it('carries the limit of the administrator, for whoever judges the node from afar', async () => {
    expect((await facts(GB, 0)).keepFreeBytes).toBe(40 * GB)
  })
})
