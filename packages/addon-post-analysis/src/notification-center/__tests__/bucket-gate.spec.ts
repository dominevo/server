/**
 * The dispatch-time bucket gate: who may still deliver to a bucket.
 *
 * Disarm: make the final `usable.includes` always true -> the "owner not in usableBy" case fails;
 * drop the `rule === null` branch -> the "rule not found" case throws instead of refusing.
 */
import { audienceTargetId, bucketTargetId } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { judgeBucketTarget } from '../bucket-gate.js'

const BUCKET = bucketTargetId('fam')
const rule = (ownerUserId?: string): { readonly ownerUserId?: string } =>
  ownerUserId === undefined ? {} : { ownerUserId }

describe('judgeBucketTarget', () => {
  it('passes a target that is not a bucket, without any read', async () => {
    const usable = vi.fn()
    const verdict = await judgeBucketTarget(
      { listUsableTargetIds: usable, getRule: () => null },
      'r1',
      'phone-1',
    )
    expect(verdict).toEqual({ allowed: true })
    expect(usable).not.toHaveBeenCalled()
  })

  it('passes when no usableBy reader is wired', async () => {
    expect(await judgeBucketTarget({ getRule: () => null }, 'r1', BUCKET)).toEqual({
      allowed: true,
    })
  })

  it('refuses, permanently, a rule that no longer exists', async () => {
    const verdict = await judgeBucketTarget(
      { listUsableTargetIds: async () => [BUCKET], getRule: () => null },
      'r1',
      BUCKET,
    )
    expect(verdict).toMatchObject({ allowed: false, permanent: true })
  })

  it('passes an ownerless (global) rule without asking usableBy', async () => {
    const usable = vi.fn()
    const verdict = await judgeBucketTarget(
      { listUsableTargetIds: usable, getRule: () => rule(undefined) },
      'r1',
      BUCKET,
    )
    expect(verdict).toEqual({ allowed: true })
    expect(usable).not.toHaveBeenCalled()
  })

  it('passes an owner who may still use the bucket, refuses one who may not', async () => {
    const reads = (ids: readonly string[]) => ({
      listUsableTargetIds: async () => ids,
      getRule: () => rule('alice'),
    })
    expect(await judgeBucketTarget(reads([BUCKET]), 'r1', BUCKET)).toEqual({
      allowed: true,
    })
    expect(await judgeBucketTarget(reads([]), 'r1', BUCKET)).toMatchObject({
      allowed: false,
      permanent: true,
    })
  })

  it('lets a failed read throw (the dispatcher fails closed)', async () => {
    await expect(
      judgeBucketTarget(
        {
          listUsableTargetIds: async () => {
            throw new Error('cap down')
          },
          getRule: () => rule('alice'),
        },
        'r1',
        BUCKET,
      ),
    ).rejects.toThrow('cap down')
  })
})

describe('judgeBucketTarget, an audience target (planning#1042)', () => {
  const ADMINS = audienceTargetId('admins')
  const reads = (ids: readonly string[]) => ({
    listUsableTargetIds: async () => ids,
    getRule: () => rule('bob'),
  })

  it('refuses a rule whose owner is not offered the audience, passes one who is', async () => {
    expect(await judgeBucketTarget(reads([]), 'r1', ADMINS)).toMatchObject({
      allowed: false,
      permanent: true,
    })
    expect(await judgeBucketTarget(reads([ADMINS]), 'r1', ADMINS)).toEqual({ allowed: true })
  })

  it('passes a global rule', async () => {
    const verdict = await judgeBucketTarget(
      { listUsableTargetIds: async () => [], getRule: () => rule(undefined) },
      'r1',
      ADMINS,
    )
    expect(verdict).toEqual({ allowed: true })
  })
})
