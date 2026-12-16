import { NOTIFICATION_CATEGORY_SPECS, type CapCaller } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { PhoneMuteService } from '../notify/phone-mute-service.js'

const owner: CapCaller = { userId: 'u1', isAdmin: false } as CapCaller
const stranger: CapCaller = { userId: 'u2', isAdmin: false } as CapCaller
const admin: CapCaller = { userId: 'root', isAdmin: true } as CapCaller

function rig() {
  const muted = new Map<string, number | null>()
  const service = new PhoneMuteService({
    ownerOf: async (id) => (id === 31 ? 'u1' : null),
    groups: async () => [
      {
        id: 'g-mine',
        name: 'GitHub',
        config: { glyph: 'home', members: [{ targetId: 'dominevo-app-31' }] },
      },
      { id: 'g-other', name: 'Other', config: { members: [{ targetId: 'dominevo-app-99' }] } },
    ],
    mutes: {
      readAt: (id, scope) => {
        const k = `${id}:${scope}`
        return muted.has(k)
          ? { muted: true, until: muted.get(k) ?? null }
          : { muted: false, until: null }
      },
      set: async (id, scope, input) => {
        if (input.mode === 'off') muted.delete(`${id}:${scope}`)
        else muted.set(`${id}:${scope}`, input.mode === 'until' ? input.until : null)
        return { muted: input.mode !== 'off', until: null }
      },
    },
  })
  return { service, muted }
}

describe('phone mute service', () => {
  it('lists only the groups this phone belongs to, then the categories, with the phone mute', async () => {
    const { service } = rig()
    await service.setGroupMute({
      deviceId: 31,
      scopeId: 'g-mine',
      mute: { mode: 'forever' },
      caller: owner,
    })
    const list = await service.listMyGroups({ deviceId: 31, caller: owner })
    expect(list[0]).toMatchObject({
      scopeId: 'g-mine',
      kind: 'group',
      muted: true,
      face: { glyph: 'home' },
    })
    expect(list.filter((s) => s.kind === 'group')).toHaveLength(1)
    expect(list.some((s) => s.scopeId === NOTIFICATION_CATEGORY_SPECS.alarm.id)).toBe(true)
  })

  it('refuses a stranger, allows an admin, and says not-found for a missing phone', async () => {
    const { service } = rig()
    await expect(service.listMyGroups({ deviceId: 31, caller: stranger })).rejects.toThrow()
    await expect(service.listMyGroups({ deviceId: 31, caller: admin })).resolves.toBeDefined()
    await expect(service.listMyGroups({ deviceId: 5, caller: admin })).rejects.toThrow()
  })
})
