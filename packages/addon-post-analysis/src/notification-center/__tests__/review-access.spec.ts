/** planning#1499: who may still answer a review. Fresh reads, fail closed, a failed read throws. */
import { describe, expect, it } from 'vitest'
import { mayAnswerReview, type NcReviewAccessReads } from '../review-access.js'

function reads(over: Partial<NcReviewAccessReads> = {}): NcReviewAccessReads {
  return {
    getDevice: async () => ({ parentDeviceId: null }),
    granteesOf: async () => [],
    listUsers: async () => [
      { id: 'ann', isAdmin: false },
      { id: 'root', isAdmin: true },
      { id: 'off', isAdmin: true, disabled: true },
    ],
    usersWhoSeeDevice: async () => ['ann'],
    ...over,
  }
}

describe('mayAnswerReview', () => {
  it('lets a person the hub says sees the (unowned) camera answer', async () => {
    expect(await mayAnswerReview(reads(), 12, 'ann')).toBe(true)
  })

  it('refuses a person the hub no longer lets see the camera', async () => {
    expect(await mayAnswerReview(reads({ usersWhoSeeDevice: async () => [] }), 12, 'ann')).toBe(
      false,
    )
  })

  it('an owned camera is its owner, grantees and admins alone', async () => {
    const owned = reads({
      getDevice: async () => ({ ownerUserId: 'bob', parentDeviceId: null }),
      usersWhoSeeDevice: async () => ['ann'],
    })
    expect(await mayAnswerReview(owned, 12, 'ann')).toBe(false)
    expect(await mayAnswerReview(owned, 12, 'root')).toBe(true)
  })

  it('a disabled or unknown user may not, whatever the camera says', async () => {
    expect(await mayAnswerReview(reads(), 12, 'off')).toBe(false)
    expect(await mayAnswerReview(reads(), 12, 'ghost')).toBe(false)
  })

  it('a failed read throws, so the plane can say unavailable', async () => {
    const down = reads({
      usersWhoSeeDevice: async () => {
        throw new Error('auth down')
      },
    })
    await expect(mayAnswerReview(down, 12, 'ann')).rejects.toThrow('auth down')
  })
})
