import { DeviceType, type DiscoveryHit } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type OfflineTarget, setBrokerDevicesOnline } from '../esphome-broker-devices.js'
import {
  boardCandidates,
  boardsFromHits,
  ESPHOME_DISCOVERY_MODES,
  proposeBoards,
} from '../esphome-discovery.js'

function boardHit(
  host: string,
  instance: string,
  serviceHost: string,
  port: number,
  txt: Record<string, string> = {},
): DiscoveryHit {
  return { modeIndex: 0, host, port, mdns: { instance, host: serviceHost, port, txt } }
}

describe('ESPHome mDNS discovery', () => {
  it('declares one mDNS browse for the esphomelib service', () => {
    expect(ESPHOME_DISCOVERY_MODES).toEqual([{ kind: 'mdns', serviceType: '_esphomelib._tcp' }])
  })

  it('reads a board out of an mDNS hit', () => {
    expect(
      boardsFromHits([
        boardHit('192.0.2.30', 'kitchen._esphomelib._tcp.local', 'Kitchen.local', 6054),
      ]),
    ).toEqual([
      {
        host: '192.0.2.30',
        mdnsName: 'kitchen.local',
        port: 6054,
        name: 'kitchen',
        id: 'kitchen',
        encrypted: false,
        mac: '',
      },
    ])
  })

  it('collects each host once and skips a hit without an mDNS record', () => {
    const hit = boardHit('192.0.2.30', 'kitchen', 'kitchen.local', 6053)
    expect(
      boardsFromHits([hit, hit, { modeIndex: 0, host: '192.0.2.31', port: 6053 }]),
    ).toHaveLength(1)
  })

  it('turns a hit into a pickable candidate and skips a configured host', () => {
    const hit = boardHit('192.0.2.30', 'kitchen._esphomelib._tcp.local', 'kitchen.local', 6053)
    expect(boardCandidates([hit], [])).toMatchObject([
      {
        stableId: 'esphome:kitchen',
        type: DeviceType.Container,
        suggestedName: 'kitchen',
        prefilledConfig: { host: '192.0.2.30', mdnsName: 'kitchen.local', port: 6053 },
        selectable: true,
      },
    ])
    expect(boardCandidates([hit], ['192.0.2.30'])).toEqual([])
  })

  it('carries the announced MAC as the hit identity, so a scan hit matches its adopted board', () => {
    const hit = boardHit(
      '192.0.2.50',
      'switch-luci-veranda-2._esphomelib._tcp.local',
      'switch-luci-veranda-2.local',
      6053,
      { mac: '3AA912F8AB01' },
    )
    expect(boardCandidates([hit], [])[0]?.sourceInfo).toEqual({
      id: 'switch-luci-veranda-2',
      system: 'esphome',
      uniqueId: '3aa912f8ab01',
    })
  })

  it('declares the MAC, name and address a board announced', () => {
    const [board] = boardCandidates(
      [boardHit('192.0.2.50', 'attic', 'attic.local', 6053, { mac: 'aabbccddee01' })],
      [],
    )
    expect(board?.identifiers?.mac?.map((m) => m.value)).toEqual(['aa:bb:cc:dd:ee:01'])
    expect(board?.identifiers?.ip?.value).toBe('192.0.2.50')
    expect(board?.identifiers?.hostname?.value).toBe('attic')
  })

  it('declares no MAC for a board that announced none', () => {
    const [board] = boardCandidates([boardHit('192.0.2.51', 'shed', 'shed.local', 6053)], [])
    expect(board?.identifiers?.mac).toBeUndefined()
    expect(board?.identifiers?.ip?.value).toBe('192.0.2.51')
  })

  it('asks for the key of an encrypted board only', () => {
    const encrypted = boardHit('192.0.2.40', 'attic', 'attic.local', 6053, {
      api_encryption: 'Noise_NNpsk0_25519_ChaChaPoly_SHA256',
    })
    const plain = boardHit('192.0.2.41', 'shed', 'shed.local', 6053, { mac: 'aabbccddeeff' })
    const [attic, shed] = boardCandidates([encrypted, plain], [])
    expect(attic?.needsParams).toEqual(['encryptionKey'])
    expect(shed?.needsParams).toBeUndefined()
  })

  it('does not propose a board that is already configured', () => {
    const found = [
      { host: '10.0.0.1', mdnsName: '', port: 6053, name: 'a', id: 'a', encrypted: false, mac: '' },
      { host: '10.0.0.2', mdnsName: '', port: 6053, name: 'b', id: 'b', encrypted: false, mac: '' },
    ]
    expect(proposeBoards(found, ['10.0.0.1']).map((b) => b.id)).toEqual(['b'])
    expect(proposeBoards(found, ['B.local']).map((b) => b.id)).toEqual(['a'])
  })
})

describe('setBrokerDevicesOnline', () => {
  function target(brokerId: string, online: boolean): OfflineTarget & { flips: number } {
    const t = {
      online,
      flips: 0,
      config: { get: (key: string): unknown => (key === 'brokerId' ? brokerId : undefined) },
      markOnline(next: boolean): void {
        t.online = next
        t.flips += 1
      },
    }
    return t
  }

  it('tells every device of the board in question, and no other board', () => {
    const mine = target('a', true)
    const mineOff = target('a', false)
    const other = target('b', true)
    expect(setBrokerDevicesOnline([mine, mineOff, other], 'a', false)).toBe(2)
    expect(mine.online).toBe(false)
    expect(other.flips).toBe(0)
  })

  it('tells a device whose state already reads online, so a presumed state is confirmed', () => {
    const restored = target('a', true)
    setBrokerDevicesOnline([restored], 'a', true)
    expect(restored.flips).toBe(1)
  })
})
