/**
 * `cameraStreams.getJpegLiveGrant` is permission-checked per device.
 *
 * It lives on the DEVICE-scope `camera-streams` cap, not the system-scope
 * `stream-broker` one: a device grant can never reach a system-scope method
 * ("No scope grants view on 'stream-broker' (system-scope cap)"), so the
 * latter would have made the grant admin-only in practice.
 *
 * A grant is a bearer link to a camera's live picture, so minting one must be
 * gated exactly like watching that camera: a non-admin reaches it only for a
 * device their scope names, at `view`. Two halves, as in the intercom spec: the
 * tier (an `admin` method would make the scope wiring unreachable) and the
 * matcher that reads the top-level `deviceId`.
 */
import type {
  CapabilityDefinition,
  DeviceSelector,
  MethodAccess,
  TokenScope,
} from '@dominevo/types'
import { DeviceType, resolveMethodAuth, cameraStreamsCapability } from '@dominevo/types'
import { checkScopeAccess, type DeviceScopeLookup } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'

/** Widened the way the router builder sees it. */
const def: CapabilityDefinition = cameraStreamsCapability

const PATH = 'cameraStreams.getJpegLiveGrant'
const GRANTED = 102
const OTHER = 101

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => DeviceType.Camera,
  getLocation: () => null,
}

function deviceGrant(selector: DeviceSelector, access: readonly MethodAccess[]): TokenScope {
  return { type: 'device', selector, access: [...access] }
}

const call = (deviceId: number) => ({ deviceId, slot: 'low', width: 320, fps: 2 })

describe('cameraStreams.getJpegLiveGrant scope', () => {
  const schema = cameraStreamsCapability.methods['getJpegLiveGrant']

  it('resolves to a scope-checked tier, never admin', () => {
    expect(schema).toBeDefined()
    if (schema === undefined) return
    expect(resolveMethodAuth(def, schema)).not.toBe('admin')
  })

  it('admits a view grant naming that camera', () => {
    const scopes = [deviceGrant({ kind: 'ids', ids: [GRANTED] }, ['view'])]
    const r = checkScopeAccess(scopes, PATH, call(GRANTED), lookup)
    expect(r.ok, r.ok ? '' : r.reason).toBe(true)
  })

  it('refuses a camera the grant does not name', () => {
    const scopes = [deviceGrant({ kind: 'ids', ids: [GRANTED] }, ['view'])]
    expect(checkScopeAccess(scopes, PATH, call(OTHER), lookup).ok).toBe(false)
  })

  it('refuses a principal with no scopes', () => {
    expect(checkScopeAccess([], PATH, call(GRANTED), lookup).ok).toBe(false)
  })
})
