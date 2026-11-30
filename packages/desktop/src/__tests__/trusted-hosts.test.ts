import { describe, expect, it } from 'vitest'
import type { HubRecord } from '../role/hub-pin-store'
import {
  EMPTY_TRUSTED_HOSTS,
  hostnameOf,
  migrateViewerHubs,
  pinForHost,
  withHostPin,
  withoutHostPin,
} from '../role/trusted-hosts'

const PIN_A = 'sha256/AAAA'
const PIN_B = 'sha256/BBBB'

describe('trusted hosts', () => {
  it('keys a pin by hostname, so a port change does not lose it', () => {
    expect(hostnameOf('https://Hub.LAN:4443')).toBe('hub.lan')
    expect(hostnameOf('https://hub.lan')).toBe('hub.lan')
    expect(hostnameOf('hub.lan:4443')).toBeNull()
    const record = withHostPin(EMPTY_TRUSTED_HOSTS, 'hub.lan', PIN_A)
    expect(pinForHost(record, 'hub.lan')).toBe(PIN_A)
    expect(pinForHost(record, 'other.lan')).toBeNull()
    expect(pinForHost(withoutHostPin(record, 'hub.lan'), 'hub.lan')).toBeNull()
    // Immutable.
    expect(pinForHost(EMPTY_TRUSTED_HOSTS, 'hub.lan')).toBeNull()
  })
})

describe('migrateViewerHubs', () => {
  const legacy: HubRecord = {
    activeHubId: 'b-lan-4443',
    hubs: [
      {
        id: 'a-lan-4443',
        origin: 'https://a.lan:4443',
        label: 'A',
        pinnedIssuerFingerprint: PIN_A,
      },
      {
        id: 'b-lan-4443',
        origin: 'https://b.lan:4443',
        label: 'B',
        pinnedIssuerFingerprint: PIN_B,
      },
      { id: 'c-lan-4443', origin: 'https://c.lan:4443', label: 'C', pinnedIssuerFingerprint: null },
    ],
  }

  it('re-keys every pin per hostname and lists the origins, active first', () => {
    const result = migrateViewerHubs(legacy, EMPTY_TRUSTED_HOSTS)
    expect(pinForHost(result.trusted, 'a.lan')).toBe(PIN_A)
    expect(pinForHost(result.trusted, 'b.lan')).toBe(PIN_B)
    expect(pinForHost(result.trusted, 'c.lan')).toBeNull()
    expect(result.origins).toEqual([
      'https://b.lan:4443',
      'https://a.lan:4443',
      'https://c.lan:4443',
    ])
    expect(result.conflicts).toEqual([])
  })

  it('never overwrites a pin already held for the hostname, and reports a same-host disagreement', () => {
    const held = withHostPin(EMPTY_TRUSTED_HOSTS, 'a.lan', 'sha256/HELD')
    expect(pinForHost(migrateViewerHubs(legacy, held).trusted, 'a.lan')).toBe('sha256/HELD')

    const twoPorts: HubRecord = {
      activeHubId: null,
      hubs: [
        { id: 'x-4443', origin: 'https://x.lan:4443', label: 'x', pinnedIssuerFingerprint: PIN_A },
        { id: 'x-8443', origin: 'https://x.lan:8443', label: 'x', pinnedIssuerFingerprint: PIN_B },
      ],
    }
    const result = migrateViewerHubs(twoPorts, EMPTY_TRUSTED_HOSTS)
    expect(pinForHost(result.trusted, 'x.lan')).toBe(PIN_A)
    expect(result.conflicts).toEqual(['x.lan'])
  })

  it('migrates an empty record to nothing', () => {
    const result = migrateViewerHubs({ hubs: [], activeHubId: null }, EMPTY_TRUSTED_HOSTS)
    expect(result.origins).toEqual([])
    expect(result.trusted).toEqual(EMPTY_TRUSTED_HOSTS)
  })
})
