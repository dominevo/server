/** What the hub really registers for the Chat app: the addon started, its provider asked. */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IAppSourceProvider } from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AiAddon } from '../addon.js'
import { makeFakeRecords } from './support/fake-records.js'

const { readPluginVersion } = vi.hoisted(() => ({ readPluginVersion: vi.fn(() => '1.0.0+built') }))
vi.mock('../plugin-version.js', async (original) => ({
  ...(await original<typeof import('../plugin-version.js')>()),
  readPluginVersion,
}))
vi.mock('../assembly.js', () => ({ assembleAi: () => Promise.resolve({ registrations: [] }) }))

let dir: string
let addon: AiAddon
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ai-chat-app-'))
  addon = new AiAddon()
})
afterEach(async () => {
  await addon.shutdown()
  rmSync(dir, { recursive: true, force: true })
})

const isAppSource = (provider: object): provider is IAppSourceProvider => 'listApps' in provider

async function appSourceOn(localNodeId: string): Promise<IAppSourceProvider | null> {
  const started = await addon.initialize({
    ...fakeAddonContext({ id: 'ai', localNodeId }),
    nodeDataDir: dir,
    records: makeFakeRecords().records,
  })
  const found = started?.providers?.find(({ capability }) => capability.name === 'app-source')
  return found !== undefined && isAppSource(found.provider) ? found.provider : null
}

describe('the Chat app of the hub', () => {
  it('is declared to nobody while it is off, built or not, and its bundles are not read', async () => {
    const source = await appSourceOn('hub')
    expect(await source?.listApps()).toEqual([])
    expect(readPluginVersion).not.toHaveBeenCalled()
  })

  it('an agent has none', async () => {
    expect(await appSourceOn('agent-1')).toBeNull()
  })
})
