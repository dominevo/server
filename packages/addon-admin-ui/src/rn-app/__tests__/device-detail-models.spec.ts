import { DEVICE_TYPE_ICON, DeviceFeature, DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { parseIntegrations } from '../integrations/integrations-schemas.js'
import {
  parseDeviceBindings,
  parseDeviceRecord,
  parseIdentityLinks,
  parsePowerStatus,
  parseStateSnapshot,
} from '../devices/detail/detail-schemas.js'
import {
  FALLBACK_GLYPH,
  FEATURE_BATTERY_OPERATED,
  FEATURE_REBOOTABLE,
  FEATURE_RESYNCABLE,
  TYPE_CAMERA,
  TYPE_CONTAINER,
  TYPE_GLYPHS,
  batteryBadge,
  deviceGlyph,
  deviceMenuItems,
  integrationName,
  networkGlyph,
  networkLinkBadge,
  ownerLabel,
  resolveDeviceIntegration,
  restartTargetName,
} from '../devices/detail/device-header-model.js'
import {
  capabilityIds,
  capabilityLabel,
  factLabel,
  hardwareRows,
  identifierRows,
  identityLinkRows,
  isWrapperBinding,
} from '../devices/detail/device-info-model.js'
import { DEVICE_LOG_LIMIT, deviceLogQueryInput } from '../devices/detail/device-logs-model.js'
import { stateSections } from '../devices/detail/device-state-model.js'
import {
  SPARKLINE_SAMPLES,
  appendSamples,
  bitrateQuantity,
  metricsInput,
  packetLossIsWarning,
  routingNodeId,
} from '../devices/detail/device-stats-model.js'
import {
  RAW_CAMERA_RECORD,
  RAW_DEVICE_BINDINGS,
  RAW_IDENTITY_LINKS,
  RAW_INTEGRATIONS,
  RAW_POWER_LINKED,
  RAW_STATE,
} from './devices-fixtures.js'

const INTEGRATIONS = parseIntegrations(RAW_INTEGRATIONS) ?? []
const RECORD = parseDeviceRecord(RAW_CAMERA_RECORD)
const BINDINGS = parseDeviceBindings(RAW_DEVICE_BINDINGS) ?? []
const STATE = parseStateSnapshot(RAW_STATE)
const POWER = parsePowerStatus(RAW_POWER_LINKED)

describe('the ids restated from @dominevo/types', () => {
  it('are the ones the hub sends', () => {
    expect(FEATURE_REBOOTABLE).toBe(DeviceFeature.Rebootable)
    expect(FEATURE_BATTERY_OPERATED).toBe(DeviceFeature.BatteryOperated)
    expect(FEATURE_RESYNCABLE).toBe(DeviceFeature.Resyncable)
    expect(TYPE_CAMERA).toBe(DeviceType.Camera)
    expect(TYPE_CONTAINER).toBe(DeviceType.Container)
  })
  it('the type glyphs are the shared type icons, type for type', () => {
    expect(TYPE_GLYPHS).toEqual(DEVICE_TYPE_ICON)
    expect(FALLBACK_GLYPH).toBe(DEVICE_TYPE_ICON[DeviceType.Generic])
  })
})

describe('the integration of a device', () => {
  const cam = { integrationId: 'rtsp-1', addonId: 'provider-rtsp' }
  it('is unknown until the integrations answered, and then the device is named after its addon', () => {
    const unknown = resolveDeviceIntegration(cam, null)
    expect(unknown.kind).toBe('unknown')
    expect(integrationName(cam, unknown)).toBe('provider-rtsp')
  })
  it('resolves by id first, then by the owning addon', () => {
    expect(integrationName(cam, resolveDeviceIntegration(cam, INTEGRATIONS))).toBe('Front RTSP')
    const byAddon = { integrationId: null, addonId: 'provider-mqtt' }
    expect(integrationName(byAddon, resolveDeviceIntegration(byAddon, INTEGRATIONS))).toBe(
      'House MQTT',
    )
  })
  it('an id no integration has is an orphan, never the addon fallback', () => {
    const orphan = { integrationId: 'gone', addonId: 'provider-rtsp' }
    expect(resolveDeviceIntegration(orphan, INTEGRATIONS).kind).toBe('orphan')
    expect(resolveDeviceIntegration({ integrationId: null, addonId: 'x' }, INTEGRATIONS).kind).toBe(
      'orphan',
    )
    expect(resolveDeviceIntegration({ integrationId: null, addonId: '' }, INTEGRATIONS).kind).toBe(
      'unlinked',
    )
  })
  it('restart names the integration only when its addon serves the device', () => {
    expect(restartTargetName(cam, resolveDeviceIntegration(cam, INTEGRATIONS))).toBe('Front RTSP')
    const served = { integrationId: 'mqtt-1', addonId: 'provider-rtsp' }
    expect(restartTargetName(served, resolveDeviceIntegration(served, INTEGRATIONS))).toBe(
      'provider-rtsp',
    )
  })
})

describe('the header badges', () => {
  it('the owner is the display name, else the username, and nothing while unknown', () => {
    const users = [
      { id: 'u1', username: 'ann', displayName: ' Ann B ' },
      { id: 'u2', username: 'bob', displayName: '  ' },
    ]
    expect(ownerLabel('u1', users)).toBe('Ann B')
    expect(ownerLabel('u2', users)).toBe('bob')
    expect(ownerLabel('u3', users)).toBeNull()
    expect(ownerLabel('u1', null)).toBeNull()
    expect(ownerLabel(null, users)).toBeNull()
  })
  it('a battery badge needs the feature AND the slice', () => {
    expect(batteryBadge([FEATURE_BATTERY_OPERATED], STATE)).toEqual({
      level: 42,
      charging: 'solar',
    })
    expect(batteryBadge([], STATE)).toBeNull()
    expect(batteryBadge([FEATURE_BATTERY_OPERATED], null)).toBeNull()
    expect(batteryBadge([FEATURE_BATTERY_OPERATED], { battery: {} })).toEqual({
      level: null,
      charging: 'unknown',
    })
  })
  it('a network badge is the link slice', () => {
    expect(networkLinkBadge(STATE)).toEqual({ type: 'wifi', signal: 72, ssid: 'Home' })
    expect(networkLinkBadge({})).toBeNull()
    expect(networkLinkBadge({ 'network-link': { type: 'mesh' } })).toEqual({
      type: 'unknown',
      signal: null,
      ssid: null,
    })
    expect(networkGlyph('ethernet')).toBe('ethernet-port')
  })
  it("the operator's icon wins over the type's, and an unknown type is the generic box", () => {
    expect(deviceGlyph('camera', 'cctv')).toBe('cctv')
    expect(deviceGlyph('camera', null)).toBe('camera')
    expect(deviceGlyph('not-a-type', null)).toBe('box')
  })
})

describe('the actions menu', () => {
  it('offers only what always applies while nothing is known', () => {
    expect(deviceMenuItems({ features: null, disabled: false, power: null })).toEqual([
      'restartAddon',
      'disable',
      'remove',
    ])
    expect(deviceMenuItems({ features: [], disabled: true, power: null })).toEqual([
      'restartAddon',
      'enable',
      'remove',
    ])
  })
  it('reboot needs the feature; the power actions need a linked switch', () => {
    expect(
      deviceMenuItems({ features: [FEATURE_REBOOTABLE], disabled: false, power: POWER }),
    ).toEqual([
      'reboot',
      'powerOn',
      'powerOff',
      'forceRestart',
      'restartAddon',
      'disable',
      'remove',
    ])
    const unlinked = parsePowerStatus({ ...RAW_POWER_LINKED, linked: false })
    expect(deviceMenuItems({ features: [], disabled: false, power: unlinked })).not.toContain(
      'forceRestart',
    )
  })
  it('a switch that cannot be set keeps only the restart; a running restart is not offered again', () => {
    const fixed = parsePowerStatus({ ...RAW_POWER_LINKED, switchSettable: false })
    expect(deviceMenuItems({ features: [], disabled: false, power: fixed })).toEqual([
      'forceRestart',
      'restartAddon',
      'disable',
      'remove',
    ])
    const busy = parsePowerStatus({ ...RAW_POWER_LINKED, restartInProgress: true })
    expect(deviceMenuItems({ features: [], disabled: false, power: busy })).toEqual([
      'powerOn',
      'powerOff',
      'restartAddon',
      'disable',
      'remove',
    ])
  })
})

describe('device info', () => {
  it('capabilities are the declared features, else what the own addon binds without the infrastructure', () => {
    expect(capabilityIds(['rebootable'], BINDINGS)).toEqual(['rebootable'])
    expect(capabilityIds([], BINDINGS)).toEqual(['streaming', 'device-admin-link'])
    expect(capabilityIds([], null)).toEqual([])
    expect(capabilityLabel('pan-tilt-zoom')).toBe('PTZ')
    expect(capabilityLabel('made-up')).toBe('made-up')
  })
  it('a wrapper binding is one another addon provides, or a collection contributes', () => {
    const own = { providerAddonId: 'a', nativeAddonId: 'a', collectionSource: false }
    expect(isWrapperBinding(own)).toBe(false)
    expect(isWrapperBinding({ ...own, providerAddonId: 'b' })).toBe(true)
    expect(isWrapperBinding({ ...own, collectionSource: true })).toBe(true)
  })
  it('hardware facts come in the fixed order, then the rest by name; nested values are not facts', () => {
    expect(hardwareRows(RECORD?.metadata ?? {})).toEqual([
      { key: 'manufacturer', label: 'Manufacturer', value: 'Acme' },
      { key: 'model', label: 'Model', value: 'X1' },
      { key: 'firmware', label: 'Firmware', value: '1.2' },
      { key: 'zone', label: 'Zone', value: 'north' },
    ])
    expect(factLabel('serialNumber')).toBe('Serial Number')
    expect(factLabel('item_no')).toBe('Item no')
  })
  it('identifiers come in the fixed order, marked when derived; an unlisted kind is left out', () => {
    expect(identifierRows(RECORD?.identifiers ?? [])).toEqual([
      { key: 'mac#0', kind: 'mac', value: 'aa:bb', derived: false },
      { key: 'ip#0', kind: 'ip', value: '10.0.0.7', derived: true },
    ])
  })
  it('identity links name the other side and the relation as seen from this device', () => {
    const answer = parseIdentityLinks(RAW_IDENTITY_LINKS)
    if (answer === null) throw new Error('fixture')
    expect(identityLinkRows(answer, 101)).toEqual([
      {
        id: 'l1',
        relation: 'powered-by',
        proposed: false,
        otherDeviceId: 201,
        otherStableId: 'port-3',
        otherAddonId: 'provider-unifi',
      },
      {
        id: 'l2',
        relation: 'same-device',
        proposed: true,
        otherDeviceId: null,
        otherStableId: 'onvif-9',
        otherAddonId: 'provider-onvif',
      },
    ])
    expect(identityLinkRows(answer, 201)?.[0]?.relation).toBe('powers')
    expect(identityLinkRows({ status: 'not-loaded' }, 101)).toBeNull()
  })
})

describe('camera figures', () => {
  it('the metrics are routed to the pipeline node, never to an addon runner', () => {
    expect(routingNodeId({ agentNodeId: 'agent-1' })).toBe('agent-1')
    expect(routingNodeId({ agentNodeId: 'addon:pipeline' })).toBeNull()
    expect(routingNodeId({ agentNodeId: '' })).toBeNull()
    expect(routingNodeId(null)).toBeNull()
    expect(metricsInput(7, 'agent-1')).toEqual({ deviceId: 7, nodeId: 'agent-1' })
    expect(metricsInput(7, null)).toEqual({ deviceId: 7 })
  })
  it('a bitrate switches unit at 1000 kbps and a missing one stays missing', () => {
    expect(bitrateQuantity(850.4)).toEqual({ value: 850, unit: 'kbps' })
    expect(bitrateQuantity(2440)).toEqual({ value: 2.4, unit: 'Mbps' })
    expect(bitrateQuantity(null)).toBeNull()
    expect(bitrateQuantity(-1)).toBeNull()
  })
  it('packet loss warns above one percent only', () => {
    expect(packetLossIsWarning(1)).toBe(false)
    expect(packetLossIsWarning(1.1)).toBe(true)
    expect(packetLossIsWarning(null)).toBe(false)
  })
  it('the sparkline history is bounded, keeps a missing reading as a gap and drops a gone stream', () => {
    const first = appendSamples({ old: [1] }, [{ streamId: 'main', observedBitrateKbps: null }])
    expect(first).toEqual({ main: [null] })
    let history = first
    for (let i = 0; i < SPARKLINE_SAMPLES + 5; i++)
      history = appendSamples(history, [{ streamId: 'main', observedBitrateKbps: i }])
    expect(history.main).toHaveLength(SPARKLINE_SAMPLES)
    expect(history.main?.at(-1)).toBe(SPARKLINE_SAMPLES + 4)
  })
})

describe('device logs', () => {
  it("asks the device's own lines; a container's by the container tag", () => {
    expect(deviceLogQueryInput(101, 'camera', 'warn')).toEqual({
      level: 'warn',
      limit: DEVICE_LOG_LIMIT,
      tags: { deviceId: 101 },
    })
    expect(deviceLogQueryInput(200, TYPE_CONTAINER, 'info').tags).toEqual({
      containerDeviceId: 200,
    })
  })
})

describe('device state', () => {
  it('one section per capability by name; plain fields as rows, structured ones kept whole', () => {
    if (STATE === null) throw new Error('fixture')
    const sections = stateSections(STATE)
    expect(sections.map((s) => s.cap)).toEqual(['battery', 'motion', 'network-link'])
    expect(sections[1]).toEqual({
      cap: 'motion',
      fields: [
        { key: 'detected', value: 'true' },
        { key: 'since', value: null },
      ],
      structured: { zones: ['a'] },
    })
    expect(sections[0]?.structured).toBeNull()
  })
})
