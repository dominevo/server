/**
 * media-library, the per-person continuity methods (planning#1518): whose rows a call touches is
 * decided by the hub session. A `caller` written into the input never replaces the session's, for a
 * viewer and for an administrator alike. A stray `userId` key is not the router's to drop: the
 * provider ignores it (`continuity-provider.spec.ts` in the addon proves that).
 */
import { describe, expect, it, vi } from 'vitest'
import { buildCapRouterForTest, invokeProcedure, makeCtx, type TestRole } from './harness.js'

const VICTIM = 'victim'
const DEVICE = { id: 'device-0001', name: 'Living room tablet' }

const CALLS: readonly (readonly [string, Record<string, unknown>])[] = [
  ['getPlaybackPrefs', {}],
  ['setPlaybackPrefs', { values: { audioLanguage: 'it' }, onlyUnset: true }],
  ['getSeriesLanguage', { seriesId: 's1' }],
  ['setSeriesLanguage', { seriesId: 's1', subtitleMode: 'off' }],
  ['dismissContinue', { itemId: 'm1' }],
  ['setProgress', { itemId: 'm1', positionMs: 1, durationMs: 10, updatedAt: 5, device: DEVICE }],
]

interface Reached {
  readonly ok: boolean
  /** What the provider was handed; `undefined` when the call never reached it. */
  readonly seen: Record<string, unknown> | undefined
}

async function call(
  role: TestRole,
  method: string,
  input: Record<string, unknown>,
): Promise<Reached> {
  const spy = vi.fn(async (_input: Record<string, unknown>) => null)
  const provider = new Proxy({}, { get: () => spy })
  const router = buildCapRouterForTest('media-library', () => provider)
  const outcome = await invokeProcedure(router, method, makeCtx(role), input)
  return { ok: outcome.ok, seen: spy.mock.calls[0]?.[0] }
}

async function seenByProvider(
  role: TestRole,
  method: string,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { seen } = await call(role, method, input)
  if (seen === undefined) throw new Error(`${method} never reached the provider`)
  return seen
}

describe('media-library continuity: the person is the session, never the input', () => {
  for (const role of ['user', 'admin'] as const) {
    for (const [method, input] of CALLS) {
      it(`${method} as ${role}: the caller the provider gets is the session's, whatever the input says`, async () => {
        const honest = await seenByProvider(role, method, input)
        const spoofed = await seenByProvider(role, method, {
          ...input,
          userId: VICTIM,
          caller: { userId: VICTIM, isAdmin: true },
        })
        expect(honest['caller']).toMatchObject({ isAdmin: role === 'admin' })
        expect(spoofed['caller']).toEqual(honest['caller'])
        expect(JSON.stringify(spoofed['caller'])).not.toContain(VICTIM)
      })
    }
  }

  it('setProgress carries the device to the provider as it was sent', async () => {
    const seen = await seenByProvider('user', 'setProgress', CALLS[5]?.[1] ?? {})
    expect(seen['device']).toEqual(DEVICE)
  })

  it('a device id that is not a plain token, or a blank name, is refused before the provider', async () => {
    const base = { itemId: 'm1', positionMs: 1, durationMs: 10, updatedAt: 5 }
    for (const device of [
      { id: 'a b', name: 'x' },
      { id: 'device-0001', name: ' ' },
    ]) {
      expect(await call('user', 'setProgress', { ...base, device })).toEqual({
        ok: false,
        seen: undefined,
      })
    }
  })

  it('an anonymous call reaches no provider', async () => {
    for (const [method, input] of CALLS) {
      expect(await call('anonymous', method, input)).toEqual({ ok: false, seen: undefined })
    }
  })
})
