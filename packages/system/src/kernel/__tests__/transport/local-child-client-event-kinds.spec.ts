/**
 * An addon's declared event kinds ride its child's register frame (planning#855),
 * exactly like the custom-action catalogs: the hub learns them from the process that
 * owns the addon, race-free at the post-init re-register.
 *
 * Disarm: drop `eventKinds` from the register frame in `local-child-client.ts`, or
 * from the registry's `RegisteredChild` in `local-child-registry.ts` — the first
 * test sees `undefined`.
 */
import type { AddonEventKind } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import type { ChildAddonEventKinds } from '../../transport/child-cap-protocol.js'
import { createLocalTransport } from '../../transport/create-local-transport.js'
import { LocalChildClient } from '../../transport/local-child-client.js'
import { LocalChildRegistry } from '../../transport/local-child-registry.js'

const nid = () => `hub-test-${process.pid}-${Math.random().toString(36).slice(2)}`

const COOLING_OFF: AddonEventKind = {
  kind: 'cooling-off',
  label: { key: 'addon:events.cooling-off', en: 'Cooling off' },
  group: 'addons',
  noise: false,
  payload: { type: 'object', properties: { reason: { type: 'string' } } },
}
const eventKinds: ChildAddonEventKinds = { 'matter-broker': [COOLING_OFF] }

describe('LocalChildClient — addon event kinds in the register frame', () => {
  let registry: LocalChildRegistry | null = null
  let child: LocalChildClient | null = null
  afterEach(async () => {
    await child?.close()
    child = null
    await registry?.close()
    registry = null
  })

  it('the pre-init register omits the kinds; updateCaps(caps, catalogs, kinds) reaches RegisteredChild', async () => {
    const nodeId = nid()
    registry = new LocalChildRegistry(createLocalTransport().createServer(nodeId))
    await registry.start()
    const registered: Array<ChildAddonEventKinds | undefined> = []
    registry.onChildRegistered((c) => {
      registered.push(c.eventKinds)
    })

    child = new LocalChildClient({ nodeId, childId: 'ml', caps: [], dispatch: async () => 'ok' })
    await child.start()
    expect(registered).toEqual([undefined])

    await child.updateCaps([], undefined, eventKinds)
    expect(registered[1]).toEqual(eventKinds)
  })

  it('a later re-register WITHOUT kinds re-carries the remembered ones', async () => {
    const nodeId = nid()
    registry = new LocalChildRegistry(createLocalTransport().createServer(nodeId))
    await registry.start()
    const registered: Array<ChildAddonEventKinds | undefined> = []
    registry.onChildRegistered((c) => {
      registered.push(c.eventKinds)
    })

    child = new LocalChildClient({ nodeId, childId: 'ml', caps: [], dispatch: async () => 'ok' })
    await child.start()
    await child.updateCaps([], undefined, eventKinds)
    await child.updateCaps([{ capName: 'ptz', mode: 'collection', deviceId: 7 }])
    expect(registered.at(-1)).toEqual(eventKinds)
  })
})
