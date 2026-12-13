import { integrationPageHref } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  computeIntegrationGroups,
  providersWithoutInstance,
  instanceLabel,
  addDeviceModeLine,
  addDeviceRoute,
  addDeviceUrl,
  computeAddDeviceTargets,
  countDevicesByIntegration,
  setupIntegrationUrl,
} from '../add-device-targets'

const types = [
  { addonId: 'provider-reolink', name: 'Reolink', canAdd: true },
  { addonId: 'provider-hue', name: 'Hue', canAdd: true },
  { addonId: 'notification-center', name: 'Alarm', canAdd: true },
  { addonId: 'provider-onvif', name: 'ONVIF', canAdd: false },
]
const inst = (id: string, addonId: string, extra: object = {}) => ({
  id,
  addonId,
  name: id,
  enabled: true,
  ...extra,
})

describe('computeAddDeviceTargets', () => {
  it('lists each installed integration type, sorted, with its enabled instances', () => {
    const out = computeAddDeviceTargets(types, [
      inst('a', 'provider-reolink'),
      inst('b', 'provider-reolink', { enabled: false }),
    ])
    expect(out.map((t) => t.name)).toEqual(['Alarm', 'Hue', 'ONVIF', 'Reolink'])
    expect(out.find((t) => t.addonId === 'provider-reolink')?.instances.map((i) => i.id)).toEqual([
      'a',
    ])
    expect(out.find((t) => t.addonId === 'provider-hue')?.instances).toEqual([])
  })

  it('keeps a single-instance addon that already has its instance (canAdd is "another one can be created")', () => {
    const out = computeAddDeviceTargets(types, [inst('o', 'provider-onvif')])
    const onvif = out.find((t) => t.addonId === 'provider-onvif')
    expect(onvif?.instances.map((i) => i.id)).toEqual(['o'])
    expect(out.map((t) => t.addonId)).toContain('provider-onvif')
  })

  it('drops an addon whose only integration is fixed', () => {
    const out = computeAddDeviceTargets(types, [
      inst('nc', 'notification-center', { info: { fixed: true } }),
    ])
    expect(out.map((t) => t.addonId)).not.toContain('notification-center')
  })

  it('is empty when no integration type is installed', () => {
    expect(computeAddDeviceTargets([], [inst('a', 'x')])).toEqual([])
  })
})

describe('urls', () => {
  it('opens the add flow on the instance', () => {
    expect(addDeviceUrl('provider-reolink', 'int 1')).toBe(
      '/integrations/provider-reolink?instance=int%201&add=1',
    )
  })
  it('is the integration page of the instance (the one builder), plus the add flow', () => {
    expect(addDeviceUrl('provider-reolink', 'int_7')).toBe(
      `${integrationPageHref('provider-reolink', 'int_7')}&add=1`,
    )
  })
  it('opens the wizard on the addon', () => {
    expect(setupIntegrationUrl('provider-hue')).toBe('/integrations?setup=provider-hue')
  })
})

describe('addDeviceRoute', () => {
  const target = (instances: readonly string[]) => ({
    addonId: 'provider-reolink',
    name: 'Reolink',
    description: '',
    iconUrl: null,
    instances: instances.map((id) => inst(id, 'provider-reolink')),
  })
  it('no instance: the setup wizard', () => {
    expect(addDeviceRoute(target([]))).toEqual({
      kind: 'navigate',
      url: '/integrations?setup=provider-reolink',
    })
  })
  it('one instance: straight to its Add device flow', () => {
    expect(addDeviceRoute(target(['a']))).toEqual({
      kind: 'navigate',
      url: addDeviceUrl('provider-reolink', 'a'),
    })
  })
  it('several instances: ask which', () => {
    expect(addDeviceRoute(target(['a', 'b']))).toEqual({ kind: 'pick-instance' })
  })
})

