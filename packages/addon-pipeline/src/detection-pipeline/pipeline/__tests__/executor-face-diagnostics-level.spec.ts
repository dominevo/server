/**
 * Per-face diagnostics that fire on ordinary frames are debug, not warn: a face under the
 * embedding score floor is a policy drop, and an accepted face is not a fault. Real failures
 * (a face too small, a landmark floor) keep their warn.
 */
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type {
  EngineOutput,
  IInferenceEngine,
  IScopedLogger,
  InferenceInput,
  StepDefinition,
} from '@dominevo/types'
import { PipelineExecutor } from '../executor.js'
import type { ExecutableStep } from '../tree-builder.js'

const W = 640
const H = 480

const detector: StepDefinition = {
  id: 'diag-face-detection',
  name: 'd',
  slot: 'detector',
  postprocessor: 'scrfd',
  extractMode: 'full-frame',
  inputClasses: null,
  outputClasses: ['face'],
  models: [
    { id: 'det', name: 'det', description: '', formats: {}, inputSize: { width: 640, height: 640 }, labels: [] },
  ],
  defaultModelId: 'det',
  defaultConfidence: 0,
}

const embedder: StepDefinition = {
  id: 'diag-face-embedding',
  name: 'e',
  slot: 'classifier',
  postprocessor: 'arcface',
  extractMode: 'crop-roi',
  inputClasses: ['face'],
  outputClasses: ['identity'],
  models: [
    {
      id: 'arc',
      name: 'arc',
      description: '',
      formats: {},
      inputSize: { width: 112, height: 112 },
      labels: [],
      faceAlignment: true,
    },
  ],
  defaultModelId: 'arc',
  defaultConfidence: 0,
}

function face(size: number) {
  const cx = W / 2
  const cy = H / 2
  const h = size / 2
  return {
    class: 'face',
    score: 0.95,
    bbox: [cx - h, cy - h, cx + h, cy + h] as [number, number, number, number],
    landmarks: [
      { x: cx - size * 0.2, y: cy - size * 0.1 },
      { x: cx + size * 0.2, y: cy - size * 0.1 },
      { x: cx, y: cy + size * 0.05 },
      { x: cx - size * 0.15, y: cy + size * 0.2 },
      { x: cx + size * 0.15, y: cy + size * 0.2 },
    ],
  }
}

interface Line {
  readonly level: string
  readonly message: string
  readonly extras: unknown
}

async function run(settings: Record<string, unknown>): Promise<Line[]> {
  const lines: Line[] = []
  const at =
    (level: string) =>
    (message: string, extras?: unknown): void => {
      lines.push({ level, message, extras })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  const engine = (infer: (i: InferenceInput) => Promise<EngineOutput>): IInferenceEngine =>
    Object.assign(Object.create(null), { runtime: 'onnx', device: 'cpu', dispose: async () => {}, infer })
  const child: ExecutableStep = {
    stepId: 'diag-face-embedding',
    definition: embedder,
    engine: engine(async () => ({
      structured: { kind: 'embedding', embedding: [3, 4], embeddingNorm: [0.6, 0.8] },
      inferenceMs: 1,
    })),
    modelId: 'arc',
    inputClasses: ['face'],
    enabled: true,
    children: [],
    settings,
  }
  const root: ExecutableStep = {
    stepId: 'diag-face-detection',
    definition: detector,
    engine: engine(async () => ({
      structured: { kind: 'detections', detections: [face(100)] },
      inferenceMs: 1,
    })),
    modelId: 'det',
    inputClasses: [],
    enabled: true,
    children: [child],
  }
  const jpeg = await sharp({
    create: { width: W, height: H, channels: 3, background: { r: 90, g: 90, b: 90 } },
  })
    .jpeg()
    .toBuffer()
  const executor = new PipelineExecutor({ engineRuntime: 'test', logger })
  await executor.run(
    { roots: [root] },
    { kind: 'jpeg', data: jpeg },
    async () => jpeg,
    W,
    H,
    102,
    undefined,
    vi.fn(async () => ({ bytes: new Uint8Array(400 * 400 * 3).fill(120), width: 400, height: 400 })),
  )
  return lines
}

describe('face diagnostics level', () => {
  it('a face below the embedding score floor is debug, tagged with the device', async () => {
    const lines = await run({ minParentScore: 0.99 })
    expect(lines.filter((l) => l.level === 'warn')).toEqual([])
    const floor = lines.find((l) => l.message.includes('below the embedding score floor'))
    expect(floor?.level).toBe('debug')
    expect(JSON.stringify(floor?.extras)).toContain('"tags":{"deviceId":102}')
  })

  it('an accepted face is debug, not warn', async () => {
    const lines = await run({})
    expect(lines.filter((l) => l.level === 'warn')).toEqual([])
    expect(lines.find((l) => l.message.startsWith('face embed accepted'))?.level).toBe('debug')
  })
})
