import {
  type AutomationRecipe,
  AutomationTemplatePayloadSchema,
  capUnitResolver,
  codeFingerprint,
  ALL_CAPABILITY_DEFINITIONS,
  type CoreBlock,
  instanceCodeHash,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { automationTemplateInstancesOver } from '../automation-template-instances.js'
import { generatedHashOf, recipeWithoutDevice } from '../recipe-device-refs.js'
import { recordingLogger } from './fixtures.js'

/**
 * A stored block may hold a "Run code" step that names a part of the engine its own old text still
 * has: it runs. The generator refuses to write that step again (D1305), and what regenerates blocks
 * with nobody watching must leave such a block as it is and go on.
 */
const units = capUnitResolver(ALL_CAPABILITY_DEFINITIONS)
const LOST = 'await readField(1)'

/** What an earlier generator wrote: the same recipe under another text. */
function stored(recipe: AutomationRecipe): CoreBlock {
  const code = `const AUTOMATION_RECIPE = ${JSON.stringify(recipe, null, 2)} as const
export default function block(ctx) { /* the engine, as an earlier generator wrote it */ }
`
  return {
    id: 'b1',
    name: 'old',
    code,
    generatedHash: codeFingerprint(code),
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'test',
    status: 'running',
    lastChangedAt: 1,
  }
}

const command = {
  kind: 'command' as const,
  target: { kind: 'devices' as const, ids: [7] },
  actionId: 'switch.on',
}

describe('a stored block whose code step names what a new one cannot reach', () => {
  const recipe: AutomationRecipe = {
    when: { kind: 'manual' },
    actions: [command, { kind: 'code', code: LOST }],
  }

  it('gets no fingerprint at start, and does not stop the start', () => {
    expect(generatedHashOf('old', stored(recipe).code, units)).toBeNull()
  })

  it('is kept when a device it commands is deleted, with the reason', () => {
    const removal = recipeWithoutDevice({ kind: 'recipe', block: stored(recipe), recipe }, 7, units)
    expect(removal).toMatchObject({ kind: 'kept', why: 'unreadable' })
    expect(removal.kind === 'kept' && removal.detail).toContain('"readField"')
  })

  it('is left as it was when its template is saved, and the pass goes on', async () => {
    const payload = AutomationTemplatePayloadSchema.parse({
      version: 1,
      body: recipe,
      inputs: [],
      bindings: [],
    })
    const link = { templateId: 't1', values: {} }
    const codeHash = instanceCodeHash(stored({ ...recipe, template: link }).code)
    if (codeHash === null) throw new Error('setup: no literal')
    const instance = stored({ ...recipe, template: { ...link, codeHash } })
    const log = recordingLogger()
    const saved: string[] = []
    const instances = automationTemplateInstancesOver({
      blocks: () => [instance],
      saveCode: async (id) => void saved.push(id),
      logger: log.logger,
    })
    const result = await instances.reexpand('t1', payload)
    expect(result).toMatchObject({ failed: 1, updated: 0 })
    expect(saved).toEqual([])
    expect(JSON.stringify(log.lines)).toContain('readField')
  })
})