describe('instanceLabel', () => {
  it('puts the brand before an instance name that does not carry it', () => {
    expect(instanceLabel('Reolink', 'Garage Home Hub')).toBe('Reolink · Garage Home Hub')
    expect(instanceLabel('Reolink', 'Standalone cameras')).toBe('Reolink · Standalone cameras')
  })
  it('does not repeat the brand an instance already names', () => {
    expect(instanceLabel('ONVIF', 'ONVIF')).toBe('ONVIF')
    expect(instanceLabel('Homematic', 'Homematic CCU')).toBe('Homematic CCU')
  })
  it('matches the brand case-insensitively', () => {
    expect(instanceLabel('Reolink', 'my REOLINK hub')).toBe('my REOLINK hub')
  })
  it('matches on a word boundary: Ring is not hidden inside Spring cameras', () => {
    expect(instanceLabel('Ring', 'Spring cameras')).toBe('Ring · Spring cameras')
    expect(instanceLabel('Ring', 'Ring doorbells')).toBe('Ring doorbells')
  })
  it('takes a brand with regex characters literally and shows the name alone for an empty brand', () => {
    expect(instanceLabel('C++', 'Cabin')).toBe('C++ · Cabin')
    expect(instanceLabel('', 'Garage Home Hub')).toBe('Garage Home Hub')
    expect(instanceLabel('  ', 'Garage Home Hub')).toBe('Garage Home Hub')
  })
})

describe('addDeviceModeLine', () => {
  it('says what Add device does, and nothing when the provider did not say', () => {
    expect(addDeviceModeLine('scan', 'Hub')?.fallback).toBe('Scans the network')
    expect(addDeviceModeLine('children', 'Hub')?.fallback).toBe('Adds devices behind {{name}}')
    expect(addDeviceModeLine(undefined, 'Hub')).toBeNull()
  })
})

describe('countDevicesByIntegration', () => {
  it('counts per resolved integration and ignores unresolved rows', () => {
    const counts = countDevicesByIntegration(['a', 'a', 'b', 'x'], (d) => (d === 'x' ? null : d))
    expect(counts.get('a')).toBe(2)
    expect(counts.get('b')).toBe(1)
    expect(counts.has('x')).toBe(false)
  })
})

describe('computeIntegrationGroups', () => {
  const types = [{ addonId: 'provider-reolink', name: 'Reolink' }]
  const inst = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    addonId: 'provider-reolink',
    name: id,
    enabled: true,
    ...extra,
  })
  const all = [
    inst('live'),
    inst('off', { enabled: false }),
    inst('sys', { info: { fixed: true } }),
    inst('empty-off', { enabled: false }),
  ]

  it('keeps a disabled or system-managed instance that owns devices, with its status', () => {
    const groups = computeIntegrationGroups(types, all, (id) => id === 'off' || id === 'sys')
    expect(groups.map((g) => [g.instance.id, g.status])).toEqual([
      ['live', 'active'],
      ['off', 'disabled'],
      ['sys', 'fixed'],
    ])
  })

  it('keeps the disabled instance of a provider that has no other enabled one, even with no devices', () => {
    const only = [inst('parked', { enabled: false })]
    expect(
      computeIntegrationGroups(types, only, () => false).map((g) => [g.instance.id, g.status]),
    ).toEqual([['parked', 'disabled']])
  })

  it('drops an inactive instance that owns nothing, and names an uninstalled provider by its addon id', () => {
    expect(computeIntegrationGroups(types, all, () => false).map((g) => g.instance.id)).toEqual([
      'live',
    ])
    const [orphan] = computeIntegrationGroups([], [inst('live')], () => false)
    expect(orphan?.brand).toBe('provider-reolink')
  })
})

describe('providersWithoutInstance', () => {
  it('offers Set up only for a provider with no instance in any state', () => {
    const types = [
      { addonId: 'a', name: 'A' },
      { addonId: 'b', name: 'B' },
    ]
    const instances = [{ id: 'i', addonId: 'a', name: 'i', enabled: false }]
    expect(providersWithoutInstance(types, instances).map((t) => t.addonId)).toEqual(['b'])
  })
})
