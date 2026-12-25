/**
 * The picture choice on the save path (D897, D1249): the hub refuses a mode a rule cannot honour,
 * and takes what an app older than D1249 sends without failing its save.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'
import { NcRuleInputSchema, NcRulePatchSchema } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import {
  makeLogRecorder,
  makeSilentLogger,
} from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import { guardPatchMedia, guardRuleMedia, NcMediaPolicyRefusal } from '../media-guard.js'
import { resolvePruneWindows } from '../prune-windows.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'

const SOUND = { audio: { labels: ['dog_bark'], hitPercent: 60, samplingSeconds: 10 } }

describe('guardRuleMedia / guardPatchMedia', () => {
  it('refuses a crop on a sound rule, and says so', () => {
    const rec = makeLogRecorder()
    expect(() =>
      guardRuleMedia(
        { delivery: 'immediate', conditions: SOUND, media: { image: 'crop' } },
        { logger: rec.logger, by: 'admin' },
      ),
    ).toThrow(NcMediaPolicyRefusal)
    expect(rec.entries.find((e) => e.level === 'warn')?.message).toBe(
      'nc rule refused: media policy the rule cannot honour',
    )
  })

  it('accepts it on a detection rule', () => {
    const rec = makeLogRecorder()
    guardRuleMedia(
      { delivery: 'immediate', conditions: { classes: ['person'] }, media: { image: 'crop' } },
      { logger: rec.logger, by: 'admin' },
    )
    expect(rec.entries).toHaveLength(0)
  })

  it('judges a patch on the MERGED rule, and only when it sends media', () => {
    const rec = makeLogRecorder()
    const existing = { delivery: 'immediate' as const, conditions: SOUND }
    const ctx = { logger: rec.logger, by: 'admin', ruleId: 'r1' }
    expect(() => guardPatchMedia(existing, { media: { image: 'crop' } }, ctx)).toThrow(
      NcMediaPolicyRefusal,
    )
    guardPatchMedia(
      existing,
      { conditions: { classes: ['person'] }, media: { image: 'crop' } },
      ctx,
    )
    guardPatchMedia(existing, { conditions: SOUND }, ctx)
    expect(rec.entries).toHaveLength(1)
  })
})

const centers: NotificationCenter[] = []
afterEach(async () => {
  for (const c of centers.splice(0)) await c.stop()
})

async function makeCenter(): Promise<{ center: NotificationCenter; world: InMemoryRecords }> {
  const world = makeNcRecords()
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: async () => resolvePruneWindows({}),
    dispatcher: {
      listTargets: async () => [
        { id: 'tgt-1', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
      ],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Cancello',
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: true })
  return { center, world }
}

const caller = { userId: 'admin', isAdmin: true }

const PERSON = {
  name: 'Person',
  delivery: 'immediate',
  conditions: { classes: ['person'], zones: { ids: ['zone-a'] } },
  targets: [{ targetId: 'tgt-1' }],
}

describe('the picture choice on the cap route', () => {
  it('createRule refuses a crop on a sound rule', async () => {
    const { center } = await makeCenter()
    await expect(
      center.buildProvider().createRule({
        caller,
        rule: NcRuleInputSchema.parse({ ...PERSON, conditions: SOUND, media: { image: 'crop' } }),
      }),
    ).rejects.toThrow(NcMediaPolicyRefusal)
  })

  it('an older app saves, and reads back the clean picture with every other field it sent', async () => {
    const { center, world } = await makeCenter()
    const older = {
      image: 'scene-boxes',
      showTriggerZone: true,
      showSubjectPath: true,
      gif: true,
      clipPreRollSec: 7,
    }
    const { rule } = await center.buildProvider().createRule({
      caller,
      rule: NcRuleInputSchema.parse({ ...PERSON, media: older }),
    })
    const clean = { image: 'clean', gif: true, clipPreRollSec: 7 }
    expect(rule.media).toEqual(clean)
    expect(ncTable(world, 'rules').get(rule.id)?.['media']).toEqual(clean)

    const { rule: updated } = await center.buildProvider().updateRule({
      caller,
      ruleId: rule.id,
      patch: NcRulePatchSchema.parse({ media: { image: 'scene-boxes', showTriggerZone: true } }),
    })
    expect(updated.media).toEqual({ image: 'clean' })
  })

  it('a choice nobody made stays absent on the stored rule', async () => {
    const { center, world } = await makeCenter()
    const { rule } = await center.buildProvider().createRule({
      caller,
      rule: NcRuleInputSchema.parse({ ...PERSON, media: { gif: true } }),
    })
    expect(rule.media).toEqual({ gif: true })
    expect(ncTable(world, 'rules').get(rule.id)?.['media']).toEqual({ gif: true })
  })
})
