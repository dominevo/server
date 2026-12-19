import type { CapCaller } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { listTalkCameras } from '../walkie/walkie-talk-cameras.js'

const CAMERAS = [
  { id: 10, name: 'Door', online: true },
  { id: 11, name: 'Garage', online: false },
  { id: 12, name: 'Hidden', online: true },
  { id: 13, name: 'No mic', online: true },
]
const BOUND = new Map<number, readonly string[]>([
  [10, ['intercom', 'video-stream']],
  [11, ['intercom']],
  [12, ['intercom']],
  [13, ['video-stream']],
])

function deps(visibleTo: Record<number, string[]> = { 10: ['u1'], 11: ['u1'], 13: ['u1'] }) {
  const boundCaps = vi.fn(async (ids: readonly number[]) => new Map(ids.map((id) => [id, BOUND.get(id) ?? []])))
  return {
    boundCaps,
    value: {
      cameras: async () => CAMERAS,
      usersWhoSeeDevice: async (id: number, users: readonly string[]) =>
        users.filter((user) => visibleTo[id]?.includes(user) === true),
      boundCaps,
    },
  }
}

describe('listTalkCameras', () => {
  it('lists only the visible cameras bound to intercom, with their online state', async () => {
    const caller: CapCaller = { userId: 'u1', isAdmin: false }
    expect(await listTalkCameras(deps().value, caller)).toEqual([
      { deviceId: 10, name: 'Door', online: true },
      { deviceId: 11, name: 'Garage', online: false },
    ])
  })

  it('reads bindings only for the cameras the caller may see', async () => {
    const d = deps()
    await listTalkCameras(d.value, { userId: 'u1', isAdmin: false })
    expect(d.boundCaps).toHaveBeenCalledWith([10, 11, 13])
  })

  it('an administrator sees every intercom camera', async () => {
    const result = await listTalkCameras(deps().value, { userId: 'root', isAdmin: true })
    expect(result.map((camera) => camera.deviceId)).toEqual([10, 11, 12])
  })

  it('a user who sees nothing gets nothing and no binding read', async () => {
    const d = deps()
    expect(await listTalkCameras(d.value, { userId: 'u9', isAdmin: false })).toEqual([])
    expect(d.boundCaps).not.toHaveBeenCalled()
  })
})
