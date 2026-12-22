/**
 * `pipelineAnalytics.searchEvents` (ops_events) is a device-role method whose answer cannot be cut
 * per caller (its limit and truncation counts are applied first), so the scope matcher makes every
 * caller who is not unrestricted NAME the cameras, and checks each one. The three non-admin
 * principals are asserted through the real matcher with the real generated method maps: a legacy
 * scoped token, a person with some device grants, a person with no devices. An administrator never
 * reaches the matcher.
 */
import type { GrantItem, TokenScope, UserScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { checkScopeAccess, type DeviceScopeLookup } from '@dominevo/server/system'

const PATH = 'pipelineAnalytics.searchEvents'
const GRANTED = 11
const OTHER = 12

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => (id === GRANTED || id === OTHER ? 'camera' : null),
  getLocation: () => null,
}

const ok = (scopes: readonly UserScope[], input: unknown): boolean =>
  checkScopeAccess(scopes, PATH, input, lookup).ok

const person = (...items: GrantItem[]): readonly UserScope[] => [{ type: 'grants', items }]
const token = (...scopes: TokenScope[]): readonly UserScope[] => scopes
const oneCameraToken = token({
  type: 'device',
  selector: { kind: 'ids', ids: [GRANTED] },
  access: ['view'],
})

describe('searchEvents: a scoped token', () => {
  it('passes naming only its camera, by deviceId or deviceIds', () => {
    expect(ok(oneCameraToken, { deviceId: GRANTED })).toBe(true)
    expect(ok(oneCameraToken, { deviceIds: [GRANTED] })).toBe(true)
  })
  it('one camera outside the grant refuses the whole call', () => {
    expect(ok(oneCameraToken, { deviceIds: [GRANTED, OTHER] })).toBe(false)
    expect(ok(oneCameraToken, { deviceId: GRANTED, deviceIds: [OTHER] })).toBe(false)
  })
  it('naming none is refused, with where the list comes from', () => {
    const r = checkScopeAccess(oneCameraToken, PATH, {}, lookup)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('deviceManager.listAll')
  })
  it('a cap-level grant on the capability is refused too when it names none', () => {
    const cap = token({ type: 'capability', target: 'pipeline-analytics', access: ['view'] })
    expect(ok(cap, {})).toBe(false)
    expect(ok(cap, { deviceId: GRANTED })).toBe(true)
  })
  it('a category:device view grant, which is unrestricted, may name none', () => {
    expect(ok(token({ type: 'category', target: 'device', access: ['view'] }), {})).toBe(true)
  })
})

describe('searchEvents: a person', () => {
  const device = (deviceId: number): GrantItem => ({ kind: 'device', deviceId })
  it('with device grants passes naming granted cameras only', () => {
    expect(ok(person(device(GRANTED)), { deviceIds: [GRANTED] })).toBe(true)
    expect(ok(person(device(GRANTED)), { deviceIds: [GRANTED, OTHER] })).toBe(false)
  })
  it('with device grants is refused when naming none (no fleet scan)', () => {
    expect(ok(person(device(GRANTED)), {})).toBe(false)
  })
  it('with no scopes at all is refused when naming none', () => {
    expect(ok(person(), {})).toBe(false)
    expect(ok(person(), { deviceId: GRANTED })).toBe(false)
  })
  it('with an empty scope list is refused', () => {
    expect(ok([], {})).toBe(false)
    expect(ok([], { deviceId: GRANTED })).toBe(false)
  })
  it('with all-devices may name none', () => {
    expect(ok(person({ kind: 'all-devices' }), {})).toBe(true)
  })
})
