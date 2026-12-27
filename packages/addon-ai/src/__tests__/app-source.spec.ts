import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AppDeclarationSchema, type AppPluginEntry } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildChatApps, CHAT_APP_READY, CHAT_HOST_API, createChatAppSource } from '../app-source.js'

const ENTRY: AppPluginEntry = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  hostApi: CHAT_HOST_API,
  version: '1.0.0+abc',
}

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('the Chat app declaration', () => {
  it('the app is on, and the switch still takes it away', () => {
    expect(CHAT_APP_READY).toBe(true)
    expect(buildChatApps(false, ENTRY)).toEqual([])
  })

  it('a ready app without its bundle is not declared', () => {
    expect(buildChatApps(true, null)).toEqual([])
  })

  it('ready and built: one app of the hub, for the people who may use the assistant', () => {
    const [app] = buildChatApps(true, ENTRY)
    expect(() => AppDeclarationSchema.parse(app)).not.toThrow()
    expect(app).toMatchObject({
      id: 'chat',
      adminOnly: false,
      requiresFeature: 'ai.assist',
      entry: ENTRY,
    })
  })

  it('off: the bundles are never read', async () => {
    const readEntry = vi.fn(() => ENTRY)
    const source = createChatAppSource({ ready: false, readEntry })
    expect(await source.listApps()).toEqual([])
    expect(readEntry).not.toHaveBeenCalled()
  })

  it('on: the bundles are read once, not at every question', async () => {
    const readEntry = vi.fn(() => ENTRY)
    const source = createChatAppSource({ ready: true, readEntry })
    expect(await source.listApps()).toHaveLength(1)
    expect(await source.listApps()).toHaveLength(1)
    expect(readEntry).toHaveBeenCalledTimes(1)
  })

  it('on and not built yet: looked for again', async () => {
    const readEntry = vi.fn<() => AppPluginEntry | null>(() => null)
    const source = createChatAppSource({ ready: true, readEntry })
    expect(await source.listApps()).toEqual([])
    readEntry.mockReturnValue(ENTRY)
    expect(await source.listApps()).toHaveLength(1)
  })

  it('declares the host API its entry file exports, and ships its icon', () => {
    expect(read('../rn-app/index.tsx')).toContain(`export const hostApi = ${CHAT_HOST_API}`)
    expect(read('../../assets/chat-icon.svg')).toContain('<svg')
  })
})
