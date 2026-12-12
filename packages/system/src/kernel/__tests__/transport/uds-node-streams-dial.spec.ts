/**
 * A `$node-streams.dial` instruction for an addon in a FORKED runner (planning#1168):
 * the node's dial router hands it to the parent registry, which sends it over the
 * real UDS as an `addon-call` `target:'node-streams'`; the child dispatches it to the
 * addon's own facility. Real LocalChildRegistry + LocalChildClient, no fakes between.
 */

import type { NodeStreamDialInstruction } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { CustomActionRegistry } from '../../custom-action-registry.js'
import { createAddonNodeStreamsFacility } from '../../moleculer/addon-node-streams-facility.js'
import { createChildAddonCallDispatch } from '../../moleculer/child-addon-call-dispatch.js'
import { recordingLogger } from '../../node-streams/__tests__/node-stream-harness.js'
import { createNodeStreamDialRouter } from '../../node-streams/node-stream-dial-router.js'
import type { AddonCallInput } from '../../transport/child-cap-protocol.js'
import { createLocalTransport } from '../../transport/create-local-transport.js'
import { LocalChildClient } from '../../transport/local-child-client.js'
import { LocalChildRegistry } from '../../transport/local-child-registry.js'

const nid = (): string => `node-streams-test-${process.pid}-${Math.random().toString(36).slice(2)}`

let registry: LocalChildRegistry | null = null
let client: LocalChildClient | null = null
afterEach(async () => {
  await client?.close().catch(() => undefined)
  await registry?.close().catch(() => undefined)
  client = null
  registry = null
})

function instruction(offerId: string, addonId = 'net-tools'): NodeStreamDialInstruction {
  return {
    offerId,
    addonId,
    sessionId: 's1',
    ticket: {
      // Nothing listens here: the child's background dial fails, which this spec is not about.
      url: 'wss://127.0.0.1:1/_kernel/node-stream',
      token: 'never-redeemed',
      hubCertSha256: ['AA:BB'],
      sessionId: 's1',
      expiresAtMs: Date.now() + 10_000,
    },
  }
}

describe('a dial instruction for a forked addon', () => {
  it('reaches the facility in the child process over the addon-call plane', async () => {
    const nodeId = nid()
    registry = new LocalChildRegistry(createLocalTransport().createServer(nodeId))
    await registry.start()

    // --- the child process: the addon's own facility, and the dispatcher the runner wires ---
    const { logger } = recordingLogger()
    const facility = createAddonNodeStreamsFacility({
      addonId: 'net-tools',
      logger,
      nodeId: `${nodeId}/net-tools`,
      requestTicket: () => Promise.reject(new Error('not used')),
      getProver: () => () => {
        throw new Error('the dial in this spec never gets as far as signing')
      },
      dialTimeoutMs: 500,
    })
    const dispatch = createChildAddonCallDispatch({
      getRouteProvider: () => null,
      customActions: new CustomActionRegistry(),
      getAddonInstance: () => null,
      getDataPlanes: () => [],
    })
    const seen: AddonCallInput[] = []
    client = new LocalChildClient({
      nodeId,
      childId: 'net-tools',
      caps: [],
      dispatch: async () => null,
    })
    client.onAddonCall(async (call) => {
      seen.push(call)
      return dispatch(call)
    })
    await client.start()

    const offered = facility.nodeStreams.offer({
      purpose: 'net-terminal',
      label: 'spec',
      handler: () => undefined,
    })
    if (offered.kind !== 'offer') throw new Error('offer refused')

    // --- the parent process: the node's dial router; "not in this process" via an empty lookup ---
    const parent = registry
    const handle = createNodeStreamDialRouter(
      (addonId, ins) =>
        parent.callAddonOnChild('net-tools', { addonId, target: 'node-streams', args: ins }),
      () => null,
    )

    const first = await handle(instruction(offered.offer.offerId))
    const replay = await handle(instruction(offered.offer.offerId))
    const unknown = await handle(instruction('not-an-offer'))

    expect(seen.map((c) => c.target)).toEqual(['node-streams', 'node-streams', 'node-streams'])
    expect(first).toEqual({ status: 'dialling' })
    expect(replay).toMatchObject({ status: 'refused', code: 'offer-used' })
    expect(unknown).toMatchObject({ status: 'refused', code: 'offer-unknown' })
    await facility.dispose()
  })

  it('is refused by name when the addon is not a child of this node', async () => {
    const handle = createNodeStreamDialRouter(
      () => null,
      () => null,
    )
    expect(await handle(instruction('x'))).toMatchObject({
      status: 'refused',
      code: 'offer-unknown',
    })
  })
})
