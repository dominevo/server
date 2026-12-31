/**
 * The wiring of the builtin: each hosted block runs under its own identity (its calls and its log
 * lines), and shutting the addon down stops them all.
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  type AddonContext,
  AutomationRecipeSchema,
  type IAutomationHostProvider,
} from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { AutomationHostAddon } from '../automation-host.addon.js'

const recipe = AutomationRecipeSchema.parse({ when: { kind: 'manual' }, actions: [] })

function isHostProvider(value: unknown): value is IAutomationHostProvider {
  return typeof value === 'object' && value !== null && 'applyBlocks' in value
}

describe('automation-host addon', () => {
  it('runs each block as core-block-<id> and stops all on shutdown', async () => {
    const lines: string[] = []
    const actedAs: string[] = []
    const base = fakeAddonContext({ id: 'automation-host' })
    const context: AddonContext = {
      ...base,
      kernel: {
        ...base.kernel,
        actAs: (addonId) => {
          actedAs.push(addonId)
          const { logger } = fakeAddonContext({ id: addonId })
          const say = (message: string): void => void lines.push(`${addonId} ${message}`)
          return { api: base.api, logger: { ...logger, info: say } }
        },
      },
    }
    const addon = new AutomationHostAddon()
    const result = await addon.initialize(context)
    const provider = result?.providers?.[0]?.provider
    if (!isHostProvider(provider)) throw new Error('no automation-host provider registered')
    await expect(
      provider.applyBlocks({ storeLoaded: true, blocks: [], restartBlockIds: [] }),
    ).rejects.toThrow('answered to core-blocks alone')
    await expect(provider.ping({ callerAddonId: 'somebody' })).rejects.toThrow('core-blocks alone')
    const first = await provider.ping({ callerAddonId: 'core-blocks' })
    expect(await provider.ping({ callerAddonId: 'core-blocks' })).toEqual(first)
    await provider.applyBlocks({
      callerAddonId: 'core-blocks',
      storeLoaded: true,
      blocks: [{ id: 'a', name: 'A', updatedAt: 1, recipe }],
      restartBlockIds: [],
    })
    expect(actedAs).toEqual(['core-block-a'])
    await addon.shutdown()
    expect(lines.filter((line) => line.startsWith('core-block-a core block'))).toEqual([
      'core-block-a core block started',
      'core-block-a core block stopped',
    ])
  })

  it('refuses to start on a kernel that cannot call as a block', async () => {
    const context = fakeAddonContext({ id: 'automation-host' })
    await expect(new AutomationHostAddon().initialize(context)).rejects.toThrow(
      'cannot call as a core block',
    )
  })
})

const Manifest = z.object({
  dominevo: z.object({
    addons: z.array(
      z.object({ id: z.string(), execution: z.object({ group: z.string() }).partial().optional() }),
    ),
  }),
})

describe('automation-host manifest', () => {
  it('shares its runner with no other addon (D29)', async () => {
    const file = path.resolve(__dirname, '../../../../package.json')
    const { addons } = Manifest.parse(JSON.parse(await fs.readFile(file, 'utf-8'))).dominevo
    const own = addons.find((addon) => addon.id === 'automation-host')?.execution?.group
    expect(own).toBe('automation-host')
    expect(addons.filter((addon) => addon.execution?.group === own)).toHaveLength(1)
  })
})
