/**
 * The signal that tells an addon the hub may give a default integration to from one that needs a
 * connection (D1256). Each row is what one provider family of this repo ANSWERS on `describe()`
 * today, so the published addons are judged right without a new version.
 */
import type { IntegrationInstanceDescription, IntegrationInstanceKind } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { defaultKindOf, deviceKindsOf, isDirectInstance } from '../integration-shape.js'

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

  it.each<[string, Parameters<typeof isDirectInstance>[1], boolean]>([
    ['the cameras', { kind: 'default' }, true],
    [
      'the cameras listed under the recorder kind before their row was read',
      { kind: 'hub', addDevice: 'scan' },
      true,
    ],
    ['a recorder', { kind: 'hub', addDevice: 'children' }, false],
    ['a row the addon does not list', undefined, false],
  ])('%s', (_name, instance, expected) => {
    expect(isDirectInstance(kinds, instance)).toBe(expected)
  })
})
