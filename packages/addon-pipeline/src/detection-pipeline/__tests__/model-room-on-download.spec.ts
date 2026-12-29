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
// eslint-disable-next-line no-restricted-imports -- the files of a model are the downloader's to name (build-time dep, as in the provider)
import { collectModelFiles } from '@dominevo/server/system/addon-utils'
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
import { getStepDefinition } from '../registry/step-definitions.js'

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
let started: DetectionPipelineProvider[] = []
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
  started.push(provider)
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
afterEach(async () => {
  await Promise.all(started.map((provider) => provider.shutdown()))
  started = []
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

/** A detector of the real catalog, complete on this node's disk. */
function putDetectorOnDisk(stepId = STEP.addonId): ModelCatalogEntry {
  const entry = getStepDefinition(stepId).models.find(
    ({ formats }) => formats.onnx !== undefined && !formats.onnx.isDirectory,
  )
  if (entry === undefined) throw new Error('no onnx detector in the catalog')
  for (const file of collectModelFiles(entry, 'onnx')) {
    fs.writeFileSync(path.join(modelsDir, file), '[]')
  }
  return entry
}

it('runs the detector of a camera while the node default and another have no room', async () => {
  const mine = putDetectorOnDisk()
  const other: ModelCatalogEntry = {
    ...MODEL,
    id: 'other-model',
    formats: { onnx: { url: 'https://example.com/other-model.onnx', sizeMB: 100 } },
  }
  freeBytes = GIB / 2
  const provider = world()
  const engine = { runtime: 'python', backend: 'onnx', format: 'onnx', device: 'cpu' } as const
  provider['currentEngine'] = engine
  provider['nodeDefaultSteps'] = async () => [STEP]
  provider['resolveModelEntry'] = async (_step, modelId) =>
    [MODEL, mine, other].find(({ id }) => id === modelId)
  provider['verifyEngine'] = async () => undefined
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    provider['startProvisioningForCurrentEngine']()
    await vi.waitFor(() =>
      expect(['ready', 'failed']).toContain(provider.getEngineProvisioning().state),
    )
    expect(provider.getEngineProvisioning()).toMatchObject({
      state: 'ready',
      configIssues: [expect.stringMatching(/^object-detection: no room for root-model on node/)],
    })
    expect(provider.getEngineProvisioning().error).toBeUndefined()

    const factory = new EngineFactory({ engine, modelsDir, logger, pythonPath: '' })
    const loaded = new Set<string>()
    factory.needsPoolUpdate = (step) => !loaded.has(step.modelId)
    factory.loadAdditional = async (added) => added.forEach((step) => void loaded.add(step.modelId))
    const dispatch = (modelId: string, deviceId: number) =>
      provider['loadDispatchModels'](
        [{ ...STEP, modelId }],
        factory,
        'onnx',
        { deviceId },
        'partial',
      )
    expect(await dispatch(mine.id, 1)).toEqual([])
    expect([...loaded]).toEqual([mine.id])
    // The camera whose own detector was refused is told why, on a line of its own.
    expect(await dispatch(other.id, 2)).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith(
      'model load for dispatch failed',
      expect.objectContaining({
        tags: { deviceId: 2 },
        meta: expect.objectContaining({ error: expect.stringMatching(/no room for other-model/) }),
      }),
    )

    // Still full: asked again, told once.
    const told = () => warn.mock.calls.filter(([line]) => /no room for the model/.test(line)).length
    await vi.advanceTimersByTimeAsync(5_000)
    expect(told()).toBe(1)
    expect(provider.getEngineProvisioning().configIssues).toHaveLength(1)

    freeBytes = 10 * GIB
    await vi.advanceTimersByTimeAsync(10_000)
    await vi.waitFor(() =>
      expect(provider.getEngineProvisioning()).not.toHaveProperty('configIssues'),
    )
    expect(onDisk()).toBe(true)
    expect(await dispatch(other.id, 2)).toEqual([])
    expect(provider.getEngineProvisioning().state).toBe('ready')
  } finally {
    vi.useRealTimers()
  }
})

it('fetches a model once for two that run it', async () => {
  freeBytes = 10 * GIB
  const provider = world()
  await Promise.all([
    provider['ensureStepModelArtifact'](STEP, 'onnx'),
    provider['ensureStepModelArtifact'](STEP, 'onnx'),
  ])
  expect(fetches).toBe(1)
})

it('says why the engine has no root detector, and clears it when the model arrives', async () => {
  freeBytes = GIB / 2
  // It finds parcels in a zone; no camera detects people or vehicles with it.
  putDetectorOnDisk('package-detection')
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
