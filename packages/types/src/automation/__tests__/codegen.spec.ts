// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { generateAutomationBlock } from '../codegen.js'
import type { AutomationRecipe } from '../recipe.js'
import { NIGHT_CLOSE_AND_ARM } from './recipe.spec.js'

const GEN = generateAutomationBlock({ name: 'Notte: chiudi e arma', recipe: NIGHT_CLOSE_AND_ARM })

describe('generated block — the contract the runner enforces', () => {
  it('satisfies the block contract the package wrapper checks by name', () => {
    expect(GEN).toContain('export default function block(ctx: AddonContext)')
    // what `runAutomation` returns is what stops it (`run-automation.spec.ts`)
    expect(GEN).toMatch(
      /\n {2}return runAutomation\(automationHostOf\(ctx\), AUTOMATION_RECIPE\)\n\}\n$/,
    )
  })

  it('never emits a dynamic evaluation path', () => {
    for (const banned of ['eval(', 'new Function', 'node:vm', 'require(']) {
      expect(GEN).not.toContain(banned)
    }
  })

  it('carries the recipe as the authored artefact so the editor can round-trip', () => {
    expect(GEN).toContain('AUTOMATION_RECIPE')
    const match = GEN.match(/const AUTOMATION_RECIPE = (\{[\s\S]*?\}) as const/)
    expect(match).not.toBeNull()
    expect(JSON.parse(match![1]!)).toEqual(NIGHT_CLOSE_AND_ARM)
  })
})

describe('what the text holds', () => {
  const textOf = (actions: AutomationRecipe['actions']): string =>
    generateAutomationBlock({ name: 'x', recipe: { when: { kind: 'manual' }, actions } })
  const command = (actionId: string): AutomationRecipe['actions'][number] => ({
    kind: 'command',
    target: { kind: 'devices', ids: [7] },
    actionId,
  })

  /**
   * A block that imports a scheduler spawns and dies in a crash loop, and `coreBlocks.compile`
   * answers ok for it: the text and the engine it calls import nothing else.
   */
  it('imports only what a block can resolve, and so does the engine', () => {
    const importsOf = (text: string) => [...text.matchAll(/ from '([^']+)'/g)].map((m) => m[1])
    expect(importsOf(GEN)).toEqual(['@dominevo/types', '@dominevo/types'])
    const engine = path.join(import.meta.dirname, '..', 'run')
    const outside = readdirSync(engine).flatMap((file) =>
      importsOf(readFileSync(path.join(engine, file), 'utf8')).filter(
        (from) => !from?.startsWith('.'),
      ),
    )
    expect(outside).toEqual([])
  })

  it('names an action by its id; its cap and method are found when it runs', () => {
    const text = textOf([command('lock.lock')])
    expect(text).toContain('"actionId": "lock.lock"')
    expect(text).not.toMatch(/lock-control|lockControl/)
  })

  it('is written for an action the vocabulary no longer knows, too', () => {
    expect(textOf([command('cover.renamed')])).toContain('"actionId": "cover.renamed"')
  })
})

describe('refusals', () => {
  it('refuses to generate from an out-of-bounds recipe', () => {
    const tooDeep: AutomationRecipe = {
      ...NIGHT_CLOSE_AND_ARM,
      when: {
        kind: 'all',
        children: [
          {
            kind: 'all',
            children: [
              {
                kind: 'all',
                children: [
                  { kind: 'all', children: [{ kind: 'all', children: [{ kind: 'manual' }] }] },
                ],
              },
            ],
          },
        ],
      },
    }
    expect(() => generateAutomationBlock({ name: 'x', recipe: tooDeep })).toThrow()
  })
})
