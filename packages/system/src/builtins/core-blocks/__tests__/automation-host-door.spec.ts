/** How `core-blocks` reaches the host: through the registry, stating itself, never `ctx.api`. */
import type { IAutomationHostProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { automationHostDoor } from '../automation-host-door.js'

describe('the door to the automation host', () => {
  const calls: unknown[] = []
  const provider: IAutomationHostProvider = {
    ping: async (input) => {
      calls.push(input)
      return { instanceId: 'i1' }
    },
    applyBlocks: async (input) => {
      calls.push(input.callerAddonId)
      return { acted: true, blocks: [], runningBlockIds: [] }
    },
  }

  it('states core-blocks on every call', async () => {
    calls.length = 0
    const door = automationHostDoor({
      provider: () => provider,
      restartRunner: async () => ({ success: true }),
    })
    await door.ping()
    await door.apply({ storeLoaded: true, blocks: [], restartBlockIds: [] })
    expect(calls).toEqual([{ callerAddonId: 'core-blocks' }, 'core-blocks'])
  })

  it('a restart that did not happen is an error; a missing host too', async () => {
    const restarted: string[] = []
    const door = automationHostDoor({
      provider: () => null,
      restartRunner: async (name) => {
        restarted.push(name)
        return { success: false, reason: 'not found' }
      },
    })
    await expect(door.restart()).rejects.toThrow('not found')
    expect(restarted).toEqual(['automation-host'])
    await expect(door.ping()).rejects.toThrow('no automation host is registered')
  })
})
