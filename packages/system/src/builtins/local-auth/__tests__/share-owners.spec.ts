/**
 * The `sharing` owner of a notification target is the target's `config.ownerUserId`, read
 * through the instances of `notification-output` (planning#946).
 */
import { instanceApiOverTargets, type Target } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { notificationTargetOwner } from '../share-owners.js'

function target(id: string, config: Record<string, unknown>): Target {
  return {
    id,
    name: id,
    kind: 'ntfy',
    addonId: 'notifiers',
    enabled: true,
    config,
  }
}

describe('notificationTargetOwner', () => {
  const api = instanceApiOverTargets(() => [
    target('t-alice', { ownerUserId: 'alice', topic: 'a' }),
    target('t-legacy', { topic: 'x' }),
  ])

  it('reads the owner of a target', async () => {
    expect(await notificationTargetOwner(api, 't-alice')).toBe('alice')
  })

  it('answers null for an ownerless target and for an unknown id (admin-only)', async () => {
    expect(await notificationTargetOwner(api, 't-legacy')).toBeNull()
    expect(await notificationTargetOwner(api, 'nope')).toBeNull()
  })
})
