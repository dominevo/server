/** The camera that leads, per device of a rule (planning#1249): which devices, and what is saved. */
import { type NcRule, NcRuleSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  heardCapQueries,
  type LinkedCamerasRead,
  type PrimaryCameraFleetDevice,
  primaryCameraRows,
  unreadPrimaryCameraRows,
  withPrimaryCameraOf,
} from '../primary-camera-model'
import { buildRuleInput, rulePreservedFields } from '../rule-form-save'
import { emptyRuleForm, type NcRuleFormState, ruleToForm } from '../rule-form-state'
import { type RuleScopeDraft, ruleScopeDraftOf } from '../rule-scope-model'

const [HALL, PORCH, YARD, LOCK, DOOR, BELL] = [1, 2, 3, 10, 11, 12]
const device = (id: number, name: string, isCamera = false): PrimaryCameraFleetDevice => ({
  id,
  name,
  type: isCamera ? 'camera' : 'lock',
  stableId: `demo:${String(id)}`,
  isCamera,
})
const FLEET = [
  device(PORCH, 'Porch', true),
  device(HALL, 'Hall', true),
  device(YARD, 'Yard', true),
  device(LOCK, 'Lock'),
  device(DOOR, 'Door'),
  device(BELL, 'Bell'),
]
const link = (deviceId: number, tracked = false) => ({ deviceId, producesTrackedEvents: tracked })
const READ: LinkedCamerasRead = {
  fleet: FLEET,
  links: [
    { deviceId: HALL, devices: [link(LOCK, true), link(DOOR)] },
    { deviceId: PORCH, devices: [link(LOCK), link(BELL)] },
    { deviceId: YARD, devices: [link(DOOR)] },
  ],
  heardIds: new Set([LOCK, DOOR, BELL]),
  selfShownIds: new Set(),
}
const ALL = ruleScopeDraftOf<number>([], [])
const rowsOf = (
  scope: RuleScopeDraft<number>,
  choices: NcRuleFormState['mediaPrimaryCameras'] = [],
  read = READ,
) =>
  primaryCameraRows(read, scope, choices).map((row) => ({
    device: row.device.name,
    cameras: row.cameras.map((camera) => camera.name),
    chosen: row.chosen?.name,
    isStale: row.isStale,
  }))

describe('the devices that get a row', () => {
  it('are those several cameras see, with the cameras in the order the hub links them', () => {
    expect(rowsOf(ALL)).toEqual([
      { device: 'Door', cameras: ['Hall', 'Yard'], chosen: undefined, isStale: false },
      { device: 'Lock', cameras: ['Porch', 'Hall'], chosen: undefined, isStale: false },
    ])
  })

  it('are none when every device has one camera', () => {
    expect(rowsOf(ruleScopeDraftOf<number>([BELL], []))).toEqual([])
  })

  it('are the named ones, those a named camera tracks, and not the excluded ones', () => {
    expect(rowsOf(ruleScopeDraftOf<number>([DOOR], [])).map((row) => row.device)).toEqual(['Door'])
    // Hall tracks the lock and only links the door: a rule on Hall hears the lock alone.
    expect(rowsOf(ruleScopeDraftOf<number>([HALL], [])).map((row) => row.device)).toEqual(['Lock'])
    expect(rowsOf(ruleScopeDraftOf<number>([], [DOOR])).map((row) => row.device)).toEqual(['Lock'])
    expect(rowsOf(ruleScopeDraftOf<number>([], [HALL])).map((row) => row.device)).toEqual(['Door'])
  })

  it('leave out a device whose events the rule does not hear', () => {
    expect(rowsOf(ALL, [], { ...READ, heardIds: new Set([DOOR]) }).map((r) => r.device)).toEqual([
      'Door',
    ])
  })

  it('count a camera that shows its own event first', () => {
    const read: LinkedCamerasRead = {
      ...READ,
      links: [{ deviceId: HALL, devices: [link(YARD)] }],
      heardIds: new Set([YARD]),
      selfShownIds: new Set([YARD]),
    }
    expect(rowsOf(ALL, [], read)[0]?.cameras).toEqual(['Yard', 'Hall'])
    expect(rowsOf(ALL, [], { ...read, selfShownIds: new Set() })).toEqual([])
  })
})

