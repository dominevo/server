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
import type {
  IEventBus,
  IScopedLogger,
  ModelCatalogEntry,
  PipelineDefaultStep,
  SystemEvent,
} from '@dominevo/types'
import { createModelRooms } from '@dominevo/types/node'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EngineFactory } from '../engine/engine-factory.js'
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

function world(eventBus: IEventBus | null = null): DetectionPipelineProvider {
  const provider = new DetectionPipelineProvider(
    { readAddonStore: async () => ({}), writeAddonStore: async () => undefined },
    modelsDir,
    logger,
    eventBus,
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

it('starts the engine without the one model that has no room, and fetches it once space is freed', async () => {
  const PLATE: ModelCatalogEntry = {
    ...MODEL,
    id: 'plate-model',
    formats: { onnx: { url: 'https://example.com/plate-model.onnx', sizeMB: 100 } },
  }
  const FACE: ModelCatalogEntry = {
    ...MODEL,
    id: 'face-model',
    formats: { onnx: { url: 'https://example.com/face-model.onnx', sizeMB: 1 } },
  }
  const steps: PipelineDefaultStep[] = [
    {
      ...STEP,
      children: [
        { ...STEP, addonId: 'plate-detection', modelId: PLATE.id },
        { ...STEP, addonId: 'face-detection', modelId: FACE.id },
      ],
    },
  ]
  fs.writeFileSync(path.join(modelsDir, 'root-model.onnx'), 'weights')
  // 1 GiB stays free: there is room for the face model and not for the plate one.
  freeBytes = GIB + 10 * 1024 ** 2
  const provider = world()
  const engine = { runtime: 'python', backend: 'onnx', format: 'onnx', device: 'cpu' } as const
  provider['currentEngine'] = engine
  provider['nodeDefaultSteps'] = async () => steps
  provider['resolveModelEntry'] = async (_step, modelId) =>
    [MODEL, PLATE, FACE].find(({ id }) => id === modelId)
  provider['verifyEngine'] = async () => undefined
  provider['startProvisioningForCurrentEngine']()
  await vi.waitFor(() =>
    expect(['ready', 'failed']).toContain(provider.getEngineProvisioning().state),
  )
  expect(provider.getEngineProvisioning().state).toBe('ready')
  await expect(provider.assertEngineReady()).resolves.toBeUndefined()
  expect(fs.readdirSync(modelsDir).sort()).toEqual(['face-model.onnx', 'root-model.onnx'])
  expect(warn).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      meta: expect.objectContaining({
        step: 'plate-detection',
        modelId: 'plate-model',
        nodeId: 'attic',
        needBytes: 100 * 1024 ** 2,
        keepFreeBytes: GIB,
        freeBytes,
      }),
    }),
  )

  // The dispatches load what is there, and the back-off of the model asks for it again.
  const factory = new EngineFactory({ engine, modelsDir, logger, pythonPath: '' })
  const loaded = new Set<string>()
  factory.needsPoolUpdate = (step) => !loaded.has(step.addonId)
  factory.loadAdditional = async (added) => added.forEach((step) => void loaded.add(step.addonId))
  const dispatch = async () =>
    (await provider['loadDispatchModels'](steps, factory, 'onnx', {}, 'partial')).map(
      (failure) => failure.step.addonId,
    )
  let clock = Date.now()
  const time = vi.spyOn(Date, 'now').mockImplementation(() => clock)
  try {
    expect(await dispatch()).toEqual(['plate-detection'])
    expect([...loaded]).toEqual(['object-detection', 'face-detection'])
    freeBytes = 10 * GIB
    clock += 10 * 60_000
    expect(await dispatch()).toEqual([])
    expect(loaded.has('plate-detection')).toBe(true)
  } finally {
    time.mockRestore()
  }
})

it('says why the engine has no root detector, and clears it when the model arrives', async () => {
  freeBytes = GIB / 2
  const provider = world()
  provider['currentEngine'] = { runtime: 'python', backend: 'onnx', format: 'onnx', device: 'cpu' }
  provider['nodeDefaultSteps'] = async () => [STEP]
  provider['verifyEngine'] = async () => undefined
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    provider['startProvisioningForCurrentEngine']()
    await vi.waitFor(() =>
      expect(['ready', 'failed']).toContain(provider.getEngineProvisioning().state),
    )
    expect(provider.getEngineProvisioning()).toMatchObject({
      state: 'failed',
      error: expect.stringMatching(/no room for root-model on node attic/),
    })
    freeBytes = 10 * GIB
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.waitFor(() => expect(provider.getEngineProvisioning().state).toBe('ready'))
    expect(provider.getEngineProvisioning().error).toBeUndefined()
    expect(onDisk()).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it('does not run a classifier without the labels that have no room', async () => {
  const classifier: ModelCatalogEntry = {
    ...MODEL,
    formats: {
      onnx: { url: 'https://example.com/root-model.onnx', sizeMB: 100, revision: 'r2' },
    },
    extraFiles: [
      { url: 'https://example.com/l.json', filename: 'root-model-labels.json', sizeMB: 0 },
    ],
  }
  fs.writeFileSync(path.join(modelsDir, 'root-model.onnx'), 'old weights')
  freeBytes = GIB / 2
  const provider = world()
  provider['resolveModelEntry'] = async () => classifier
  await expect(provider['ensureStepModelArtifact'](STEP, 'onnx')).rejects.toThrow(
    /no room for root-model-labels\.json on node attic/,
  )
  freeBytes = 10 * GIB
  await provider['ensureStepModelArtifact'](STEP, 'onnx')
  expect(fs.existsSync(path.join(modelsDir, 'root-model-labels.json'))).toBe(true)
})

it('still fails the engine on a download that fails for another reason', async () => {
  freeBytes = 10 * GIB
  const provider = world()
  provider['nodeDefaultSteps'] = async () => [STEP]
  provider['downloadWithRetry'] = async () => {
    throw new Error('503')
  }
  await expect(provider['ensureModelsForCurrentSteps']('onnx')).rejects.toThrow('503')
})

it('tells an update somebody asked for as refused, and never as downloaded', async () => {
  fs.writeFileSync(path.join(modelsDir, 'root-model.onnx'), 'old weights')
  freeBytes = 2 * GIB
  const progress: unknown[] = []
  const provider = world({
    emit: (event: SystemEvent) => void progress.push(event.data['progress']),
    subscribe: () => () => undefined,
    getRecent: () => [],
  })
  provider['resolveModelEntry'] = async () => ({
    ...MODEL,
    formats: {
      onnx: { url: 'https://example.com/root-model.onnx', sizeMB: 100, revision: 'r2' },
    },
  })
  await expect(
    provider.downloadModel({ addonId: STEP.addonId, modelId: MODEL.id, format: 'onnx' }),
  ).rejects.toThrow(/no room for root-model on node attic/)
  expect(progress).toEqual([0, -1])
  // The copy that works is still there for the cameras.
  expect(onDisk()).toBe(true)
})

it('holds the limit in full for a download somebody asked for', async () => {
  freeBytes = 2 * GIB
  await expect(
    world().downloadModel({ addonId: STEP.addonId, modelId: MODEL.id, format: 'onnx' }),
  ).rejects.toThrow(/5\.0 GB must stay free/)
  expect(onDisk()).toBe(false)
})
