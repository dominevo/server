/**
 * planning#1168 2.1 — BOTH ends are agents; the hub only authorises and splices. The real hub
 * composition over TLS and one real facility per agent (`helpers/node-stream-world.ts`).
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { NodeStreamSession } from '@dominevo/types'
import { NODE_STREAM_MAX_SESSIONS_PER_NODE } from '@dominevo/types/addon'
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

/** `offerer` publishes an offer whose handler hands its session out. */
function publish(w: NodeStreamWorld, offerer: string) {
  let resolveSession: (s: NodeStreamSession) => void = () => undefined
  const session = new Promise<NodeStreamSession>((resolve) => {
    resolveSession = resolve
  })
  const offered = facilityOf(w, offerer).nodeStreams.offer({
    purpose: 'agent-to-agent',
    label: 'spec',
    handler: (s) => resolveSession(s),
  })
  if (offered.kind !== 'offer') throw new Error(`offer refused: ${offered.code}`)
  return { offer: offered.offer, session }
}

const nextChunk = (s: NodeStreamSession): Promise<string> =>
  new Promise((resolve) => s.stream.once('data', (c: Buffer) => resolve(c.toString())))

async function connect(w: NodeStreamWorld, opener: string, offerer: string) {
  const { offer, session } = publish(w, offerer)
  const opened = await facilityOf(w, opener).nodeStreams.open(offer)
  if (opened.kind !== 'session') throw new Error(`open refused: ${opened.code}`)
  return { opener: opened.session, offerer: await session, offer }
}

describe('node streams between two agents', () => {
  it('moves bytes both ways through the hub; the hub stamps the opener node', async () => {
    world = await startNodeStreamWorld(['agent-a', 'agent-b'])
    const { opener, offerer } = await connect(world, 'agent-a', 'agent-b')

    const atOfferer = nextChunk(offerer)
    opener.stream.write(Buffer.from('a to b'))
    expect(await atOfferer).toBe('a to b')
    const atOpener = nextChunk(opener)
    offerer.stream.write(Buffer.from('b to a'))
    expect(await atOpener).toBe('b to a')

    // The claimed `callerNodeId` was replaced by the node the call arrived from.
    expect(world.stamped).toEqual(['agent-a'])
    expect(world.broker.sessionCount).toBe(1)
    opener.end()
    offerer.end()
  })

  it('refuses an offer opened from its own node, by name, minting nothing', async () => {
    world = await startNodeStreamWorld(['agent-a', 'agent-b'])
    const { offer } = publish(world, 'agent-a')
    const opened = await facilityOf(world, 'agent-a').nodeStreams.open(offer)
    expect(opened).toMatchObject({ kind: 'refused', code: 'same-node' })
    expect(world.broker.sessionCount).toBe(0)
  })

  // Either side going away: the hub ends the session `node-offline`, the other end hears it.
  it.each([
    ['the opener', 'agent-a', 'offerer'],
    ['the offerer', 'agent-b', 'opener'],
  ] as const)('ends the other side node-offline when %s disconnects', async (_who, gone, survivor) => {
    world = await startNodeStreamWorld(['agent-a', 'agent-b'])
    const pair = await connect(world, 'agent-a', 'agent-b')
    const remaining = pair[survivor]
    world.disconnect(gone)
    const end = await remaining.ended
    expect(end.reason).toBe('node-offline')
    expect(world.broker.sessionCount).toBe(0)
  })

  it('counts the per-node bound for BOTH nodes of a session', async () => {
    const w = await startNodeStreamWorld(['agent-a', 'agent-b', 'agent-c'])
    world = w
    const kept: NodeStreamSession[] = []
    for (let i = 0; i < NODE_STREAM_MAX_SESSIONS_PER_NODE; i++) {
      const pair = await connect(w, 'agent-a', 'agent-b')
      kept.push(pair.opener, pair.offerer)
    }
    expect(w.broker.sessionCount).toBe(NODE_STREAM_MAX_SESSIONS_PER_NODE)

    const refusedFor = async (opener: string, offerer: string) => {
      const { offer } = publish(w, offerer)
      return facilityOf(w, opener).nodeStreams.open(offer)
    }
    // agent-a is full as the OPENER's node; agent-c is empty, so only the full end can refuse.
    expect(await refusedFor('agent-c', 'agent-a')).toMatchObject({
      kind: 'refused',
      code: 'node-sessions-exhausted',
    })
    expect(await refusedFor('agent-a', 'agent-c')).toMatchObject({
      kind: 'refused',
      code: 'node-sessions-exhausted',
    })
    expect(await refusedFor('agent-c', 'agent-b')).toMatchObject({
      kind: 'refused',
      code: 'node-sessions-exhausted',
    })
    expect(w.broker.sessionCount).toBe(NODE_STREAM_MAX_SESSIONS_PER_NODE)
    for (const s of kept) s.end()
  }, 30_000)
})
