/** A download asks for room before it writes, and an update never costs the model that works (D1322). */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { ModelCatalogEntry } from '@dominevo/types'
import { createModelRoom, ModelFolderFullError, type ModelRoom } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelDownloadService } from '../model-download-service.js'
import { ensureModel, revisionRecordPath } from '../model-downloader.js'

const MIB = 1024 ** 2
let dir = ''
let fetched: string[] = []

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-room-'))
  fetched = []
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url)
    return new Response('new bytes', { headers: { 'content-length': '9' } })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(dir, { recursive: true, force: true })
})

const base = { name: 'M', description: '', inputSize: { width: 1, height: 1 }, labels: [] }
const single: ModelCatalogEntry = {
  ...base,
  id: 'm',
  formats: { onnx: { url: 'https://example.com/m.onnx', sizeMB: 10, revision: 'r2' } },
}
const bundle: ModelCatalogEntry = {
  ...base,
  id: 'b',
  formats: {
    coreml: {
      url: 'https://huggingface.co/a/b/resolve/main/b.mlpackage',
      sizeMB: 10,
      isDirectory: true,
      files: ['Manifest.json', 'Data/w.bin'],
    },
  },
}

/** `keepFree` of nothing, so `free` is what may be written. */
function roomOf(free: number): ModelRoom & { readonly warn: ReturnType<typeof vi.fn> } {
  const warn = vi.fn()
  const deps = {
    nodeId: 'garage',
    logger: { warn },
    disk: async () => ({ freeBytes: free, totalBytes: null }),
    keepFreeBytes: async () => 0,
  }
  return { ...createModelRoom(deps, 'requested', 'm'), warn }
}

describe('ensureModel and the room of the folder', () => {
  it('refuses before anything is asked of the network, and leaves nothing behind', async () => {
    await expect(
      ensureModel(dir, single, 'onnx', undefined, roomOf(10 * MIB - 1)),
    ).rejects.toBeInstanceOf(ModelFolderFullError)
    expect(fetched).toEqual([])
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('fetches a model there is room for', async () => {
    const file = await ensureModel(dir, single, 'onnx', undefined, roomOf(10 * MIB))
    expect(fs.readFileSync(file, 'utf8')).toBe('new bytes')
  })

  it('judges the size the server announces too', async () => {
    const small: ModelCatalogEntry = {
      ...single,
      formats: { onnx: { url: 'https://example.com/m.onnx', sizeMB: 0 } },
    }
    await expect(ensureModel(dir, small, 'onnx', undefined, roomOf(8))).rejects.toBeInstanceOf(
      ModelFolderFullError,
    )
    expect(fetched).toHaveLength(1)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('judges a model that is a folder as a whole', async () => {
    await expect(
      ensureModel(dir, bundle, 'coreml', undefined, roomOf(10 * MIB - 1)),
    ).rejects.toBeInstanceOf(ModelFolderFullError)
    expect(fetched).toEqual([])
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('returns the old complete copy when the newer one has no room, and says so', async () => {
    const file = path.join(dir, 'm.onnx')
    fs.writeFileSync(file, 'old bytes')
    fs.writeFileSync(revisionRecordPath(file), 'r1\n')
    const room = roomOf(MIB)
    expect(await ensureModel(dir, single, 'onnx', undefined, room)).toBe(file)
    expect(fs.readFileSync(file, 'utf8')).toBe('old bytes')
    // Still recorded as the older one: the next call asks again.
    expect(fs.readFileSync(revisionRecordPath(file), 'utf8')).toBe('r1\n')
    expect(room.warn).toHaveBeenCalledTimes(1)
  })

  it('any other failure of an update stays a failure', async () => {
    fs.writeFileSync(path.join(dir, 'm.onnx'), 'old bytes')
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }))
    await expect(ensureModel(dir, single, 'onnx', undefined, roomOf(20 * MIB))).rejects.toThrow(
      /503/,
    )
  })

  it('an incomplete old copy is no copy', async () => {
    const pair: ModelCatalogEntry = {
      ...base,
      id: 'p',
      formats: {
        openvino: { url: 'https://example.com/p.xml', sizeMB: 10, files: ['p.bin'] },
      },
    }
    fs.writeFileSync(path.join(dir, 'p.xml'), 'old bytes')
    await expect(ensureModel(dir, pair, 'openvino', undefined, roomOf(8))).rejects.toBeInstanceOf(
      ModelFolderFullError,
    )
  })

  it('the download service asks the room of the model it fetches', async () => {
    const asked: string[] = []
    const service = new ModelDownloadService(dir, [single], undefined, (modelId) => {
      asked.push(modelId)
      return roomOf(0)
    })
    await expect(service.ensure('m', 'onnx')).rejects.toBeInstanceOf(ModelFolderFullError)
    expect(asked).toEqual(['m'])
  })
})
