import { describe, expect, it } from 'vitest'
import { deviceMeshCapability, MESH_SCAN_TIMEOUT_MS } from '@dominevo/types'
import { Z2M_MAP_SCAN_TIMEOUT_MS } from '../z2m-mesh.js'

describe('mesh scan timeouts', () => {
  it('the provider scan is bounded below the cap request timeout', () => {
    expect(Z2M_MAP_SCAN_TIMEOUT_MS).toBeLessThan(MESH_SCAN_TIMEOUT_MS)
  })
  it('refresh and readNow declare the scan timeout', () => {
    expect(deviceMeshCapability.methods.refresh.timeoutMs).toBe(MESH_SCAN_TIMEOUT_MS)
    expect(deviceMeshCapability.methods.readNow.timeoutMs).toBe(MESH_SCAN_TIMEOUT_MS)
  })
})
