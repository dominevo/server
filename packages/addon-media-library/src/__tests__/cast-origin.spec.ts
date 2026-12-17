import type { HubAddressBook, HubAddressRow } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { resolveCastOrigin } from '../cast/cast-origin.js'

function row(baseUrl: string, kind: HubAddressRow['kind']): HubAddressRow {
  return {
    label: baseUrl,
    baseUrl,
    kind,
    interfaceKind: 'lan',
    plausible: true,
    plausibleReason: '',
    priority: 0,
    detected: true,
    custom: kind === 'custom',
    flags: [],
    inUse: [],
    eligible: [],
  }
}

function book(
  internal: string | null,
  listenerOrigins: readonly string[] | undefined,
  rows: readonly HubAddressRow[] = [],
): HubAddressBook {
  const none = { flagged: null, resolved: null, source: 'none' as const }
  return {
    rows,
    roles: {
      appConnections: { flagged: [], resolved: [], source: 'none' },
      notificationTaps: none,
      internal: { flagged: null, resolved: internal, source: 'auto' },
      publicEndpoint: none,
    },
    appLinkHub: null,
    listenerOrigins,
  }
}

describe('resolveCastOrigin', () => {
  it('chooses the http listener on the internal host, keeping its port', () => {
    const result = resolveCastOrigin(
      book('https://192.168.1.9:4443', [
        'https://192.168.1.9:4443',
        'http://192.168.1.9:4000',
        'http://192.168.1.20:4000',
      ]),
    )
    expect(result).toEqual({ ok: true, origin: 'http://192.168.1.9:4000' })
  })

  it('refuses when only https listeners exist', () => {
    const result = resolveCastOrigin(book('https://192.168.1.9:4443', ['https://192.168.1.9:4443']))
    expect(result).toEqual({ ok: false, reason: 'no-lan-origin' })
  })

  it('chooses an http listener on another LAN address', () => {
    const result = resolveCastOrigin(
      book('https://192.168.1.9:4443', ['https://192.168.1.9:4443', 'http://10.0.0.5:4000/']),
    )
    expect(result).toEqual({ ok: true, origin: 'http://10.0.0.5:4000' })
  })

  it('refuses when listenerOrigins is absent', () => {
    expect(resolveCastOrigin(book('https://192.168.1.9:4443', undefined))).toEqual({
      ok: false,
      reason: 'no-lan-origin',
    })
  })

  it('refuses an http public or custom origin only', () => {
    const result = resolveCastOrigin(
      book(
        'https://192.168.1.9:4443',
        ['http://hub.example.com:80', 'http://203.0.113.7:8080'],
        [row('http://hub.example.com:80', 'public'), row('http://203.0.113.7:8080', 'custom')],
      ),
    )
    expect(result).toEqual({ ok: false, reason: 'no-lan-origin' })
  })

  it('trusts the row kind over the address shape', () => {
    const result = resolveCastOrigin(
      book(null, ['http://192.168.1.50:4000'], [row('http://192.168.1.50:4000', 'custom')]),
    )
    expect(result).toEqual({ ok: false, reason: 'no-lan-origin' })
  })

  it('does not choose an implausible lan-ipv4 row, whatever its address looks like', () => {
    const implausible: HubAddressRow = {
      ...row('http://172.17.0.2:4000', 'lan-ipv4'),
      plausible: false,
    }
    const result = resolveCastOrigin(book(null, ['http://172.17.0.2:4000'], [implausible]))
    expect(result).toEqual({ ok: false, reason: 'no-lan-origin' })
  })

  it('recognises private IPv4, IPv6 and .local hosts when no row names them', () => {
    for (const origin of [
      'http://172.16.3.4:4000',
      'http://[fd00::1]:4000',
      'http://hub.local:4000',
    ]) {
      expect(resolveCastOrigin(book(null, [origin]))).toEqual({ ok: true, origin })
    }
  })

  it('does not take a public address with no row as LAN', () => {
    expect(resolveCastOrigin(book(null, ['http://8.8.8.8:4000']))).toEqual({
      ok: false,
      reason: 'no-lan-origin',
    })
  })
})
