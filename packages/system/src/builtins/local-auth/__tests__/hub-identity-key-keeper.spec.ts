import type { KeychainResolveEntry, SecretsAccess } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearProcessHubIdentity,
  getProcessHubIdentityState,
  HUB_IDENTITY_KEY_REF,
} from '../../../auth/hub-identity-key.js'
import { HubIdentityKeyKeeper } from '../hub-identity-key-keeper.js'

/** A keychain that keeps what is put in it, unless the test locks or empties it. */
function scriptedSecrets() {
  let stored: string | null = null
  let locked = false
  const handlers = new Set<(ref: string) => void>()
  const put = vi.fn(async (_ref: string, value: string) => {
    if (locked) throw new Error('keychain locked')
    stored = value
    return 1
  })
  const answer = (): KeychainResolveEntry => {
    if (locked) return { kind: 'unavailable', reason: 'key-missing' }
    return stored === null ? { kind: 'missing' } : { kind: 'value', value: stored, version: 1 }
  }
  const access: SecretsAccess = {
    owner: 'system',
    ref: () => HUB_IDENTITY_KEY_REF,
    resolve: async (refs) => Object.fromEntries(refs.map((ref) => [ref, answer()])),
    put,
    delete: async () => 0,
    state: async () => ({ state: 'ready' }),
    onChange: (handler) => {
      handlers.add(handler)
      return () => handlers.delete(handler)
    },
    forOwner: null,
  }
  return {
    access,
    put,
    lock: (value: boolean) => {
      locked = value
    },
    reset: () => {
      stored = null
      for (const handler of handlers) handler(HUB_IDENTITY_KEY_REF)
    },
    fire: () => {
      for (const handler of handlers) handler(HUB_IDENTITY_KEY_REF)
    },
  }
}

function setup() {
  const secrets = scriptedSecrets()
  const cluster: Record<string, unknown> = {}
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const keeper = new HubIdentityKeyKeeper({
    secrets: secrets.access,
    readSection: async () => ({ ...cluster }),
    writeSection: async (_section, patch) => {
      Object.assign(cluster, patch)
    },
    logger,
    retryMs: 1_000,
  })
  return { secrets, logger, keeper }
}

function keyId(): string | null {
  const state = getProcessHubIdentityState()
  return state.state === 'ready' ? state.identity.keyId : null
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  clearProcessHubIdentity()
})

describe('HubIdentityKeyKeeper', () => {
  it('without a keychain in this process there is no identity', async () => {
    const { logger } = setup()
    const keeper = new HubIdentityKeyKeeper({
      secrets: null,
      readSection: async () => ({}),
      writeSection: async () => undefined,
      logger,
    })
    await keeper.start()
    expect(getProcessHubIdentityState().state).toBe('unavailable')
  })

  it('a locked keychain gives no identity and no new key; the stored one is there after the unlock', async () => {
    const { secrets, logger, keeper } = setup()
    secrets.lock(true)
    await keeper.start()
    expect(keyId()).toBeNull()
    expect(secrets.put).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(logger.error).toHaveBeenCalledTimes(1)
    secrets.lock(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(keyId()).not.toBeNull()
    keeper.stop()
  })

  it('a reset of the keychain gives a new key, once, and names the old one', async () => {
    const { secrets, keeper } = setup()
    await keeper.start()
    const old = keyId()
    secrets.reset()
    secrets.fire()
    await vi.advanceTimersByTimeAsync(0)
    const state = getProcessHubIdentityState()
    if (state.state !== 'ready') throw new Error(state.reason)
    expect(state.identity.keyId).not.toBe(old)
    expect(state.identity.retired).toEqual([old])
    expect(secrets.put).toHaveBeenCalledTimes(2)
    keeper.stop()
  })

  it('keeps the key that works while the keychain cannot be read, and asks again', async () => {
    const { secrets, keeper } = setup()
    await keeper.start()
    const old = keyId()
    secrets.lock(true)
    secrets.reset()
    await vi.advanceTimersByTimeAsync(0)
    expect(keyId()).toBe(old)
    secrets.lock(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(keyId()).not.toBe(old)
    keeper.stop()
  })

  it('does nothing any more after stop', async () => {
    const { secrets, keeper } = setup()
    secrets.lock(true)
    await keeper.start()
    keeper.stop()
    secrets.lock(false)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(keyId()).toBeNull()
  })
})
