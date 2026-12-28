import { describe, expect, it } from 'vitest'
import { readAllPeerAttributes, readPeerAttributes } from '../matter-peer-read.js'

/** A `ReadResult` stand-in: an async stream of chunks of decoded report records. */
async function* chunks(
  records: readonly unknown[],
): AsyncGenerator<readonly unknown[], void, undefined> {
  yield records
}

describe('readPeerAttributes', () => {
  it('asks for whole clusters per endpoint and decodes the answered attributes', async () => {
    const seen: unknown[] = []
    const peer = {
      interaction: {
        read: (request: unknown) => {
          seen.push(request)
          return chunks([
            {
              kind: 'attr-value',
              path: { endpointId: 0, clusterId: 0x33, attributeId: 2 },
              value: 3600,
            },
            // a status record and a null value are not measurements
            { kind: 'attr-status', path: { endpointId: 0, clusterId: 0x37, attributeId: 0 } },
            {
              kind: 'attr-value',
              path: { endpointId: 0, clusterId: 0x33, attributeId: 1 },
              value: null,
            },
          ])
        },
      },
    }
    const reports = await readPeerAttributes(peer, '7', [
      { endpointId: 0, clusterId: 0x33 },
      { endpointId: 1, clusterId: 0x2f },
    ])
    expect(reports).toEqual([
      { nodeId: '7', endpointId: 0, clusterId: 0x33, attributeId: 2, value: 3600, origin: 'read' },
    ])
    const request = seen[0]
    expect(request).toMatchObject({
      attributeRequests: [
        { endpointId: 0, clusterId: 0x33 },
        { endpointId: 1, clusterId: 0x2f },
      ],
    })
  })

  /**
   * A device with a cached DoorLock cluster at a matching data version: like matter.js, the
   * peer leaves a cluster out of the answer unless the request says `includeKnownVersions`.
   */
  function versionFilteringPeer(): { interaction: { read: (request: unknown) => unknown } } {
    const lockState = {
      kind: 'attr-value',
      path: { endpointId: 1, clusterId: 0x101, attributeId: 0 },
      value: 1,
    }
    return {
      interaction: {
        read: (request: unknown) => {
          const full =
            typeof request === 'object' &&
            request !== null &&
            'includeKnownVersions' in request &&
            request.includeKnownVersions === true
          const wantsLock =
            typeof request === 'object' &&
            request !== null &&
            JSON.stringify(request).includes(`${0x101}`)
          return chunks(full && wantsLock ? [lockState] : [])
        },
      },
    }
  }

  it('an explicit read returns an attribute that did not change since the cached version', async () => {
    const reports = await readPeerAttributes(versionFilteringPeer(), '7', [
      { endpointId: 1, clusterId: 0x101 },
    ])
    expect(reports).toEqual([
      { nodeId: '7', endpointId: 1, clusterId: 0x101, attributeId: 0, value: 1, origin: 'read' },
    ])
  })

  it('a cluster the device lacks still reads as nothing', async () => {
    const reports = await readPeerAttributes(versionFilteringPeer(), '7', [
      { endpointId: 1, clusterId: 0x999 },
    ])
    expect(reports).toEqual([])
  })

  it('the wildcard refresh stays version-filtered', async () => {
    const seen: unknown[] = []
    const peer = {
      interaction: {
        read: (request: unknown) => {
          seen.push(request)
          return chunks([])
        },
      },
    }
    await readAllPeerAttributes(peer, '7')
    expect(seen[0]).toMatchObject({ includeKnownVersions: false })
    expect(await readAllPeerAttributes(versionFilteringPeer(), '7')).toEqual([])
  })

  it('rejects when the read fails, never answering with an empty list', async () => {
    const peer = {
      interaction: {
        read: () => {
          throw new Error('timeout')
        },
      },
    }
    await expect(
      readPeerAttributes(peer, '7', [{ endpointId: 0, clusterId: 0x33 }]),
    ).rejects.toThrow('timeout')
  })

  it('rejects a peer without a read', async () => {
    await expect(readPeerAttributes({}, '7', [])).rejects.toThrow(/no attribute read/)
  })
})