describe('a saved choice', () => {
  it('is the chosen camera while it is linked', () => {
    const [door] = rowsOf(ALL, [{ deviceId: DOOR, cameraId: YARD }])
    expect(door).toMatchObject({ chosen: 'Yard', isStale: false })
  })

  it('is stale when its camera is no longer linked, even with one camera left', () => {
    expect(rowsOf(ALL, [{ deviceId: DOOR, cameraId: PORCH }])[0]).toMatchObject({
      chosen: 'Porch',
      isStale: true,
    })
    expect(
      rowsOf(ruleScopeDraftOf<number>([BELL], []), [{ deviceId: BELL, cameraId: YARD }]),
    ).toEqual([{ device: 'Bell', cameras: ['Porch'], chosen: 'Yard', isStale: true }])
  })

  it('is listed by itself while the links are unread, by number when the fleet is too', () => {
    const choices = [{ deviceId: LOCK, cameraId: HALL }]
    expect(unreadPrimaryCameraRows(FLEET, choices)).toMatchObject([
      { device: { name: 'Lock' }, camera: { name: 'Hall' } },
    ])
    expect(unreadPrimaryCameraRows(undefined, choices)).toMatchObject([
      { device: { name: `#${String(LOCK)}` }, camera: { name: `#${String(HALL)}` } },
    ])
  })
})

describe('changing one device', () => {
  const both = [
    { deviceId: LOCK, cameraId: HALL },
    { deviceId: 99, cameraId: 98 },
  ]
  it('replaces its entry and keeps the others, also of a device the page does not know', () => {
    expect(withPrimaryCameraOf(both, LOCK, PORCH)).toEqual([
      { deviceId: LOCK, cameraId: PORCH },
      { deviceId: 99, cameraId: 98 },
    ])
    expect(withPrimaryCameraOf(undefined, LOCK, PORCH)).toEqual([
      { deviceId: LOCK, cameraId: PORCH },
    ])
  })
  it('Automatic removes its entry, and the last removal leaves an empty list', () => {
    expect(withPrimaryCameraOf(both, LOCK, undefined)).toEqual([{ deviceId: 99, cameraId: 98 }])
    expect(withPrimaryCameraOf([{ deviceId: LOCK, cameraId: HALL }], LOCK, undefined)).toEqual([])
  })
})

describe('the capabilities asked', () => {
  it('are those of the chosen kinds of event, else all of them, in lists the hub accepts', () => {
    expect(heardCapQueries(['lock'])).toEqual({ self: [['lock-control']], other: [] })
    expect(heardCapQueries(['motion-sensor'])).toEqual({ self: [], other: [['motion']] })
    const every = heardCapQueries(undefined)
    expect(every.other).toEqual([['motion']])
    expect(every.self.flat()).toContain('doorbell')
    expect(every.self.every((caps) => caps.length <= 16)).toBe(true)
  })
})

describe('what a save sends', () => {
  const stored = (
    media: Partial<NcRule['media']>,
    delivery: NcRule['delivery'] = 'device-event',
  ) => ({
    ...NcRuleSchema.parse({
      id: 'r1',
      name: 'r',
      delivery,
      targets: [{ targetId: 'a' }],
      createdBy: 'u',
      createdAt: 1,
      updatedAt: 1,
    }),
    media: { image: 'clean' as const, ...media },
  })
  const saved = (rule: NcRule, next: Partial<NcRuleFormState> = {}) =>
    buildRuleInput({ ...ruleToForm(rule), ...next }, rulePreservedFields(rule)).media
  const CHOICE = [{ deviceId: LOCK, cameraId: HALL }]

  it('leaves the key out when nobody chose', () => {
    expect(saved(stored({}))).not.toHaveProperty('primaryCameras')
    expect(buildRuleInput(emptyRuleForm('device-event')).media).not.toHaveProperty('primaryCameras')
  })
  it('keeps the stored list, also with no picture: live and controls open on that camera', () => {
    expect(saved(stored({ primaryCameras: CHOICE })).primaryCameras).toEqual(CHOICE)
    expect(
      saved(stored({ primaryCameras: CHOICE }), { mediaImage: 'none' }).primaryCameras,
    ).toEqual(CHOICE)
  })
  it('sends an empty list when the last choice was removed', () => {
    expect(
      saved(stored({ primaryCameras: CHOICE }), { mediaPrimaryCameras: [] }).primaryCameras,
    ).toEqual([])
  })
  it('is left out of a rule that is not about a sensor', () => {
    expect(saved(stored({ primaryCameras: CHOICE }, 'immediate'))).not.toHaveProperty(
      'primaryCameras',
    )
  })
})
