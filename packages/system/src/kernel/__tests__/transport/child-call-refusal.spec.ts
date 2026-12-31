/**
 * What a hub refuses of a call its forked child makes, over the real UDS channel: a `caller` the
 * child states itself, and a capability only its door asks (planning#1662).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalTransport } from '../../transport/create-local-transport.js'
import type { CapCallInput } from '../../transport/child-cap-protocol.js'
import { LocalChildClient } from '../../transport/local-child-client.js'
import { LocalChildRegistry } from '../../transport/local-child-registry.js'
import * as codec from '../../transport/frame-codec.js'

/** Arguments a child writes byte by byte, where the codec of this repository would write its own. */
const written = vi.hoisted(() => ({ bytes: new Map<unknown, Uint8Array>() }))
vi.mock('../../transport/frame-codec.js', async (original) => {
  const real = await original<typeof codec>()
  return {
    ...real,
    packPayload: (value: unknown) => written.bytes.get(value) ?? real.packPayload(value),
  }
})

/** `{ <key>: null }`, the key spelt with these bytes after its header. */
const oneKey = (...key: readonly number[]) => Uint8Array.from([0x81, ...key, 0xc0])
const PLAIN = [...Buffer.from('caller')]
/** The same letters, two bytes each. */
const TWO_BYTES = PLAIN.flatMap((code) => [0xc0 | (code >> 6), 0x80 | (code & 0x3f)])

const ADMIN = { userId: 'root', isAdmin: true, interactive: true }

describe('LocalChildRegistry — what an addon may not ask', () => {
  const open: { close(): Promise<void> }[] = []
  afterEach(async () => {
    for (const it of open.splice(0).toReversed()) await it.close()
  })

  async function hub() {
    const nodeId = `hub-refusal-${process.pid}-${Math.random().toString(36).slice(2)}`
    const answered: { readonly by: string; readonly call: CapCallInput }[] = []
    const warn = vi.fn()
    const registry = new LocalChildRegistry({
      server: createLocalTransport().createServer(nodeId),
      ownNodeId: nodeId,
      logger: { info: vi.fn(), warn },
      onUnownedCall: async (call) => {
        answered.push({ by: 'hub', call })
        return 'ok'
      },
    })
    await registry.start()
    open.push(registry)
    const child = async (childId: string, capNames: readonly string[]) => {
      const client = new LocalChildClient({
        nodeId,
        childId,
        caps: capNames.map((capName) => ({ capName, mode: 'singleton' })),
        dispatch: async (call) => {
          answered.push({ by: childId, call })
          return 'ok'
        },
      })
      await client.start()
      open.push(client)
      return client
    }
    // a sibling owns one of the capabilities: the parent then forwards its bytes
    await child('media', ['media-library'])
    return { answered, warn, block: await child('core-block-6f1', []) }
  }

  it.each([
    ['services', 'readList', 'the system may call it too'],
    ['services', 'run', 'only a person may'],
    ['integration-instances', 'listInstances', 'the rows of each person'],
    ['media-library', 'getItem', 'answered by a sibling'],
    ['telephone', 'ring', 'no person is needed there'],
    ['cap-of-an-addon', 'ask', 'the hub does not know the capability'],
  ])('a caller an addon states is refused: %s.%s (%s)', async (capName, method) => {
    const { answered, warn, block } = await hub()
    const args = { itemId: 'a', caller: ADMIN }
    await expect(block.callOut({ capName, method, args })).rejects.toThrow(/who is asking/)
    // null or misspelt, it is stated all the same
    await expect(block.callOut({ capName, method, args: { caller: null } })).rejects.toThrow()
    expect(answered).toEqual([])
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('refused'),
      expect.objectContaining({ tags: { addonId: 'core-block-6f1' } }),
    )
  })

  it.each([
    ['key 1', oneKey(0xa6, ...PLAIN)],
    ['key 2', oneKey(0xd9, 6, ...PLAIN)],
    ['key 3', oneKey(0xdb, 0, 0, 0, 6, ...PLAIN)],
    ['key 4', oneKey(0xac, ...TWO_BYTES)],
    ['key 5', oneKey(0xa7, ...TWO_BYTES.slice(0, 2), ...PLAIN.slice(1))],
  ])('a caller is refused on the decoded arguments: %s', async (_form, bytes) => {
    expect(codec.unpackPayload(bytes)).toEqual({ caller: null })
    const { answered, block } = await hub()
    const args = {}
    written.bytes.set(args, bytes)
    for (const [capName, method] of [
      ['services', 'readList'],
      ['media-library', 'getItem'],
    ] as const) {
      await expect(block.callOut({ capName, method, args })).rejects.toThrow(/who is asking/)
    }
    expect(answered).toEqual([])
  })

  it('the call without one goes on, stamped with the addon', async () => {
    const { answered, block } = await hub()
    await block.callOut({ capName: 'services', method: 'read', args: { refs: [] } })
    await block.callOut({ capName: 'media-library', method: 'getItem', args: { itemId: 'a' } })
    // the word is there, and names nobody who asks
    const said = { text: 'caller', inside: { caller: 'Anna' } }
    await block.callOut({ capName: 'telephone', method: 'ring', args: said })
    await block.callOut({ capName: 'telephone', method: 'hangUp', args: undefined })
    expect(answered).toMatchObject([
      { by: 'hub', call: { args: { refs: [] }, callerAddonId: 'core-block-6f1' } },
      { by: 'media', call: { args: { itemId: 'a' } } },
      { by: 'hub', call: { args: said } },
      { by: 'hub', call: { method: 'hangUp' } },
    ])
  })

  it('a source of services is asked by the door alone', async () => {
    const { answered, block } = await hub()
    const args = { service: 'tides', forUserId: 'anna' }
    await expect(
      block.callOut({ capName: 'service-source', method: 'listItems', args }),
    ).rejects.toThrow(/asked by its door/)
    expect(answered).toEqual([])
  })

  it('the automation host is fed by core-blocks alone, never by a child', async () => {
    const { answered, block } = await hub()
    const args = { storeLoaded: true, blocks: [], restartBlockIds: [] }
    await expect(
      block.callOut({ capName: 'automation-host', method: 'applyBlocks', args }),
    ).rejects.toThrow(/asked by its door/)
    expect(answered).toEqual([])
  })
})
