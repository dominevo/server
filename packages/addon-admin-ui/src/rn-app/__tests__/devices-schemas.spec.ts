import { describe, expect, it } from 'vitest'
import {
  parseCameraSwitches,
  parseDeviceNodes,
  parseDevices,
  parseLinkedDevices,
  parseNodeNames,
} from '../devices/devices-schemas.js'
import {
  RAW_BINDINGS,
  RAW_CAMERA,
  RAW_DEVICES,
  RAW_LINKED,
  RAW_NODE_DIRECTORY,
  RAW_SWITCHES,
} from './devices-fixtures.js'

describe('parseDevices', () => {
  it('keeps what the screens show, and an omitted field is null', () => {
    const devices = parseDevices(RAW_DEVICES)
    expect(devices?.find((d) => d.id === 101)).toEqual({
      id: 101,
      stableId: 'cam-front',
      addonId: 'provider-rtsp',
      type: 'camera',
      name: 'Front door',
      alias: 'front_door',
      location: 'Porch',
      integrationId: 'rtsp-1',
      disabled: false,
      online: true,
      isCamera: true,
      parentDeviceId: null,
    })
    const box = devices?.find((d) => d.id === 200)
    expect(box?.alias).toBeNull()
    expect(box?.integrationId).toBeNull()
    expect(devices?.find((d) => d.id === 201)?.parentDeviceId).toBe(200)
  })
  it('one malformed row fails the whole answer: a short list would read as "that is all"', () => {
    expect(parseDevices([RAW_CAMERA, { ...RAW_CAMERA, online: 'yes' }])).toBeNull()
    expect(parseDevices([{ ...RAW_CAMERA, id: undefined }])).toBeNull()
    expect(parseDevices({ devices: [] })).toBeNull()
  })
  it('an empty list is an answer', () => {
    expect(parseDevices([])).toEqual([])
  })
})

describe('parseDeviceNodes', () => {
  it('the distinct nodes serving each device, sorted', () => {
    const nodes = parseDeviceNodes(RAW_BINDINGS)
    expect(nodes?.get(101)).toEqual(['agent-1', 'hub'])
    expect(nodes?.get(200)).toEqual([])
    expect(nodes?.has(202)).toBe(false)
  })
  it('an entry without a node fails the answer', () => {
    expect(parseDeviceNodes([{ deviceId: 1, entries: [{ capName: 'x' }] }])).toBeNull()
    expect(parseDeviceNodes([{ deviceId: 1 }])).toBeNull()
  })
})

describe('the smaller reads', () => {
  it('node names by id', () => {
    expect(parseNodeNames(RAW_NODE_DIRECTORY)?.get('agent-1')).toBe('Garage')
    expect(parseNodeNames({ nodes: [{ id: 'x' }] })).toBeNull()
    expect(parseNodeNames([])).toBeNull()
  })
  it('linked devices', () => {
    expect(parseLinkedDevices(RAW_LINKED)).toEqual([
      { deviceId: 201, name: 'Boiler temperature', location: null },
    ])
    expect(parseLinkedDevices({ mode: 'manual' })).toBeNull()
  })
  it('camera switches keep the hub label, cost and reason', () => {
    const rows = parseCameraSwitches(RAW_SWITCHES)
    expect(rows?.[0]).toEqual({
      id: 'recording',
      label: 'Recording',
      costWhenOff: 'Nothing is recorded from this camera.',
      available: true,
      unavailableReason: null,
      enabled: true,
    })
    expect(rows?.[1]?.unavailableReason).toBe('no-provider')
    expect(
      parseCameraSwitches({
        switches: [{ id: 'recording', label: 'Recording' }],
      }),
    ).toBeNull()
  })
})
