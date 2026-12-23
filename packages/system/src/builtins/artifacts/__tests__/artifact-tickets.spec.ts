/**
 * Upload tickets are bound to a person, and one person cannot crowd another's out (planning#1259
 * S2.6: every user can now mint one).
 *
 * Disarm: drop the per-person cap in `mint` -> the crowd-out case fails.
 */
import { describe, expect, it } from 'vitest'
import { ArtifactUploadTickets } from '../artifact-tickets.js'

const owner = { addonId: 'core-notifier', kind: 'notifier-group-image', key: 'g' } as never
const read = { kind: 'signed-in' } as never

describe('ArtifactUploadTickets', () => {
  it("a person minting many tickets never evicts another person's open ticket", () => {
    const tickets = new ArtifactUploadTickets(() => 0)
    const bobs = tickets.mint({ owner, read, userId: 'bob' })
    for (let i = 0; i < 500; i += 1) tickets.mint({ owner, read, userId: 'mallory' })
    expect(tickets.take(bobs.id)).toMatchObject({ userId: 'bob' })
  })

  it('is one-shot and bound to the user it was minted for', () => {
    const tickets = new ArtifactUploadTickets(() => 0)
    const t = tickets.mint({ owner, read, userId: 'ann' })
    expect(tickets.take(t.id)?.userId).toBe('ann')
    expect(tickets.take(t.id)).toBeNull()
  })
})
