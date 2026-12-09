import { describe, expect, it } from 'vitest'
import type { MatterAttributeWrite } from '../matter-controller.js'
import { writePeerAttribute } from '../matter-peer-write.js'
import { readNodeEndpoints } from '../matter-endpoint-introspect.js'

const WRITE: MatterAttributeWrite = {
  nodeId: '1',
  endpointId: 1,
  clusterId: 0x0101,
  attributeId: 0x30,
  attributeName: 'wrongCodeEntryLimit',
  value: 5,
}

function peerAnswering(answer: unknown, seen: unknown[] = []): unknown {
  return {
    interaction: {
      write: async (request: unknown) => {
        seen.push(request)
        return answer
      },
    },
  }
}

describe('writePeerAttribute', () => {
  it('sends one write for the DoorLock attribute on the endpoint with the value', async () => {
    const seen: unknown[] = []
    await writePeerAttribute(peerAnswering([{ kind: 'attr-status', status: 0 }], seen), WRITE)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      writeRequests: [{ path: { endpointId: 1, clusterId: 0x0101, attributeId: 0x30 } }],
    })
  })

  it('throws when the node answers a status other than success', async () => {
    await expect(
      writePeerAttribute(peerAnswering([{ kind: 'attr-status', status: 0x7e }]), WRITE),
    ).rejects.toThrow(/refused the write of wrongCodeEntryLimit/)
  })

  it('throws when the exchange fails', async () => {
    const peer = {
      interaction: {
        write: async () => {
          throw new Error('timeout')
        },
      },
    }
    await expect(writePeerAttribute(peer, WRITE)).rejects.toThrow('timeout')
  })

  it('throws for a peer that cannot write', async () => {
    await expect(writePeerAttribute({}, WRITE)).rejects.toThrow(/no attribute write/)
  })
})

describe('DoorLock attributes read off the endpoint state', () => {
  it('reports the settings attributes by id, and the attribute list as the support statement', () => {
    const doorLock = class {
      static readonly cluster = { id: 0x0101 }
    }
    const endpoint = {
      number: 1,
      behaviors: { supported: { doorLock } },
      parts: [],
      stateOf: (id: string): unknown =>
        id === 'doorLock'
          ? {
              wrongCodeEntryLimit: 10,
              userCodeTemporaryDisableTime: 60,
              operatingMode: 0,
              supportedOperatingModes: 0xfff6,
              attributeList: [0x30, 0x31],
            }
          : {},
      commandsOf: (): unknown => ({}),
    }
    const [view] = readNodeEndpoints(endpoint)
    expect(view?.attributes).toEqual(
      expect.arrayContaining([
        { clusterId: 0x0101, attributeId: 0x30, value: 10 },
        { clusterId: 0x0101, attributeId: 0x31, value: 60 },
        { clusterId: 0x0101, attributeId: 0x25, value: 0 },
        { clusterId: 0x0101, attributeId: 0x26, value: 0xfff6 },
        { clusterId: 0x0101, attributeId: 0xfffb, value: [0x30, 0x31] },
      ]),
    )
  })
})
