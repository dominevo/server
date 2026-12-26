import { describe, expect, it } from 'vitest'
import { buildAddonRouteRequest } from '../addon-route-request.js'

const base = { params: { id: '4' }, query: { a: '1' }, body: { x: 1 }, headers: { h: 'v' } }

describe('buildAddonRouteRequest', () => {
  it('hands the resolved instance to the handler of a public route', () => {
    const request = buildAddonRouteRequest({ ...base, instanceId: 'second' })
    expect(request.instanceId).toBe('second')
    expect(request.params).toEqual({ id: '4' })
    expect(request.user).toBeUndefined()
  })

  it('hands the resolved instance beside the verified caller', () => {
    const request = buildAddonRouteRequest({
      ...base,
      instanceId: 'export-x',
      caller: { user: { id: 'u1', username: 'admin', isAdmin: true } },
    })
    expect(request.instanceId).toBe('export-x')
    expect(request.user?.username).toBe('admin')
  })

  it('names no instance for a route that is not per-instance', () => {
    const request = buildAddonRouteRequest({ ...base, instanceId: undefined })
    expect('instanceId' in request).toBe(false)
  })

  it('hands the client key of the hub, never the one the client wrote', () => {
    const headers = { h: 'v', 'x-dominevo-client-key': 'mine' }
    const request = buildAddonRouteRequest({
      ...base,
      headers,
      clientKey: '203.0.113.9',
      instanceId: undefined,
    })
    expect(request.headers).toEqual({ h: 'v', 'x-dominevo-client-key': '203.0.113.9' })
    const none = buildAddonRouteRequest({
      ...base,
      headers,
      clientKey: null,
      instanceId: undefined,
    })
    expect(none.headers).toEqual({ h: 'v' })
  })

  it('never hands the handler a caller header the client wrote', () => {
    const request = buildAddonRouteRequest({
      ...base,
      headers: { h: 'v', 'x-dominevo-user-id': 'admin-1', 'x-dominevo-user-admin': '1' },
      instanceId: undefined,
    })
    expect(request.headers).toEqual({ h: 'v' })
  })
})
