import { ServiceBroker } from 'moleculer'
import { afterEach, describe, expect, it } from 'vitest'
import type { NodeStreamDialInstruction } from '@dominevo/types'
import {
  NODE_STREAMS_DIAL_ACTION,
  createNodeStreamsService,
  dispatchNodeStreamDial,
  type NodeStreamDialHandler,
} from '../node-streams-service.js'
import { recordingLogger } from './node-stream-harness.js'

const INSTRUCTION: NodeStreamDialInstruction = {
  offerId: 'o1',
  addonId: 'net-terminal',
  sessionId: 's1',
  ticket: {
    url: 'wss://hub/_kernel/node-stream',
    token: 't',
    hubCertSha256: ['AA'],
    sessionId: 's1',
    expiresAtMs: 1,
  },
}

let broker: ServiceBroker | null = null
afterEach(async () => {
  await broker?.stop()
  broker = null
})

async function brokerWith(
  nodeID: string,
  getDialHandler: () => NodeStreamDialHandler | null,
): Promise<{ broker: ServiceBroker; logs: ReturnType<typeof recordingLogger> }> {
  const logs = recordingLogger()
  const b = new ServiceBroker({ nodeID, logger: false, transporter: null })
  b.createService(createNodeStreamsService({ logger: logs.logger, getDialHandler }))
  await b.start()
  broker = b
  return { broker: b, logs }
}

describe('$node-streams.dial', () => {
  // Disarm: drop the sender comparison -> a non-hub sender is served.
  it('refuses a sender that is not the hub, and logs the sender', async () => {
    let called = 0
    const { broker: b, logs } = await brokerWith('agent-7', () => async () => {
      called += 1
      return { status: 'dialling' }
    })
    await expect(b.call(NODE_STREAMS_DIAL_ACTION, INSTRUCTION)).rejects.toMatchObject({
      type: 'NODE_STREAMS_FORBIDDEN',
    })
    expect(called).toBe(0)
    expect(logs.lines.some((l) => JSON.stringify(l.extras).includes('agent-7'))).toBe(true)
  })

  it('hands a hub instruction to the handler', async () => {
    const seen: NodeStreamDialInstruction[] = []
    const { broker: b } = await brokerWith('hub', () => async (instruction) => {
      seen.push(instruction)
      return { status: 'dialling' }
    })
    await expect(b.call(NODE_STREAMS_DIAL_ACTION, INSTRUCTION)).resolves.toEqual({
      status: 'dialling',
    })
    expect(seen).toEqual([INSTRUCTION])
  })

  it('answers offer-unknown while the facility is not up', async () => {
    const { broker: b } = await brokerWith('hub', () => null)
    await expect(b.call(NODE_STREAMS_DIAL_ACTION, INSTRUCTION)).resolves.toMatchObject({
      status: 'refused',
      code: 'offer-unknown',
    })
  })
})

describe('dispatchNodeStreamDial', () => {
  // Disarm: map every failure to dial-failed -> the missing service is not node-unsupported.
  it('maps a node with no $node-streams service to node-unsupported', async () => {
    const b = new ServiceBroker({ nodeID: 'hub', logger: false, transporter: null })
    await b.start()
    broker = b
    const outcome = await dispatchNodeStreamDial(b, 'hub', INSTRUCTION)
    expect(outcome).toMatchObject({ status: 'refused', code: 'node-unsupported' })
  })

  it('returns the offering node answer', async () => {
    const { broker: b } = await brokerWith('hub', () => async () => ({
      status: 'refused',
      code: 'offer-expired',
      detail: 'gone',
    }))
    await expect(dispatchNodeStreamDial(b, 'hub', INSTRUCTION)).resolves.toMatchObject({
      code: 'offer-expired',
    })
  })
})
