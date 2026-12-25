/**
 * The signal that tells an addon the hub may give a default integration to from one that needs a
 * connection (D1256). Each row is what one provider family of this repo ANSWERS on `describe()`
 * today, so the published addons are judged right without a new version.
 */
import type { IntegrationInstanceDescription, IntegrationInstanceKind } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  defaultKindOf,
  deviceKindsOf,
  type InstanceShape,
  shapeOfInstance,
} from '../integration-shape.js'

const kind = (
  id: string,
  more: Partial<IntegrationInstanceKind> = {},
): IntegrationInstanceKind => ({
  id,
  label: id,
  functionCap: 'device-provider',
  ...more,
})

const described = (
  more: Partial<IntegrationInstanceDescription>,
): IntegrationInstanceDescription => ({
  role: 'devices',
  instanceMode: 'multiple',
  kind: 'default',
  canTest: false,
  kinds: [kind('default')],
  ...more,
})

const LAN = { mode: 'lan', scopedToInstance: false } as const
const NVR_AND_CAMERAS = described({
  canTest: true,
  kind: 'hub',
  discovery: LAN,
  kinds: [kind('hub'), kind('default', { canTest: false, creatable: false })],
})

describe('the default kind the hub may create', () => {
  it.each<[string, IntegrationInstanceDescription, string | null]>([
    ['cast targets, boards, air conditioners', described({ discovery: LAN }), 'default'],
    [
      'cameras: one integration, found on the network',
      described({ instanceMode: 'single', discovery: LAN }),
      'default',
    ],
    ['streams typed by hand', described({ instanceMode: 'single' }), 'default'],
    [
      'an alarm panel: one, no discovery',
      described({ instanceMode: 'single', discovery: { mode: 'none', scopedToInstance: false } }),
      'default',
    ],
    [
      'a kind that says it scans, whatever the rest suggests',
      described({ canTest: true, kinds: [kind('default', { addDevice: 'scan' })] }),
      'default',
    ],
    [
      'a kind that says it brings its own children, whatever the rest suggests',
      described({ discovery: LAN, kinds: [kind('default', { addDevice: 'children' })] }),
      null,
    ],
    ['recorders and single cameras: the cameras', NVR_AND_CAMERAS, 'default'],
    [
      'an account',
      described({ canTest: true, discovery: { mode: 'account', scopedToInstance: true } }),
      null,
    ],
    ['a gateway found on the network', described({ canTest: true, discovery: LAN }), null],
    ['a broker topic: the broker tests it', described({}), null],
    ['phones: services only', described({ role: 'services' }), null],
  ])('%s', (_name, description, expected) => {
    expect(defaultKindOf(deviceKindsOf(description))?.id ?? null).toBe(expected)
  })

  it('services only means the devices have no integration, not that one is missing', () => {
    expect(deviceKindsOf(described({ role: 'services' }))).toEqual([])
    expect(deviceKindsOf(described({ canTest: true }))).toHaveLength(1)
  })
})

describe('which existing instance is a default one, in an addon with both shapes', () => {
  const kinds = deviceKindsOf(NVR_AND_CAMERAS)

  it.each<[string, Parameters<typeof shapeOfInstance>[1], InstanceShape]>([
    ['the cameras', { kind: 'default' }, 'direct'],
    [
      'a row the addon has not read: it may be a recorder',
      { kind: 'hub', addDevice: 'scan', kindUnread: true },
      'unknown',
    ],
    ['the same from an addon that cannot say so', { kind: 'hub', addDevice: 'scan' }, 'unknown'],
    ['a recorder', { kind: 'hub', addDevice: 'children' }, 'connection'],
    ['a row the addon does not list', undefined, 'connection'],
  ])('%s', (_name, instance, expected) => {
    expect(shapeOfInstance(kinds, instance)).toBe(expected)
  })
})
