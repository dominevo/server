/**
 * Which addresses the hub answers with (planning#1368): at home and on the mesh, never a public one.
 *
 * Disarm: no `isHomeOrMesh` in `ownAddresses` -> "leaves out what the internet reaches".
 */
import { describe, expect, it } from 'vitest'
import { ADDRESSES_MAX } from '../limits.js'
import { isHomeOrMesh, ownAddresses } from '../own-addresses.js'

const at = (address: string, internal = false) => ({
  address,
  internal,
  family: address.includes(':') ? 'IPv6' : 'IPv4',
})

describe('the addresses of the hub', () => {
  it('are the ones at home and on the mesh, the short ones first', () => {
    expect(
      ownAddresses({
        eth0: [at('fd12:3456::7'), at('192.168.1.7')],
        tailscale0: [at('100.101.102.103'), at('fd7a:115c:a1e0::9')],
      }),
    ).toEqual(['192.168.1.7', '100.101.102.103', 'fd12:3456::7', 'fd7a:115c:a1e0::9'])
  })

  it('leaves out what the internet reaches, this host itself and link-local ones', () => {
    expect(
      ownAddresses({
        eth0: [at('203.0.113.7'), at('2001:db8::7'), at('169.254.3.4'), at('fe80::1%eth0')],
        lo: [at('127.0.0.1', true), at('::1', true)],
      }),
    ).toEqual([])
  })

  it('leaves out the networks of containers', () => {
    expect(
      ownAddresses({
        docker0: [at('172.17.0.1')],
        'br-1a2b': [at('172.18.0.1')],
        br0: [at('10.0.0.7')],
      }),
    ).toEqual(['10.0.0.7'])
  })

  it('are never more than a few', () => {
    const many = Array.from({ length: 40 }, (_, i) => at(`10.0.0.${String(i + 1)}`))
    expect(ownAddresses({ eth0: many })).toHaveLength(ADDRESSES_MAX)
  })

  it.each([
    ['192.168.1.7', true],
    ['100.64.0.1', true],
    ['100.128.0.1', false],
    ['172.32.0.1', false],
    ['8.8.8.8', false],
    ['::ffff:8.8.8.8', false],
    ['127.0.0.1', false],
    ['', false],
    ['somewhere.local', false],
  ])('%s: home or mesh is %s', (address, expected) => {
    expect(isHomeOrMesh(address)).toBe(expected)
  })
})
