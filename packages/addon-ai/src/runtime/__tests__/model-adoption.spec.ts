import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ModelAdoption } from '../model-adoption.js'
import type { ModelPlan, PlannedFile } from '../model-plan.js'

const quietLogger: IScopedLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => quietLogger,
  withTags: () => quietLogger,
}

function planOfFile(modelId: string, file: PlannedFile): ModelPlan {
  return { modelId, engine: 'llama-cpp', files: [file] }
}

let modelsDir = ''
beforeEach(() => {
  modelsDir = mkdtempSync(path.join(tmpdir(), 'model-adoption-'))
})
afterEach(() => {
  rmSync(modelsDir, { recursive: true, force: true })
})

describe('ModelAdoption', () => {
  it('does not make a model with no former name wait for a file that is still being read', async () => {
    writeFileSync(path.join(modelsDir, 'projector.gguf'), 'x')
    const adoption = new ModelAdoption({
      nodeId: 'node-1',
      modelsDir,
      logger: quietLogger,
      sha256: () => new Promise<string>(() => {}),
    })
    const projector: PlannedFile = {
      url: 'https://models.example/projector.gguf',
      filename: 'seeing-projector.gguf',
      sizeBytes: 1,
      sha256: 'aa',
      formerNames: ['projector.gguf'],
    }
    const weights: PlannedFile = {
      url: 'https://models.example/text.gguf',
      filename: 'text.gguf',
      sizeBytes: 1,
      sha256: 'bb',
    }
    void adoption.adopt(planOfFile('seeing', projector), [projector])

    await expect(adoption.adopt(planOfFile('text', weights), [weights])).resolves.toBeUndefined()
  }, 2_000)
})
