import { describe, expect, it } from 'vitest'
import {
  parseAdminLink,
  parseAudioLevel,
  parseCameraMetrics,
  parseDeviceBindings,
  parseDeviceRecord,
  parseIdentityLinks,
  parseMutedDeviceIds,
  parseOwnerUsers,
  parsePipelineAssignment,
  parsePowerAnswer,
  parsePowerStatus,
  parseResyncAnswer,
  parseStateSnapshot,
  parseStreamStats,
} from '../devices/detail/detail-schemas.js'
import {
  RAW_CAMERA_RECORD,
  RAW_DEVICE_BINDINGS,
  RAW_IDENTITY_LINKS,
  RAW_METRICS,
  RAW_POWER_LINKED,
  RAW_STREAM_STATS,
} from './devices-fixtures.js'

describe('the device record', () => {
  it('keeps the features, the owner, the icon override and the printable metadata', () => {
    const record = parseDeviceRecord(RAW_CAMERA_RECORD)
    expect(record?.features).toEqual(['rebootable', 'battery-operated', 'resyncable'])
    expect(record?.ownerUserId).toBe('u1')
    expect(record?.displayIcon).toBe('cctv')
    expect(record?.metadata).toEqual({
      firmware: '1.2',
      model: 'X1',
      zone: 'north',
      manufacturer: 'Acme',
    })
    expect(record?.identifiers).toContainEqual({ kind: 'ip', value: '10.0.0.7', derived: true })
  })
  it('what the hub omits is not known, never empty or false', () => {
    const bare = parseDeviceRecord({ id: 1, addonId: 'a', type: 'sensor', ownerUserId: '' })
    expect(bare).toEqual({
      id: 1,
      addonId: 'a',
      type: 'sensor',
      features: [],
      role: null,
      lastSeenAt: null,
      ownerUserId: null,
      displayIcon: null,
      metadata: {},
      identifiers: [],
    })
    expect(parseDeviceRecord({ id: 1 })).toBeNull()
    expect(parseDeviceRecord(null)).toBeNull()
  })
})

describe('bindings and identity links', () => {
  it('one malformed entry fails the answer instead of shortening the list', () => {
    expect(parseDeviceBindings(RAW_DEVICE_BINDINGS)).toHaveLength(4)
    expect(parseDeviceBindings({ entries: [{ capName: 'x' }] })).toBeNull()
    expect(parseDeviceBindings([])).toBeNull()
  })
  it('a store that has not loaded is its own answer', () => {
    expect(parseIdentityLinks({ status: 'not-loaded', reason: 'boot' })).toEqual({
      status: 'not-loaded',
    })
    const answered = parseIdentityLinks(RAW_IDENTITY_LINKS)
    expect(answered?.status === 'answered' ? answered.links.length : -1).toBe(3)
    expect(parseIdentityLinks({ status: 'answered', links: [{ id: 'x' }] })).toBeNull()
    expect(parseIdentityLinks({ status: 'other' })).toBeNull()
  })
})

describe('live figures', () => {
  it('a figure the runner did not send is null, never zero', () => {
    expect(parseCameraMetrics(RAW_METRICS)?.actualFps).toBe(4.8)
    expect(parseCameraMetrics({ phase: 'idle', actualFps: Number.NaN })).toEqual({
      phase: 'idle',
      detectionMode: null,
      configuredFps: null,
      actualFps: null,
      queueDepth: null,
      avgInferenceTimeMs: null,
      droppedFrames: null,
    })
    expect(parseAudioLevel({ level: { dbfs: -42.5 } })).toEqual({ dbfs: -42.5 })
    expect(parseAudioLevel({})).toEqual({ dbfs: null })
    expect(parsePipelineAssignment({ agentNodeId: 'n1' })).toEqual({ agentNodeId: 'n1' })
    expect(parsePipelineAssignment('x')).toBeNull()
  })
  it('stream stats are one row per stream', () => {
    expect(parseStreamStats(RAW_STREAM_STATS)).toEqual([
      {
        streamId: 'main',
        nominalBitrateKbps: 4000,
        observedBitrateKbps: 850,
        peakBitrateKbps: 5200,
        packetLossPercent: 2.5,
        lastUpdated: 1,
      },
    ])
    expect(parseStreamStats({ streams: { main: 3 } })).toBeNull()
    expect(parseStreamStats({})).toBeNull()
  })
})

describe('power, links and the rest', () => {
  it('a power status needs `linked`; settable stays unknown when unsaid', () => {
    expect(parsePowerStatus(RAW_POWER_LINKED)).toEqual({
      linked: true,
      switchName: 'Porch plug',
      switchSettable: null,
      switchOn: true,
      restartInProgress: false,
    })
    expect(parsePowerStatus({})).toBeNull()
  })
  it('a refused power command carries the hub sentence', () => {
    expect(parsePowerAnswer({ accepted: true })).toEqual({ accepted: true })
    expect(
      parsePowerAnswer({ accepted: false, reason: 'offline', message: 'Switch offline' }),
    ).toEqual({ accepted: false, message: 'Switch offline' })
    expect(parsePowerAnswer({ success: true })).toBeNull()
  })
  it('an admin link needs an address and a known target', () => {
    const link = { url: 'http://10.0.0.7', label: 'Open', target: 'device', host: '10.0.0.7' }
    expect(parseAdminLink(link)).toEqual(link)
    expect(parseAdminLink({ ...link, target: 'elsewhere' })).toBeNull()
    expect(parseAdminLink({ ...link, url: '' })).toBeNull()
  })
  it('mutes, snapshot, users and the resync answer', () => {
    expect(parseMutedDeviceIds({ mutedDeviceIds: [1, 'x', 3] })).toEqual([1, 3])
    expect(parseMutedDeviceIds({})).toBeNull()
    expect(parseStateSnapshot({ a: { x: 1 }, b: 2 })).toEqual({ a: { x: 1 } })
    expect(parseOwnerUsers([{ id: 'u', username: 'n' }])).toEqual([
      { id: 'u', username: 'n', displayName: null },
    ])
    expect(parseOwnerUsers([{ id: 'u' }])).toBeNull()
    expect(parseResyncAnswer({ changed: true, rebuiltChildren: 2 })).toEqual({
      changed: true,
      rebuiltChildren: 2,
    })
    expect(parseResyncAnswer({})).toBeNull()
  })
})
