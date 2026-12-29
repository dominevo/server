/**
 * Detection must not stop because of the free space limit (planning#1693, D1322): a model a camera
 * uses is fetched below the administrator's limit, down to 1 GiB; one somebody asked for is not; a
 * refusal names the model and the node after ONE attempt, and freed space heals it.
 *
 * The real provider and the real downloader; only the disk, the network and the catalog are fakes.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger, ModelCatalogEntry, PipelineDefaultStep } from '@dominevo/types'
import { createModelRooms } from '@dominevo/types/node'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DetectionPipelineProvider } from '../provider.js'

const GIB = 1024 ** 3
const MODEL: ModelCatalogEntry = {
  id: 'root-model',
  name: 'Root',
  description: 'root',
  inputSize: { width: 1, height: 1 },
  labels: [],
  formats: { onnx: { url: 'https://example.com/root-model.onnx', sizeMB: 100 } },
}
const STEP: PipelineDefaultStep = {
  addonId: 'object-detection',
  addonName: 'Objects',
  slot: 'detector',
  modelId: MODEL.id,
  enabled: true,
  settings: {},
  children: [],
  inputClasses: [],
  outputClasses: [],
}

let modelsDir = ''
let freeBytes = 0
let fetches = 0
const warn = vi.fn()
const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

function world(): DetectionPipelineProvider {
  const provider = new DetectionPipelineProvider(
    { readAddonStore: async () => ({}), writeAddonStore: async () => undefined },
    modelsDir,
    logger,
  )
  provider['resolveModelEntry'] = async () => MODEL
  provider['modelRooms'] = createModelRooms({
    modelsDir,
    nodeId: 'attic',
    logger,
    // The administrator's limit on this node: 5 GB.
    locations: async () => [{ nodeId: 'attic', config: { minFreeGb: 5 } }],
    disk: async () => ({ freeBytes, totalBytes: 100 * GIB }),
  })
  return provider
}

beforeEach(() => {
  modelsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-room-'))
  fetches = 0
  warn.mockClear()
  vi.stubGlobal('fetch', async () => {
    fetches += 1
    return new Response('weights')
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(modelsDir, { recursive: true, force: true })
})

const onDisk = () => fs.existsSync(path.join(modelsDir, 'root-model.onnx'))

it('loads the model a camera uses below the limit, and warns', async () => {
  freeBytes = 2 * GIB
  await world()['ensureStepModelArtifact'](STEP, 'onnx')
  expect(onDisk()).toBe(true)
  expect(warn).toHaveBeenCalledTimes(1)
})

it('refuses it by name under 1 GiB after one attempt, and heals when space is freed', async () => {
  freeBytes = GIB / 2
  const provider = world()
  await expect(provider['ensureStepModelArtifact'](STEP, 'onnx')).rejects.toThrow(
    /no room for root-model on node attic/,
  )
  expect(fetches).toBe(0)
  // No "retrying" line: a full disk is not a network fault.
  expect(warn).not.toHaveBeenCalled()
  freeBytes = 10 * GIB
  await provider['ensureStepModelArtifact'](STEP, 'onnx')
  expect(onDisk()).toBe(true)
})

it('holds the limit in full for a download somebody asked for', async () => {
  freeBytes = 2 * GIB
  await expect(
    world().downloadModel({ addonId: STEP.addonId, modelId: MODEL.id, format: 'onnx' }),
  ).rejects.toThrow(/5\.0 GB must stay free/)
  expect(onDisk()).toBe(false)
})
