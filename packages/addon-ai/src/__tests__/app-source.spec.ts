import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AppDeclarationSchema } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildChatApps, CHAT_APP_READY, CHAT_HOST_API, createChatAppSource } from '../app-source.js'

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('the Chat app declaration', () => {
  it('nobody sees the app while the hub cannot answer a chat', () => {
    expect(CHAT_APP_READY).toBe(false)
    expect(buildChatApps(CHAT_APP_READY, '1.0.0+abc')).toEqual([])
  })

  it('a ready app without its bundle is not declared', () => {
    expect(buildChatApps(true, null)).toEqual([])
  })

  it('ready and built: one app of the hub, for the people who may use the assistant', () => {
    const [app] = buildChatApps(true, '1.0.0+abc')
    expect(() => AppDeclarationSchema.parse(app)).not.toThrow()
    expect(app).toMatchObject({
      id: 'chat',
      adminOnly: false,
      requiresFeature: 'ai.assist',
      entry: { kind: 'rn-plugin', hostApi: CHAT_HOST_API, version: '1.0.0+abc' },
    })
  })

  it('off: the bundles are never read', async () => {
    const readVersion = vi.fn(() => '1.0.0+abc')
    const source = createChatAppSource({ ready: false, readVersion })
    expect(await source.listApps()).toEqual([])
    expect(readVersion).not.toHaveBeenCalled()
  })

  it('on: the bundles are read once, not at every question', async () => {
    const readVersion = vi.fn(() => '1.0.0+abc')
    const source = createChatAppSource({ ready: true, readVersion })
    expect(await source.listApps()).toHaveLength(1)
    expect(await source.listApps()).toHaveLength(1)
    expect(readVersion).toHaveBeenCalledTimes(1)
  })

  it('on and not built yet: looked for again', async () => {
    const readVersion = vi.fn<() => string | null>(() => null)
    const source = createChatAppSource({ ready: true, readVersion })
    expect(await source.listApps()).toEqual([])
    readVersion.mockReturnValue('1.0.0+abc')
    expect(await source.listApps()).toHaveLength(1)
  })

  it('declares the host API its entry file exports, and ships its icon', () => {
    expect(read('../rn-app/index.tsx')).toContain(`export const hostApi = ${CHAT_HOST_API}`)
    expect(read('../../assets/chat-icon.svg')).toContain('<svg')
  })
})
