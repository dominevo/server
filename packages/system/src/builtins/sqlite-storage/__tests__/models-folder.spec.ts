/** What a node says of its models folder (planning#1693, D1322). */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createModelsFolderReader, folderBytes } from '../models-folder.js'

const logger = { warn: vi.fn() }
let root = ''
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'models-folder-'))
})
afterEach(async () => {
  vi.clearAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})

it('names its own folder, its disk and the volume in the hub spelling', async () => {
  const read = createModelsFolderReader({ nodeDataDir: root, nodeId: 'attic', logger })
  const folder = await read()
  const { dev } = await fs.stat(root)
  expect(folder).toMatchObject({
    path: path.join(root, 'models'),
    volumeId: `attic:${String(dev)}`,
  })
  expect(folder.totalBytes).toBeGreaterThan(0)
  expect(folder.freeBytes).toBeGreaterThan(0)
})

it('counts every file below it, and follows no link out of it', async () => {
  await fs.mkdir(path.join(root, 'models/deep/er'), { recursive: true })
  await fs.writeFile(path.join(root, 'models/a.bin'), Buffer.alloc(10))
  await fs.writeFile(path.join(root, 'models/deep/er/b.bin'), Buffer.alloc(7))
  await fs.writeFile(path.join(root, 'outside.bin'), Buffer.alloc(1000))
  await fs.symlink(root, path.join(root, 'models/out'))
  expect(await folderBytes(path.join(root, 'models'))).toBe(17)
})

it('never makes a read wait for the count, and counts again only when it is old', async () => {
  let nowMs = 0
  let finish: (bytes: number) => void = () => {}
  const count = vi.fn(() => new Promise<number>((resolve) => (finish = resolve)))
  const read = createModelsFolderReader({
    nodeDataDir: root,
    nodeId: 'hub',
    logger,
    count,
    now: () => nowMs,
  })
  expect((await read()).heldBytes).toBeNull()
  await read()
  expect(count).toHaveBeenCalledTimes(1)
  finish(42)
  await vi.waitFor(async () => expect((await read()).heldBytes).toBe(42))
  expect(count).toHaveBeenCalledTimes(1)
  nowMs += 11 * 60_000
  expect((await read()).heldBytes).toBe(42)
  expect(count).toHaveBeenCalledTimes(2)
})

it('says unknown, never zero, when the folder cannot be counted', async () => {
  const read = createModelsFolderReader({
    nodeDataDir: root,
    nodeId: 'hub',
    logger,
    count: async () => {
      throw new Error('EIO')
    },
  })
  await read()
  await vi.waitFor(() => expect(logger.warn).toHaveBeenCalled())
  expect((await read()).heldBytes).toBeNull()
})
