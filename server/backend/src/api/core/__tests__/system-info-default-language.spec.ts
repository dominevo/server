import { describe, expect, it } from 'vitest'
import { buildSystemProvider } from '../cap-providers.js'

/** `system.info` carries the server-wide default language beside the hub name. */

const MANIFEST = {
  streaming: true,
  notifications: true,
  objectDetection: true,
  remoteAccess: true,
  agentCluster: true,
  smartHome: true,
  recordings: true,
  backup: true,
  repl: false,
}

function providerWith(rows: Record<string, unknown>, failing = false) {
  const registry = {
    getSingleton: (cap: string) =>
      cap === 'settings-store'
        ? {
            get: async (input: { key: string }) => {
              if (failing) throw new Error('store down')
              return rows[input.key]
            },
            set: async () => undefined,
          }
        : null,
    getCollectionEntries: () => [],
  }
  return buildSystemProvider({ getManifest: () => MANIFEST } as never, registry as never)
}

describe('system.info carries the default language', () => {
  it('unset: the shipped default (en)', async () => {
    const info = await providerWith({}).info(undefined)
    expect(info.defaultLanguage).toBe('en')
  })

  it('set: the stored locale, independent of the server name row', async () => {
    const info = await providerWith({
      'server.defaultLanguage': 'it',
      'server.name': 'Casa',
    }).info(undefined)
    expect(info.defaultLanguage).toBe('it')
    expect(info.serverName).toEqual({ name: 'Casa', isDefault: false })
  })

  it('a content language that is not a UI locale is kept', async () => {
    const info = await providerWith({ 'server.defaultLanguage': 'de' }).info(undefined)
    expect(info.defaultLanguage).toBe('de')
  })

  it('an unsupported stored value reads as the default', async () => {
    const info = await providerWith({ 'server.defaultLanguage': 'xx' }).info(undefined)
    expect(info.defaultLanguage).toBe('en')
  })

  it('an unreadable store answers null (unknown), never a made-up language', async () => {
    const info = await providerWith({}, true).info(undefined)
    expect(info.defaultLanguage).toBeNull()
  })
})
