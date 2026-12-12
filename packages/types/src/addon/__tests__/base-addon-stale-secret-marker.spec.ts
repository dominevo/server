import { z } from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { clearKnownSecrets } from '../../keychain/known-secrets.js'
import { makeSecretMarker } from '../../keychain/secret-marker.js'
import type { AddonContext } from '../../interfaces/addon.js'
import type { IScopedLogger } from '../../interfaces/logging.js'
import { BaseAddon } from '../base-addon.js'
import { newWorld, worldContext } from './keychain-world.js'

/**
 * A secret setting the addon REMOVED from its schema leaves its `secret://` marker in the stored
 * document. It must be ignored (no resolve, no error, no read warning), reported at debug level
 * once, and left in the store so a downgrade keeps its pointer.
 */
interface Config {
  apiKey: string
}
class KeyedAddon extends BaseAddon<Config> {
  constructor() {
    super({ apiKey: '' })
  }
  protected async onInitialize() {
    return []
  }
  readStore() {
    return this.context.settings?.readAddonStore() ?? Promise.resolve({})
  }
  readKey(key: string) {
    return this.context.settings?.readAddonStoreKeyResult?.(key)
  }
  private get context(): AddonContext {
    const ctx = this.ctx
    if (ctx === null) throw new Error('not initialized')
    return ctx
  }
}

const stateSchema = z.object({ token: z.string() })
/** Registers a durable-state key INSIDE onInitialize, the way a real addon does. */
class StatefulAddon extends KeyedAddon {
  protected async onInitialize() {
    this.state('session', stateSchema, { token: '' })
    return []
  }
}

interface LogLine {
  readonly level: 'debug' | 'warn' | 'error'
  readonly message: string
  readonly meta: string
}

