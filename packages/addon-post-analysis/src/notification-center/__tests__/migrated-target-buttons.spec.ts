/**
 * A formerly global target now has an admin owner (planning#946): the owner-only buttons (verdict,
 * add-on update) are minted for it like for any owned target, and are still refused for a target
 * nobody owns. The target is read the way the dispatcher reads it, from the record body the
 * ownership migration wrote.
 */
import { instanceApiOverTargets, listNotificationTargets, type Target } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { addonUpdateButtonRefusal } from '../addon-update-buttons.js'
import { verdictButtonRefusal } from '../detection-verdict-buttons.js'

function target(id: string, config: Record<string, unknown>): Target {
  return { id, name: id, kind: 'ntfy', addonId: 'notifiers', enabled: true, config }
}

async function ownerOf(id: string): Promise<string | undefined> {
  const api = instanceApiOverTargets(() => [
    target('migrated', { topic: 'h', ownerUserId: 'root' }),
    target('legacy', { topic: 'h' }),
  ])
  const { targets } = await listNotificationTargets(api)
  return targets.find((t) => t.id === id)?.ownerUserId
}

describe('buttons on a formerly global target', () => {
  it('a migrated (admin-owned) target gets the verdict and add-on update buttons', async () => {
    const ownerUserId = await ownerOf('migrated')
    expect(
      verdictButtonRefusal({ askVerdict: true, trackId: 't1', className: 'person', ownerUserId }),
    ).toBeNull()
    expect(
      addonUpdateButtonRefusal(
        { kind: 'addon-update-available', packageNames: ['x'], nodeId: 'hub' },
        { ownerUserId },
      ),
    ).toBeNull()
  })

  it('an ownerless target is still refused them', async () => {
    const ownerUserId = await ownerOf('legacy')
    expect(verdictButtonRefusal({ askVerdict: true, trackId: 't1', ownerUserId })).toBe(
      'unowned-target',
    )
  })
})
