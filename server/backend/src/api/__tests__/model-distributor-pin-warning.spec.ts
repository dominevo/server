import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { clearHttpsListener } from '@dominevo/server/system'
import type { IScopedLogger, ModelCatalogEntry } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildModelDistributorProvider } from '../model-distributor'

const entry: ModelCatalogEntry = {
  id: 'ov-model',
  name: 'OV',
  description: '',
  inputSize: { width: 640, height: 640 },
  labels: [],
  formats: {
    openvino: {
      url: 'http://x/dominevo-ov-model.xml',
      sizeMB: 1,
      files: ['dominevo-ov-model.bin'],
    },
  },
}

function recordingLogger(warnings: string[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message) => {
      warnings.push(message)
    },
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

let dataDir: string
let previousData: string | undefined

beforeEach(() => {
  previousData = process.env['DOMINEVO_DATA']
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-distributor-pin-'))
  process.env['DOMINEVO_DATA'] = dataDir
  const models = path.join(dataDir, 'models')
  fs.mkdirSync(models, { recursive: true })
  fs.writeFileSync(path.join(models, 'dominevo-ov-model.xml'), 'x')
  fs.writeFileSync(path.join(models, 'dominevo-ov-model.bin'), 'x')
})

afterEach(() => {
  clearHttpsListener()
  if (previousData === undefined) delete process.env['DOMINEVO_DATA']
  else process.env['DOMINEVO_DATA'] = previousData
  fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('model distribution stages an https source (planning#1170)', () => {
  it('warns when the hub serves no certificate leaf', async () => {
    const warnings: string[] = []
    const logger = recordingLogger(warnings)
    const provider = buildModelDistributorProvider(
      null,
      { createLogger: () => logger },
      async () => 'https://hub.example:4443',
      () => null,
    )
    await provider
      .distributeModel({ targetNodeId: 'agent-a', modelId: 'ov-model', format: 'openvino', entry })
      .catch(() => undefined)
    expect(warnings.join(' ')).toMatch(/no certificate pin/)
  })
})
