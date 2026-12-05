import { describe, expect, it } from 'vitest'
import { meshApi, toSnapshot, Z2M_ADDON_ID, type CustomActionCall } from '../mesh-client.js'

function recorder(answer: unknown): { call: CustomActionCall; sent: unknown[] } {
  const sent: unknown[] = []
  return {
    sent,
    call: async (input) => {
      sent.push(input)
      return answer
    },
  }
}

const SNAPSHOT = {
  topology: { network: null, readAt: null, nodes: [], links: [] },
  features: { supportsJoin: true },
  join: { open: false },
  scan: { running: false },
  serverNow: 1,
}

describe('meshApi', () => {
  it('asks the addon for each action with the network it was given', async () => {
    const r = recorder({ networks: [{ id: 'n1', name: 'Home', connected: true }] })
    const api = meshApi(r.call)
    expect(await api.networks()).toEqual([{ id: 'n1', name: 'Home', connected: true }])
    expect(r.sent).toEqual([{ addonId: Z2M_ADDON_ID, action: 'meshNetworks', input: {} }])
  })

  it('renames through meshRenameNode and carries the external flag exactly', async () => {
    const r = recorder({ renamed: true, name: 'Front door' })
    const result = await meshApi(r.call).renameNode('n1', '0xa', 'Front door', false)
    expect(result).toEqual({ renamed: true, name: 'Front door' })
    expect(r.sent).toEqual([
      {
        addonId: Z2M_ADDON_ID,
        action: 'meshRenameNode',
        input: { networkId: 'n1', nodeKey: '0xa', name: 'Front door', alsoExternal: false },
      },
    ])
  })

  it('opens and closes the join window through meshOpenJoin with the request fields', async () => {
    const r = recorder({ open: true, closesAt: 5, via: 3, supportsRouterJoin: true })
    await meshApi(r.call).openJoin('n1', { durationS: 120, viaDeviceId: 3 })
    expect(r.sent).toEqual([
      {
        addonId: Z2M_ADDON_ID,
        action: 'meshOpenJoin',
        input: { networkId: 'n1', durationS: 120, viaDeviceId: 3 },
      },
    ])
  })

  it('removes a node with force and block flags', async () => {
    const r = recorder({ removed: false, error: 'busy' })
    const result = await meshApi(r.call).removeNode('n1', 'k', { force: true, block: false })
    expect(result).toEqual({ removed: false, error: 'busy' })
    expect(r.sent[0]).toMatchObject({
      action: 'meshRemoveNode',
      input: { networkId: 'n1', nodeKey: 'k', force: true, block: false },
    })
  })

  it('unwraps the scan state of meshScanStart', async () => {
    const r = recorder({ scan: { running: true } })
    expect(await meshApi(r.call).scanStart('n1')).toEqual({ running: true })
  })
})

describe('answers of another shape are errors, never an empty screen', () => {
  it('refuses a snapshot without its topology lists', () => {
    expect(toSnapshot(SNAPSHOT).serverNow).toBe(1)
    expect(() => toSnapshot({ ...SNAPSHOT, topology: { nodes: [] } })).toThrow(/nodes or links/)
    expect(() => toSnapshot(null)).toThrow(/unexpected/)
    expect(() => toSnapshot({ ...SNAPSHOT, serverNow: undefined })).toThrow(/serverNow/)
  })
  it('refuses a networks answer that is not a list, and a removal without its verdict', async () => {
    await expect(meshApi(recorder({ networks: 'x' }).call).networks()).rejects.toThrow(/not a list/)
    await expect(
      meshApi(recorder({}).call).removeNode('n1', 'k', { force: false, block: false }),
    ).rejects.toThrow(/removed/)
  })
})
