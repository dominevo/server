/**
 * The primary camera a rule chose (D1321): what it does to the subject, when it is said to be
 * ignored, and that nothing that writes a rule loses it, invents it or leaves it on a dead device.
 *
 * Disarm: spread the patch's media in `NcRuleStore.update` -> the partial-patch case fails; drop the
 * field from the prune or repoint plan -> those cases fail; drop the `reported` set -> the once case.
 */
import { NcRuleInputSchema, NcRulePatchSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { planDevicePrune, referencedDeviceIds } from '../device-prune.js'
import { planDeviceRepoint } from '../device-repoint.js'
import { NcPrimaryCameras } from '../primary-camera.js'
import { ncRecordKinds } from '../record-kinds.js'
import type { NcRuleFireRef, NcRuleSubject } from '../rule-engine.js'
import { fireRefOf, ruleFireOriginOf } from '../rule-fire-origin.js'
import { NcRuleStore } from '../rule-store.js'
import { doesTheSame } from '../service-value-meaning.js'
import { NOTHING_RECORDED, rule, snapshot } from './device-prune-fixtures.js'
import { recordingLogger } from './support/camera-pictures-fixtures.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const SENSOR = 900
const CHOICE = { deviceId: SENSOR, cameraId: 102 }

function chosen(...primaryCameras: readonly { deviceId: number; cameraId: number }[]) {
  return rule('r1', { media: { image: 'clean', primaryCameras: [...primaryCameras] } })
}

function subject(linkedCameraIds: readonly number[]): NcRuleSubject {
  return {
    kind: 'device-event',
    classNames: [],
    deviceId: linkedCameraIds[0] ?? SENSOR,
    linkedSensorId: SENSOR,
    linkedCameraIds,
    recordId: 'sev-1',
    zones: [],
    timestamp: 1,
  }
}

describe('the camera a rule chose', () => {
  const muted = new Set<number>()
  const world = () => {
    const { logger, lines } = recordingLogger()
    const cameras = new NcPrimaryCameras({
      logger,
      reorder: () => undefined,
      isMuted: (id) => muted.has(id),
    })
    return { cameras, lines }
  }

  it('leads the linked ones, and the notification is about it', () => {
    const { cameras, lines } = world()
    const judged = cameras.subjectFor(chosen(CHOICE), subject([101, 102, 103]))
    expect(judged.linkedCameraIds).toEqual([102, 101, 103])
    expect(judged.deviceId).toBe(102)
    expect(lines).toEqual([])
  })

  it('for another device changes nothing', () => {
    const { cameras } = world()
    const before = subject([101, 102])
    expect(cameras.subjectFor(chosen({ deviceId: 901, cameraId: 102 }), before)).toBe(before)
  })

  it('that is no longer linked is ignored, and said once on the device', () => {
    const { cameras, lines } = world()
    const before = subject([101, 103])
    expect(cameras.subjectFor(chosen(CHOICE), before)).toBe(before)
    cameras.subjectFor(chosen(CHOICE), before)
    expect(lines).toEqual([
      expect.objectContaining({
        deviceId: SENSOR,
        meta: expect.objectContaining({ cameraId: 102, reason: 'not-linked' }),
      }),
    ])
    cameras.subjectFor(chosen(CHOICE), subject([101, 102]))
    cameras.subjectFor(chosen(CHOICE), before)
    expect(lines).toHaveLength(2)
  })

  it('that is muted is ignored for that reason', () => {
    const { cameras, lines } = world()
    muted.add(102)
    cameras.subjectFor(chosen(CHOICE), subject([101, 103]))
    muted.clear()
    expect(lines[0]?.meta['reason']).toBe('muted')
  })
})

describe('the stored choice', () => {
  const store = () =>
    new NcRuleStore({
      kind: makeNcRecords().records.kind(ncRecordKinds.rules),
      logger: makeSilentLogger(),
      now: () => 1_000,
      newId: () => 'rule-1',
    })
  const input = (media: Record<string, unknown>) =>
    NcRuleInputSchema.parse({
      name: 'A door opened',
      delivery: 'device-event',
      targets: [{ targetId: 'tgt-1' }],
      conditions: { sensorKinds: ['contact'] },
      media: { image: 'clean', ...media },
    })

  it('and the absent mode are never materialised by a schema', () => {
    const media = NcRulePatchSchema.parse({ media: { image: 'clean' } }).media
    expect(media).not.toHaveProperty('primaryCameras')
    expect(media).not.toHaveProperty('linkedCameras')
    expect(NcRulePatchSchema.parse({ enabled: false })).not.toHaveProperty('media')
  })

  it('survives a client that does not send it, and an empty list clears it', async () => {
    const rules = store()
    const made = await rules.create(input({ primaryCameras: [CHOICE] }), 'u')
    expect(made.media.primaryCameras).toEqual([CHOICE])
    const edited = await rules.update(
      made.id,
      NcRulePatchSchema.parse({ media: { image: 'clean', linkedCameras: 'each' } }),
    )
    expect(edited.media).toMatchObject({ linkedCameras: 'each', primaryCameras: [CHOICE] })
    const renamed = await rules.update(made.id, { name: 'Renamed' })
    expect(renamed.media.primaryCameras).toEqual([CHOICE])
    const cleared = await rules.update(
      made.id,
      NcRulePatchSchema.parse({ media: { image: 'clean', primaryCameras: [] } }),
    )
    expect(cleared.media).not.toHaveProperty('primaryCameras')
  })

  it('makes a rule another rule: a different camera leads', () => {
    const base = { delivery: 'device-event' as const, conditions: { sensorKinds: ['contact'] } }
    const withMedia = (media: Record<string, unknown>) =>
      rule('r1', { ...base, media: { image: 'clean', ...media } })
    const none = withMedia({})
    expect(doesTheSame(none, withMedia({}), [])).toBe(true)
    expect(doesTheSame(none, withMedia({ primaryCameras: [CHOICE] }), [])).toBe(false)
    expect(doesTheSame(none, withMedia({ linkedCameras: 'mosaic' }), [])).toBe(false)
    expect(doesTheSame(none, withMedia({ linkedCameras: 'each' }), [])).toBe(false)
    // The store keeps the choice a patch leaves out, so leaving it out changes nothing.
    expect(doesTheSame(withMedia({ primaryCameras: [CHOICE] }), { media: none.media }, [])).toBe(
      true,
    )
  })

  it('goes with the device or the camera it names, and never disables the rule', () => {
    const other = { deviceId: 901, cameraId: 103 }
    const rules = [chosen(CHOICE, other)]
    expect([...referencedDeviceIds(snapshot({ rules }))].toSorted()).toEqual([102, 103, 900, 901])
    for (const dead of [102, SENSOR]) {
      const [edit] = planDevicePrune(snapshot({ rules }), new Set([dead]), NOTHING_RECORDED).rules
      expect(edit?.patch.media).toEqual({ image: 'clean', primaryCameras: [other] })
      expect(edit?.patch.enabled).toBeUndefined()
    }
    const [last] = planDevicePrune(
      snapshot({ rules: [chosen(CHOICE)] }),
      new Set([102]),
      NOTHING_RECORDED,
    ).rules
    expect(last?.patch).toEqual({ media: { image: 'clean', primaryCameras: [] } })
  })

  it('follows a device that was replaced', () => {
    const plan = planDeviceRepoint(snapshot({ rules: [chosen(CHOICE)] }), 102, 105)
    expect(plan.rules[0]?.patch.media?.primaryCameras).toEqual([
      { deviceId: SENSOR, cameraId: 105 },
    ])
    const merged = planDeviceRepoint(
      snapshot({ rules: [chosen(CHOICE, { deviceId: 901, cameraId: 103 })] }),
      SENSOR,
      901,
    )
    expect(merged.rules[0]?.patch.media?.primaryCameras).toEqual([{ deviceId: 901, cameraId: 103 }])
  })
})

it('a rule that raises the alarm hands over both ways of showing its cameras', () => {
  const fire: NcRuleFireRef = {
    ruleId: 'r1',
    ruleName: 'A door opened',
    deviceId: 101,
    recordId: 'sev-1',
    timestamp: 1,
    linkedMedia: {
      mosaicOwnerId: 'nc-mosaic:m',
      cameras: [
        { ownerId: 'nc-linked:a', cameraId: 101 },
        { ownerId: 'nc-linked:b', cameraId: 102 },
      ],
    },
  }
  expect(fireRefOf(ruleFireOriginOf(fire)).linkedMedia).toEqual(fire.linkedMedia)
})
