/**
 * planning#1148 — an addon's `ctx.api` call to a `caller: 'required'` method carries no caller
 * (only the hub tRPC router derives one from a session). The provider read `caller.userId` and
 * crashed with a TypeError; the addon's link chain now refuses it by name, before any provider.
 */
import { describe, it, expect, vi } from 'vitest'
import { createTRPCClient } from '@trpc/client'
import type { TRPCLink } from '@trpc/client'
import type { AnyRouter } from '@trpc/server'
import { callerRequiredLink, CallerRequiredError } from '../../moleculer/caller-required-link.js'
import { localProviderLink } from '../../moleculer/trpc-links.js'

interface Api {
  readonly mediaLibrary: {
    readonly getItem: { query(input: { itemId: string; caller?: unknown }): Promise<string> }
  }
  readonly detector: { readonly ping: { query(input: { n: number }): Promise<string> } }
}

function build(withGuard: boolean) {
  const warn = vi.fn()
  const getItem = vi.fn(
    (input: { caller: { userId: string } }) => `item for ${input.caller.userId}`,
  )
  const ping = vi.fn(() => 'pong')
  const providers: Record<string, object> = { 'media-library': { getItem }, detector: { ping } }
  const local = localProviderLink({
    getByName: (cap: string) => providers[cap] ?? null,
  })
  const links: Array<TRPCLink<AnyRouter>> = withGuard
    ? [callerRequiredLink({ addonId: 'series-scraper', logger: () => ({ warn }) }), local]
    : [local]
  const api = createTRPCClient({ links }) as unknown as Api
  return { api, warn, getItem }
}

describe('callerRequiredLink', () => {
  it('without the guard the provider is reached and crashes on the missing caller (the bug)', async () => {
    const { api, getItem } = build(false)
    await expect(api.mediaLibrary.getItem.query({ itemId: 'a' })).rejects.toThrow(/userId/)
    expect(getItem).toHaveBeenCalledTimes(1)
  })

  it('refuses a caller-required method called without a caller, by name, provider never called', async () => {
    const { api, getItem, warn } = build(true)
    const err = await api.mediaLibrary.getItem.query({ itemId: 'a' }).catch((e: unknown) => e)
    expect(String(err)).toContain(
      'method media-library.getItem needs a user session; it was called without a caller from addon series-scraper',
    )
    expect(getItem).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('media-library.getItem'),
      expect.objectContaining({ tags: { addonId: 'series-scraper' } }),
    )
  })

  it('refuses a malformed caller too (no invented identity)', async () => {
    const { api, getItem } = build(true)
    await expect(
      api.mediaLibrary.getItem.query({ itemId: 'a', caller: { userId: '' } }),
    ).rejects.toThrow(/needs a user session/)
    expect(getItem).not.toHaveBeenCalled()
  })

  it('lets a call that carries a caller through, and methods that need none', async () => {
    const { api, getItem } = build(true)
    await expect(
      api.mediaLibrary.getItem.query({ itemId: 'a', caller: { userId: 'u1', isAdmin: false } }),
    ).resolves.toBe('item for u1')
    await expect(api.detector.ping.query({ n: 1 })).resolves.toBe('pong')
    expect(getItem).toHaveBeenCalledTimes(1)
  })

  it('exposes a typed error', () => {
    const e = new CallerRequiredError('c', 'm', 'a')
    expect(e.reason).toBe('caller-required')
  })
})
