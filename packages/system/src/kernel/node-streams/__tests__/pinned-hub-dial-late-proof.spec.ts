/**
 * planning#1456 — a proof that is not signed at once must not cost the dial. A forked addon asks
 * its parent to sign, so the hub's TLS 1.3 session tickets reach the socket between the handshake
 * and the upgrade request. Node 24.24 destroys a request that is handed an already connected
 * socket with unread bytes ("socket hang up"), so the request must own the socket from the start.
 * On an older Node this spec passes either way: that check does not exist there.
 */
import { setImmediate as nextLoopTurn } from 'node:timers/promises'
import { afterEach, describe, expect, it } from 'vitest'
import type { NodeStreamProver } from '../mesh-dial-identity.js'
import { dialPinnedHub } from '../pinned-hub-dial.js'
import { recordingLogger } from './node-stream-harness.js'
import { startTlsWorld, type TlsWorld } from './node-stream-tls-world.js'

let world: TlsWorld | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

describe('a proof signed some event-loop turns after the TLS handshake', () => {
  it.each([0, 1, 2, 3, 4, 6, 8])('still opens the stream after %i turns', async (turns) => {
    world = await startTlsWorld()
    const sign = await world.proverFor('agent-a')
    const prove: NodeStreamProver = async (claims) => {
      for (let turn = 0; turn < turns; turn += 1) await nextLoopTurn()
      return sign(claims)
    }
    const minted = world.broker.mint({
      purpose: 'spec',
      addonId: 'spec-addon',
      openerNodeId: 'agent-a',
      offererNodeId: 'agent-b',
    })
    if (minted.kind !== 'minted') throw new Error(`mint refused: ${minted.code}`)

    const result = await dialPinnedHub({
      ticket: {
        url: world.url,
        token: minted.opener.token,
        hubCertSha256: [world.pin],
        sessionId: minted.sessionId,
        expiresAtMs: minted.opener.expiresAtMs,
      },
      role: 'opener',
      prove,
      logger: recordingLogger().logger,
      nodeId: 'agent-a',
    })

    expect(result).toMatchObject({ kind: 'connected' })
    expect(world.requests).toHaveLength(1)
    if (result.kind === 'connected') result.ws.terminate()
  })
})
