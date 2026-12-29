import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createModelRooms, ModelFolderFullError } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// eslint-disable-next-line no-restricted-imports -- the revision rule is the downloader's (build-time dep, as in audio-pipeline.ts)
import { resolveFormatRevision } from '@dominevo/server/system/addon-utils'
import { ensureYamnetFiles } from '../audio-pipeline.js'
import { AUDIO_CLASSIFIER_MODELS } from '../../detection-pipeline/registry/model-catalogs.js'

// The YAMNet model is a hosted catalog artefact like any other: it is fetched
// through `ensureModel`, so a copy replaced in place on the mirror is fetched
// again (D743, D744). It used to be an `existsSync` + `downloadFile` of a
// hand-built URL, which kept any file already on disk forever.
describe('YAMNet model files ride the catalog download path', () => {
  let modelsDir: string
  const onnx = () => path.join(modelsDir, 'dominevo-yamnet.onnx')
  const labels = () => path.join(modelsDir, 'dominevo-yamnet-labels.json')

  function serve(): string[] {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = String(input)
      asked.push(url)
      return new Response(url.endsWith('.json') ? '[]' : 'NEW', { status: 200 })
    })
    return asked
  }

  beforeEach(() => {
    modelsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-yamnet-'))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fs.rmSync(modelsDir, { recursive: true, force: true })
  })

  it('the catalog entry is the one the analyzer loads, labels included', () => {
    const entry = AUDIO_CLASSIFIER_MODELS.find((m) => m.id === 'yamnet-onnx')
    expect(entry?.formats.onnx?.url).toMatch(
      /\/audioClassification\/yamnet\/onnx\/dominevo-yamnet\.onnx$/,
    )
    expect(entry?.extraFiles?.map((f) => f.filename)).toEqual(['dominevo-yamnet-labels.json'])
  })

  it('a copy that is not the revision on the mirror is fetched again', async () => {
    fs.writeFileSync(onnx(), 'OLD')
    fs.writeFileSync(labels(), '[]')
    const asked = serve()
    const files = await ensureYamnetFiles(modelsDir)
    expect(files).toEqual({ modelPath: onnx(), labelsPath: labels() })
    expect(asked.filter((u) => u.endsWith('dominevo-yamnet.onnx'))).toHaveLength(1)
    expect(fs.readFileSync(onnx(), 'utf8')).toBe('NEW')
  })

  it('a copy recorded at the revision is used without a request', async () => {
    const onnxFormat = AUDIO_CLASSIFIER_MODELS.find((m) => m.id === 'yamnet-onnx')?.formats.onnx
    const revision = onnxFormat === undefined ? undefined : resolveFormatRevision(onnxFormat)
    expect(revision).toMatch(/^[0-9a-f]{64}$/)
    fs.writeFileSync(onnx(), 'CURRENT')
    fs.writeFileSync(`${onnx()}.revision`, `${revision ?? ''}\n`)
    fs.writeFileSync(labels(), '[]')
    const asked = serve()
    await ensureYamnetFiles(modelsDir)
    expect(asked).toEqual([])
    expect(fs.readFileSync(onnx(), 'utf8')).toBe('CURRENT')
  })

  it('asks whether there is room before it fetches', async () => {
    const asked = serve()
    const full = new ModelFolderFullError({
      model: 'yamnet-onnx',
      nodeId: 'hub',
      needBytes: 1,
      keepFreeBytes: 1,
      freeBytes: 0,
    })
    const room = {
      use: 'running' as const,
      ensure: async () => Promise.reject(full),
      keptOldCopy: () => {},
    }
    await expect(ensureYamnetFiles(modelsDir, room)).rejects.toBe(full)
    expect(asked.filter((u) => u.endsWith('.onnx'))).toEqual([])
    expect(fs.readdirSync(modelsDir)).toEqual([])
  })

  it('refuses the model on the disk while its labels have no room, and heals after', async () => {
    fs.writeFileSync(onnx(), 'OLD')
    serve()
    let freeBytes = 0
    const warn = vi.fn()
    const room = createModelRooms({
      modelsDir,
      nodeId: 'attic',
      logger: { warn },
      locations: async () => [{ nodeId: 'attic', config: { minFreeGb: 5 } }],
      disk: async () => ({ freeBytes, totalBytes: null }),
    }).of('running', 'yamnet-onnx')
    // Without its labels every class is a number, and every audio label is lost.
    await expect(ensureYamnetFiles(modelsDir, room)).rejects.toThrow(
      /no room for dominevo-yamnet-labels\.json on node attic/,
    )
    // Nothing says that the model stays in use: it does not.
    expect(warn).not.toHaveBeenCalled()
    freeBytes = 100 * 1024 ** 3
    expect(await ensureYamnetFiles(modelsDir, room)).toEqual({
      modelPath: onnx(),
      labelsPath: labels(),
    })
    expect(fs.existsSync(labels())).toBe(true)
  })

  it('stays on the older model without room for the newer one when its labels are there', async () => {
    fs.writeFileSync(onnx(), 'OLD')
    fs.writeFileSync(labels(), '[]')
    serve()
    const keptOldCopy = vi.fn()
    const full = new ModelFolderFullError({
      model: 'yamnet-onnx',
      nodeId: 'hub',
      needBytes: 1,
      keepFreeBytes: 1,
      freeBytes: 0,
    })
    const room = { use: 'running' as const, ensure: async () => Promise.reject(full), keptOldCopy }
    expect((await ensureYamnetFiles(modelsDir, room)).modelPath).toBe(onnx())
    expect(keptOldCopy).toHaveBeenCalledTimes(1)
  })
})
