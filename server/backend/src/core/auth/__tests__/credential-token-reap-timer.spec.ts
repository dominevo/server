/**
 * `reap()` ran only at boot; live-view tokens are minted per exchange, so a
 * daily timer keeps the rows bounded (planning#971 slice B).
 *
 * Disarm: make `startDailyReap` a no-op and the timer case fails.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CredentialTokenService, startDailyReap } from '../credential-token.service.js'
import { coreAuthRecordKinds } from '../record-kinds.js'

const DAY = 86_400_000

afterEach(() => vi.useRealTimers())

describe('daily token reap', () => {
  it('deletes a row dead for more than 30 days and leaves a live one', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-11T00:00:00Z'))
    const world = makeInMemoryRecords('core-auth')
    await world.records.declare(coreAuthRecordKinds)
    const kind = world.records.kind(coreAuthRecordKinds['credential-tokens'])
    const tokens = new CredentialTokenService({ signCredentialToken: () => 't' })
    tokens.bindKind(() => kind)
    const mint = (expiresAt: number) =>
      tokens.mint({ subjectId: 'u', createdBy: 'live-view', label: 'x', scopes: ['*'], expiresAt })
    const dead = await mint(Date.now() + 1000)
    const live = await mint(Date.now() + 90 * DAY)
    const stop = startDailyReap(tokens, null)
    await vi.advanceTimersByTimeAsync(40 * DAY + 1000)
    const ids = (await tokens.list()).map((t) => t.id)
    expect(ids).not.toContain(dead.record.id)
    expect(ids).toContain(live.record.id)
    stop()
  })
})
