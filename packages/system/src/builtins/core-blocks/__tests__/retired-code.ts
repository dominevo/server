/** Automations as a release before D1315 stored them: "Run for…" steps, which no longer parse. */
import {
  AutomationRecipeSchema,
  codeFingerprint,
  findRecipeLiteralJson,
  generateAutomationBlock,
} from '@dominevo/types'
import type { CoreBlockRowBody } from '../record-kinds.js'

export const when = {
  kind: 'device-becomes',
  deviceId: 8,
  cap: 'motion',
  fieldPath: 'detected',
  becomes: true,
}

export type RunDuration = number | { readonly $var: string }

export const run = (ids: readonly number[], duration: RunDuration, unit = 'Minutes') => ({
  kind: 'command',
  target: { kind: 'devices', ids },
  actionId: `timedRun.runFor${unit}`,
  args: { duration },
})

/** Code as an earlier release generated it: today's text around the recipe in its old shape. */
export function oldCode(name: string, recipe: Readonly<Record<string, unknown>>): string {
  const code = generateAutomationBlock({
    name,
    recipe: AutomationRecipeSchema.parse({
      when,
      actions: [{ kind: 'command', target: { kind: 'devices', ids: [4] }, actionId: 'switch.on' }],
    }),
  })
  const json = findRecipeLiteralJson(code)
  if (json === null) throw new Error('setup: no recipe literal')
  return code.replace(json, () => JSON.stringify(recipe, null, 2))
}

export function blockRow(name: string, code: string, rest: object = {}): CoreBlockRowBody {
  return {
    name,
    enabled: true,
    updatedAt: 100,
    block: {
      name,
      code,
      enabled: true,
      createdAt: 1,
      updatedAt: 100,
      createdBy: 'test',
      generatedHash: codeFingerprint(code),
      mark: 'kept',
      ...rest,
    },
  }
}

export const recipeOf = (code: unknown): unknown => {
  const json = typeof code === 'string' ? findRecipeLiteralJson(code) : null
  return json === null ? null : JSON.parse(json)
}
