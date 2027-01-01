/**
 * The sound of a talking client reaches the camera whoever described itself first, on the real WebRTC
 * stack. A client's offer names its track while the hub applies it, before the hub listens.
 *
 * Disarm: no loop over `receiver.tracks` in `subscribeInboundAudio` -> "that offers".
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveClient, LiveView } from '../peer-identity/__tests__/fixtures/live-rig.js'

const SOUND = Buffer.alloc(160, 0x55)

let view: LiveView
let client: LiveClient
beforeEach(() => {
  view = new LiveView()
  client = new LiveClient({ speaks: true })
})
afterEach(async () => {
  await client.close()
  await view.session.close()
})

describe('the sound of a talking client', () => {
  it.each(['offers', 'answers'] as const)('that %s reaches the camera, once', async (how) => {
    if (how === 'offers') await client.offer(view)
    else await client.answer(view)
    await vi.waitFor(() => expect(client.peer.connectionState).toBe('connected'), 5_000)
    await client.speakNow(SOUND, 1)
    await vi.waitFor(() => expect(view.heard.length).toBeGreaterThan(0), 2_000)
    await client.speakNow(SOUND, 2)
    await vi.waitFor(() => expect(view.heard.length).toBeGreaterThan(1), 2_000)
    expect(view.heard).toEqual([SOUND, SOUND])
  })
})