function capture(ctx: AddonContext): {
  readonly ctx: AddonContext
  readonly lines: LogLine[]
} {
  const lines: LogLine[] = []
  const make = (level: LogLine['level']) => (message: string, extras?: { meta?: unknown }) => {
    lines.push({
      level,
      message,
      meta: JSON.stringify(extras?.meta ?? null),
    })
  }
  const logger: IScopedLogger = {
    debug: make('debug'),
    info: () => undefined,
    warn: make('warn'),
    error: make('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return { ctx: { ...ctx, logger }, lines }
}

const STALE_REF = 'secret://scraper/global/sonarrApiKey'
const LIVE_REF = 'secret://scraper/global/apiKey'

afterEach(() => clearKnownSecrets())

describe('a stored secret marker under a key the addon no longer declares', () => {
  it('is not resolved, logs no error or warning, is reported once at debug, and stays stored', async () => {
    const w = newWorld()
    w.store = {
      sonarrApiKey: makeSecretMarker(STALE_REF),
      apiKey: makeSecretMarker(LIVE_REF),
    }
    w.kc.set(LIVE_REF, { value: 'live-value', version: 1 })
    const { ctx, lines } = capture(worldContext(w, 'scraper'))
    const addon = new KeyedAddon()
    await addon.initialize(ctx)
    await addon.readStore()

    expect(addon.config.apiKey).toBe('live-value')
    expect(lines.filter((l) => l.level !== 'debug' && /secret/.test(l.message))).toEqual([])
    const reported = lines.filter((l) => l.level === 'debug' && l.meta.includes('sonarrApiKey'))
    expect(reported).toHaveLength(1)
    expect(reported[0]?.meta).not.toContain(STALE_REF)
    expect(w.store['sonarrApiKey']).toEqual(makeSecretMarker(STALE_REF))
  })

  it('is dropped from every returned blob and a single-key read answers absent', async () => {
    const w = newWorld()
    w.store = {
      sonarrApiKey: makeSecretMarker(STALE_REF),
      apiKey: makeSecretMarker(LIVE_REF),
    }
    w.kc.set(LIVE_REF, { value: 'live-value', version: 1 })
    const addon = new KeyedAddon()
    await addon.initialize(capture(worldContext(w, 'scraper')).ctx)

    const blob = await addon.readStore()
    expect(Object.keys(blob)).toEqual(['apiKey'])
    expect(await addon.readKey('sonarrApiKey')).toEqual({ kind: 'absent' })
    expect(await addon.readKey('apiKey')).toEqual({
      kind: 'present',
      value: 'live-value',
    })
    expect(w.store['sonarrApiKey']).toEqual(makeSecretMarker(STALE_REF))
  })

  it('treats a `key@node` variant of an undeclared key as stale too', async () => {
    const w = newWorld()
    w.store = { 'sonarrApiKey@hub': makeSecretMarker(STALE_REF) }
    const { ctx, lines } = capture(worldContext(w, 'scraper'))
    const addon = new KeyedAddon()
    await addon.initialize(ctx)

    expect(await addon.readStore()).toEqual({})
    expect(await addon.readKey('sonarrApiKey@hub')).toEqual({ kind: 'absent' })
    expect(lines.filter((l) => l.level !== 'debug' && /secret/.test(l.message))).toEqual([])
    expect(w.store['sonarrApiKey@hub']).toEqual(makeSecretMarker(STALE_REF))
  })

  it('does not call a durable-state key registered in onInitialize stale', async () => {
    const w = newWorld()
    const ref = 'secret://scraper/global/session'
    w.store = { session: makeSecretMarker(ref) }
    w.kc.set(ref, { value: 'x', version: 1 })
    const { ctx, lines } = capture(worldContext(w, 'scraper'))
    const addon = new StatefulAddon()
    await addon.initialize(ctx)

    expect(lines.filter((l) => /no longer declares/.test(l.message))).toEqual([])
    expect(lines.filter((l) => l.level !== 'debug' && /secret/.test(l.message))).toEqual([])
    expect(await addon.readKey('session')).toEqual({
      kind: 'present',
      value: 'x',
    })
  })

  it('still logs the error for a DECLARED secret that cannot be resolved', async () => {
    const w = newWorld()
    w.store = { apiKey: makeSecretMarker(LIVE_REF) }
    const { ctx, lines } = capture(worldContext(w, 'scraper'))
    const addon = new KeyedAddon()
    await addon.initialize(ctx)

    const errors = lines.filter((l) => l.level === 'error')
    expect(errors.map((l) => l.message)).toEqual([
      'secret unavailable — running without it, will retry',
    ])
    expect(errors[0]?.meta).toContain(LIVE_REF)
  })

  it('logs the deferred error for a declared secret when initialize throws', async () => {
    const w = newWorld()
    w.store = { apiKey: makeSecretMarker(LIVE_REF) }
    const { ctx, lines } = capture(worldContext(w, 'scraper'))
    class Failing extends KeyedAddon {
      protected async onInitialize(): Promise<never> {
        throw new Error('init boom')
      }
    }
    await expect(new Failing().initialize(ctx)).rejects.toThrow('init boom')

    const errors = lines.filter((l) => l.level === 'error')
    expect(errors.map((l) => l.message)).toEqual([
      'secret unavailable — running without it, will retry',
    ])
    expect(errors[0]?.meta).toContain(LIVE_REF)
  })

  it('logs (does not defer) a retry that runs after a failed initialize', async () => {
    const w = newWorld()
    w.store = { apiKey: makeSecretMarker(LIVE_REF) }
    const { ctx, lines } = capture(worldContext(w, 'scraper'))
    class Failing extends KeyedAddon {
      protected async onInitialize(): Promise<never> {
        throw new Error('init boom')
      }
      retry() {
        return this.resolveConfig()
      }
    }
    const addon = new Failing()
    await expect(addon.initialize(ctx)).rejects.toThrow('init boom')
    lines.length = 0
    await addon.retry()

    expect(lines.filter((l) => l.level === 'error').map((l) => l.message)).toEqual([
      'secret unavailable — running without it, will retry',
    ])
  })

  it('does not fail initialize when the post-init config pass cannot read the store', async () => {
    const w = newWorld()
    w.store = { apiKey: makeSecretMarker(LIVE_REF) }
    const base = worldContext(w, 'scraper')
    let armed = false
    const settings = base.settings
    if (settings === undefined) throw new Error('world has settings')
    const ctx: AddonContext = {
      ...base,
      settings: {
        ...settings,
        readAddonStore: async () => {
          if (armed) throw new Error('store boom')
          return settings.readAddonStore()
        },
      },
    }
    class Arming extends KeyedAddon {
      protected async onInitialize() {
        armed = true
        return []
      }
    }
    const { ctx: logged, lines } = capture(ctx)
    const addon = new Arming()
    await expect(addon.initialize(logged)).resolves.toBeDefined()
    expect(lines.some((l) => l.level === 'error' && /post-init/.test(l.message))).toBe(true)
  })
})
