/** `audience` is only shown: without it a person who is not an administrator is refused all the same. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReleaseKind } from '../record-kinds.js'
import { kindIdOf } from '../release-kinds.js'
import { member, MIN, type ReleaseWorld, releaseWorld, SUNDAY_EVENING } from './release-world.js'

vi.mock('../release-kinds.js', async (original) => {
  const real = await original<typeof import('../release-kinds.js')>()
  return {
    ...real,
    releaseKind: (...args: Parameters<typeof real.releaseKind>) => {
      const { audience: _audience, ...kind } = real.releaseKind(...args)
      return kind
    },
  }
})

const ADMIN_KINDS: readonly ReleaseKind[] = ['missing', 'problems']
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
})
afterEach(() => w.close())

it.each(ADMIN_KINDS)('"%s" is refused and sends nothing, whatever the kind says', async (kind) => {
  const { source } = w.made()
  const kindId = kindIdOf(kind)
  const offered = await source.listKinds({ ownerUserId: 'ann' })
  const shown = offered.find((k) => k.kindId === kindId)
  expect(shown).toBeDefined()
  expect(shown?.audience).toBeUndefined()
  const id = await w.save(kind, 'ann')
  await w.answers(1, 'North Harbour', { '1x1': '2026-06-05' })
  w.health = () => ({ disks: [{ root: '/films', freeBytes: 1, totalBytes: 1000 }] })
  w.accounts = [member('ann')]
  const rule = {
    kindId,
    id,
    ownerUserId: 'ann',
    name: '',
    enabled: true,
    config: shown?.defaults ?? {},
  }
  expect(await source.saveRule(rule)).toMatchObject({ status: 'refused', code: 'admins-only' })
  expect(await source.setRuleEnabled({ id, enabled: true })).toMatchObject({ code: 'admins-only' })
  expect((await source.listKinds({ ownerUserId: 'ben' })).map((k) => k.kindId)).not.toContain(
    kindId,
  )
  await w.tickAt(SUNDAY_EVENING + 25 * 60 * MIN)
  expect(w.raised).toEqual([])
})
