/**
 * planning#1168 — an addon in a FORKED runner has no mesh key. It dials the hub end to end, its
 * proof signed by its parent over the real UDS link; the parent is no signing oracle.
 */
import type { NodeStreamSession } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { startNodeStreamWorld, type NodeStreamWorld } from './helpers/node-stream-world.js'

let world: NodeStreamWorld | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

function facilityOf(w: NodeStreamWorld, nodeId: string) {
  const facility = w.facilities.get(nodeId)
  if (facility === undefined) throw new Error(`no facility for ${nodeId}`)
  return facility
}

const nextChunk = (s: NodeStreamSession): Promise<string> =>
  new Promise((resolve) => s.stream.once('data', (c: Buffer) => resolve(c.toString())))

describe('a forked addon on node streams', () => {
  // Disarm: drop the parent noting the delivery and the offerer proof is refused.
  it('offers and opens with proofs its parent signed; bytes flow both ways', async () => {
    world = await startNodeStreamWorld(['agent-a', 'agent-b'], {
      forkedAgents: ['agent-a', 'agent-b'],
    })
    let resolveSession: (s: NodeStreamSession) => void = () => undefined
    const atOfferer = new Promise<NodeStreamSession>((resolve) => {
      resolveSession = resolve
    })
    const offered = facilityOf(world, 'agent-b').nodeStreams.offer({
      purpose: 'forked',
      label: 'spec',
      handler: (s) => resolveSession(s),
    })
    if (offered.kind !== 'offer') throw new Error(`offer refused: ${offered.code}`)
    const opened = await facilityOf(world, 'agent-a').nodeStreams.open(offered.offer)
    if (opened.kind !== 'session')
      throw new Error(`open refused: ${opened.code} ${opened.detail} ${world.logLines.join(' | ')}`)
    const offerer = await atOfferer

    const gotAtOfferer = nextChunk(offerer)
    opened.session.stream.write(Buffer.from('from a forked opener'))
    expect(await gotAtOfferer).toBe('from a forked opener')
    const gotAtOpener = nextChunk(opened.session)
    offerer.stream.write(Buffer.from('from a forked offerer'))
    expect(await gotAtOpener).toBe('from a forked offerer')
    opened.session.end()
    offerer.end()
  })

  it('a runner the parent never handed the session to cannot get an offerer proof', async () => {
    world = await startNodeStreamWorld(['agent-a'], {
      forkedAgents: ['agent-a'],
    })
    const signer = world.forkedSigners.get('agent-a')
    if (signer === undefined) throw new Error('no signer')
    await expect(
      signer.sign('runner-of-agent-a', {
        kind: 'node-stream-sign',
        sessionId: 'never-delivered',
        role: 'offerer',
        hubCertSha256: 'AA:'.repeat(31) + 'AA',
        timestampMs: Date.now(),
      }),
    ).rejects.toMatchObject({ code: 'ticket-unknown' })
  })
})
