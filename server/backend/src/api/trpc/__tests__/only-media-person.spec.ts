/**
 * A person who was given Media alone, against every method the hub has: the whole generated method
 * table through the ONE matcher (`checkScopeAccess`), over a real FeaturePolicy. Whatever belongs to
 * another app, to a device or to the administrators is refused; what is left is Media and the
 * baseline every signed-in person has. What such a person may see INSIDE Media is the library's half:
 * `packages/addon-media-library/src/__tests__/only-media-person.spec.ts`.
 */
import {
  FEATURE_CATALOG,
  METHOD_ACCESS_MAP,
  METHOD_DEVICE_SELECTORS,
  type GrantItem,
  type MethodRole,
  type UserScope,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkScopeAccess, type DeviceScopeLookup } from '@dominevo/server/system'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { isBroadEventViewer } from '../principal-visibility.js'

const CAMERA = 3628
const SIREN = 3630 // child of CAMERA

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === SIREN ? [CAMERA] : []),
  getType: (id) => (id === CAMERA ? 'camera' : id === SIREN ? 'siren' : null),
  getLocation: () => null,
}

const feat = (featureId: string): GrantItem => ({ kind: 'feature', featureId, effect: 'grant' })
const ONLY_MEDIA: readonly UserScope[] = [
  {
    type: 'grants',
    items: [{ kind: 'only-granted-features' }, feat('app:media'), feat('media.library')],
  },
]
/** The same person before the limit: Media granted, everything else by the viewer defaults. */
const WITH_DEFAULTS: readonly UserScope[] = [
  { type: 'grants', items: [feat('app:media'), feat('media.library')] },
]

/** The fields of a method's input that name devices, each filled with a device this person was not given. */
function namingDevices(path: string): Record<string, unknown> | null {
  const fields = METHOD_DEVICE_SELECTORS[path]
  if (fields === undefined || fields.length === 0) return null
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      field.form === 'single'
        ? CAMERA
        : field.form === 'object-array'
          ? [{ [field.itemField ?? 'deviceId']: CAMERA }]
          : [CAMERA, SIREN],
    ]),
  )
}

const MEDIA_FEATURES: ReadonlySet<string> = new Set(
  FEATURE_CATALOG.filter((feature) => feature.app === 'media').map((feature) => feature.id),
)

const paths = (role: MethodRole): readonly string[] =>
  Object.entries(METHOD_ACCESS_MAP)
    .filter(([, meta]) => meta.role === role)
    .map(([path]) => path)

const reaches = (scopes: readonly UserScope[], path: string, input: unknown): boolean =>
  checkScopeAccess(scopes, path, input, lookup).ok

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

describe('a person given Media alone', () => {
  it('reaches every Media method', () => {
    const media = paths('feature').filter((path) =>
      MEDIA_FEATURES.has(METHOD_ACCESS_MAP[path]?.featureId ?? ''),
    )
    expect(media.length).toBeGreaterThan(20)
    expect(media.filter((path) => !reaches(ONLY_MEDIA, path, {}))).toEqual([])
  })

  it('is refused every method of every other app and function', () => {
    const others = paths('feature').filter(
      (path) => !MEDIA_FEATURES.has(METHOD_ACCESS_MAP[path]?.featureId ?? ''),
    )
    expect(others.length).toBeGreaterThan(20)
    expect(others.filter((path) => reaches(ONLY_MEDIA, path, {}))).toEqual([])
    // The limit is what refuses them: the same person without it holds the viewer defaults.
    expect(others.filter((path) => reaches(WITH_DEFAULTS, path, {})).length).toBeGreaterThan(5)
  })

  it('is refused every administrator method', () => {
    const admin = paths('admin')
    expect(admin.length).toBeGreaterThan(100)
    expect(admin.filter((path) => reaches(ONLY_MEDIA, path, namingDevices(path) ?? {}))).toEqual([])
  })

  it('is refused every device and camera method that names a device', () => {
    const device = paths('device').filter((path) => namingDevices(path) !== null)
    expect(device.length).toBeGreaterThan(100)
    expect(device.filter((path) => reaches(ONLY_MEDIA, path, namingDevices(path)))).toEqual([])
    // The same calls pass for a person who was given every device: the refusal is about the devices.
    const everyDevice: readonly UserScope[] = [{ type: 'grants', items: [{ kind: 'all-devices' }] }]
    expect(device.filter((path) => !reaches(everyDevice, path, namingDevices(path)))).toEqual([])
    expect(reaches(ONLY_MEDIA, 'snapshot.getSnapshot', { deviceId: CAMERA })).toBe(false)
    expect(reaches(ONLY_MEDIA, 'switch.setState', { deviceId: SIREN, on: true })).toBe(false)
  })

  it('is not a viewer of the events of the home', () => {
    expect(isBroadEventViewer(ONLY_MEDIA)).toBe(false)
  })
})
