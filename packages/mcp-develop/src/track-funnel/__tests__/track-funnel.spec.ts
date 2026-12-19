/**
 * `track_funnel` (planning#1375): the funnel per class, the ranked why-not
 * reasons with their settings, event→track matching with the nearest decision,
 * the notification drill-down and the cluster hints. The fake hub answers only
 * the read paths the tool is allowed to use.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ReadHub } from '../../analysis/read-hub.js'
import { formatLocalTime, parseLocalTime } from '../../analysis/time.js'
import { type Decision, nearestDecision } from '../core.js'
import { trackFunnel } from '../track-funnel.js'

const NOW = 1_800_000_000_000
const MIN = 60_000
const CAM = 7
const TZ = 'Europe/Rome'

const ALLOWED = new Set([
  'deviceManager.search',
  'pipelineAnalytics.getEventDensity',
  'pipelineAnalytics.getMotionEvents',
  'pipelineAnalytics.getObjectEvents',
  'pipelineAnalytics.listBirthDecisions',
  'pipelineAnalytics.listRecentTracks',
  'pipelineAnalytics.listTrackMedia',
  'pipelineOrchestrator.getCameraStatus',
  'logs.sources',
  'logs.query',
  'pipelineAnalytics.getDeviceSettingsContribution',
  'pipelineOrchestrator.getDeviceSettingsContribution',
  'notificationRules.getHistory',
  'notificationRules.getRule',
])

const E1 = NOW - 100 * MIN
const E2 = NOW - 80 * MIN
const E3 = NOW - 60 * MIN
const E4 = NOW - 40 * MIN

type Row = {
  id: string
  at: number
  deviceId: number
  sourceTrackId: string
  className: string
  verdict: 'confirmed' | 'suppressed' | 'exhausted-fallback'
  reason: string | null
  bestScore: number | null
  appliedMinConfidence: number | null
}

function decision(
  n: number,
  deviceId: number,
  at: number,
  className: string,
  verdict: Row['verdict'],
  reason: string,
  trackId = `src-${n}`,
): Row {
  return {
    id: `d${n}`,
    at,
    deviceId,
    sourceTrackId: trackId,
    className,
    verdict,
    reason,
    bestScore: verdict === 'suppressed' ? 0.31 : 0.86,
    appliedMinConfidence: 0.4,
  }
}

const EXTRA_SUPPRESSED = 14
const EXTRA_CONFIRMED = 6

function cameraDecisions(): Row[] {
  const rows: Row[] = [
    decision(1, CAM, E1 + 3000, 'person', 'confirmed', 'confirmed', 'trk-person-1'),
    decision(2, CAM, E2 + 4000, 'person', 'suppressed', 'no-detection'),
    decision(3, CAM, E3 + 200_000, 'person', 'suppressed', 'scored-below-threshold'),
    decision(4, CAM, NOW - 30 * MIN, 'dog', 'exhausted-fallback', 'timeout', 'trk-dog-1'),
    decision(5, CAM, NOW - 20 * MIN, 'car', 'confirmed', 'confirmed', 'trk-car-parked'),
  ]
  for (let i = 0; i < EXTRA_SUPPRESSED; i += 1) {
    rows.push(decision(100 + i, CAM, NOW - (150 + i) * MIN, 'person', 'suppressed', 'no-detection'))
  }
  for (let i = 0; i < EXTRA_CONFIRMED; i += 1) {
    rows.push(decision(200 + i, CAM, NOW - (300 + i) * MIN, 'person', 'confirmed', 'confirmed'))
  }
  return rows.toSorted((a, b) => b.at - a.at)
}

/** Four other cameras, each with 30 person candidates of which 2 suppressed. */
function otherCameras(): Row[] {
  const rows: Row[] = []
  for (const cam of [10, 11, 12, 13]) {
    for (let i = 0; i < 30; i += 1) {
      rows.push(
        i < 2
          ? decision(
              cam * 1000 + i,
              cam,
              NOW - (10 + i) * MIN,
              'person',
              'suppressed',
              'no-detection',
            )
          : decision(cam * 1000 + i, cam, NOW - (10 + i) * MIN, 'person', 'confirmed', 'confirmed'),
      )
    }
  }
  return rows
}

function track(id: string, className: string, at: number, seconds: number, extra: object = {}) {
  return {
    trackId: id,
    deviceId: CAM,
    className,
    source: 'video',
    firstSeen: at,
    lastSeen: at + seconds * 1000,
    state: 'ended',
    active: false,
    positions: [],
    ...extra,
  }
}

const PASSAGES = [
  track('trk-person-1', 'person', E1 + 2000, 20),
  track('trk-dog-1', 'dog', NOW - 31 * MIN, 15),
  track('pa-synth-audio', 'audio', E2, 5, { source: 'audio' }),
]
const PARKED = track('trk-car-parked', 'car', NOW - 21 * MIN, 600)

const MEDIA: Record<string, string[]> = {
  'trk-person-1': ['thumbnail', 'keyFrame', 'firstFrame', 'lastFrame'],
  'trk-dog-1': ['thumbnail', 'firstFrame'],
}

interface FakeOptions {
  ledgerFails?: boolean
  noHistory?: boolean
  noLogs?: boolean
}

function fakeHub(opts: FakeOptions = {}): ReadHub & { calls: { path: string; input: unknown }[] } {
  const calls: { path: string; input: unknown }[] = []
  const mine = cameraDecisions()
  const fleet = [...mine, ...otherCameras()].toSorted((a, b) => b.at - a.at)
  const Input = z.looseObject({
    deviceId: z.number().optional(),
    includeStationary: z.boolean().optional(),
    trackId: z.string().optional(),
    ruleId: z.string().optional(),
    text: z.string().optional(),
  })
  return {
    calls,
    async query(path, input) {
      calls.push({ path, input })
      if (!ALLOWED.has(path)) throw new Error(`unexpected query ${path}`)
      const i = Input.parse(input ?? {})
      switch (path) {
        case 'deviceManager.search':
          return i.text === 'Cortile'
            ? { items: [{ id: CAM, name: 'Cortile', type: 'camera' }] }
            : {
                items: [
                  { id: 21, name: 'Utenze', type: 'camera' },
                  { id: 22, name: 'Utenze', type: 'camera' },
                ],
              }
        case 'pipelineAnalytics.getEventDensity':
          return [{ bucketStart: NOW, motion: 4, object: 9, audio: 1 }]
        case 'pipelineAnalytics.getMotionEvents':
          return [E4, E3, E2, E1].map((timestamp, k) => ({
            id: 900 + k,
            kind: 'motion',
            deviceId: CAM,
            timestamp,
            regionCount: 1,
            triggeredBy: { kind: 'camera' },
          }))
        case 'pipelineAnalytics.getObjectEvents':
          return [
            {
              id: 501,
              kind: 'object',
              deviceId: CAM,
              timestamp: E1 + 5000,
              className: 'person',
              trackId: 'trk-person-1',
            },
            {
              id: 502,
              kind: 'object',
              deviceId: CAM,
              timestamp: E1 + 6000,
              className: 'person',
              trackId: 'trk-person-1',
            },
            {
              id: 503,
              kind: 'object',
              deviceId: CAM,
              timestamp: NOW - 30 * MIN,
              className: 'dog',
              trackId: 'trk-dog-1',
            },
          ]
        case 'pipelineAnalytics.listBirthDecisions':
          if (opts.ledgerFails) throw new Error('ledger unavailable')
          return i.deviceId === undefined ? fleet : mine
        case 'pipelineAnalytics.listRecentTracks':
          return {
            tracks: i.includeStationary ? [...PASSAGES, PARKED] : PASSAGES,
            nextCursor: null,
          }
        case 'pipelineAnalytics.listTrackMedia':
          return (MEDIA[i.trackId ?? ''] ?? []).map((kind, k) => ({
            mediaId: k,
            kind,
            sizeBytes: 100,
            timestamp: NOW,
          }))
        case 'pipelineOrchestrator.getCameraStatus':
          return {
            switchedOff: [],
            assignment: { reasons: { detection: 'armed:on-motion' } },
            detection: null,
            recording: { mode: 'events' },
          }
        case 'logs.sources':
          return opts.noLogs
            ? [{ addonId: 'file-logs', readable: false, reason: 'not readable' }]
            : [{ addonId: 'file-logs', readable: true, isDefault: true }]
        case 'logs.query':
          return {
            entries: [
              {
                timestamp: new Date(E2 + 1000).toISOString(),
                level: 'info',
                message: 'motion episode started, no candidate',
                tags: { deviceId: String(CAM), addonId: 'pipeline-orchestrator', nodeId: 'hub' },
                meta: {},
              },
            ],
            nextBefore: null,
            done: true,
          }
        case 'pipelineAnalytics.getDeviceSettingsContribution':
          return {
            sections: [
              {
                fields: [
                  { key: 'confirmationGateMinConfidence', value: 0.4, default: 0.4 },
                  { key: 'minScorePerson', value: 0.25, default: 0 },
                  { key: 'detectionMode', default: 'on-motion' },
                ],
              },
            ],
          }
        case 'pipelineOrchestrator.getDeviceSettingsContribution':
          return { sections: [{ fields: [{ key: 'motionCooldownMs', value: 30_000 }] }] }
        case 'notificationRules.getHistory':
          if (opts.noHistory) return { entries: [] }
          return {
            entries: [
              {
                id: 'rule-a:trk-person-1:target',
                ruleId: 'rule-a',
                ruleName: 'Persona su Uscio',
                delivery: 'immediate',
                deviceId: CAM,
                recordKind: 'object-event',
                recordId: '501',
                trackId: 'trk-person-1',
                status: 'sent',
                createdAt: E1 + 5000,
                subject: { className: 'person', confidence: 0.8, timestamp: E1 + 5000, zones: [] },
              },
              {
                id: 'rule-b:pa-sensor-1:target',
                ruleId: 'rule-b',
                ruleName: 'Campanello',
                delivery: 'device-event',
                deviceId: CAM,
                recordKind: 'device-event',
                recordId: 'pa-sensor-1',
                status: 'sent',
                createdAt: E4 + 2000,
                subject: { className: 'doorbell', zones: [], timestamp: E4 + 2000 },
              },
            ],
          }
        case 'notificationRules.getRule':
          return {
            rule: {
              name: i.ruleId === 'rule-a' ? 'Persona su Uscio' : 'Campanello',
              enabled: true,
              conditions: { classes: ['person'], minConfidence: 0.7 },
            },
          }
        default:
          throw new Error(`unhandled ${path}`)
      }
    },
  }
}

const Out = z.looseObject({
  camera: z.looseObject({ deviceId: z.number(), name: z.string().nullable() }),
  unreadable: z.array(z.string()).optional(),
  funnel: z.looseObject({
    motion: z.looseObject({
      episodesTotal: z.number().nullable(),
      episodesWithTrack: z.number().nullable(),
      episodesWithDecisionNoTrack: z.number().nullable(),
      episodesNoDecision: z.number().nullable(),
      trackedPct: z.number().nullable(),
    }),
    classes: z.array(
      z.looseObject({
        className: z.string(),
        objectEvents: z.number(),
        objectEventSubjects: z.number(),
        candidates: z.number().nullable(),
        confirmed: z.number().nullable(),
        suppressed: z.number().nullable(),
        exhaustedFallback: z.number().nullable(),
        tracksBorn: z.number().nullable(),
        tracksParked: z.number().nullable(),
        mediaChecked: z.number(),
        mediaComplete: z.number(),
        conversionPct: z.looseObject({
          candidateToPassedGate: z.number().nullable(),
          passedGateToTrack: z.number().nullable(),
          trackToCompleteMedia: z.number().nullable(),
        }),
      }),
    ),
    tracks: z.looseObject({ parkedPromoted: z.number().nullable() }),
  }),
  whyNot: z.looseObject({
    birthCandidatesSuppressed: z
      .array(
        z.looseObject({
          reason: z.string(),
          count: z.number().nullable(),
          recorded: z.boolean(),
          settings: z.array(
            z.looseObject({ key: z.string(), value: z.unknown(), read: z.boolean() }),
          ),
        }),
      )
      .nullable(),
    beforeAnyCandidate: z.looseObject({
      count: z.number().nullable(),
      recorded: z.boolean(),
      possibleCauses: z.array(
        z.looseObject({
          reason: z.string(),
          recorded: z.boolean(),
          settings: z.array(
            z.looseObject({ key: z.string(), value: z.unknown(), read: z.boolean() }),
          ),
        }),
      ),
    }),
  }),
  matching: z.looseObject({
    unmatchedEpisodes: z.looseObject({
      total: z.number(),
      events: z.array(
        z.looseObject({
          atMs: z.number(),
          decisionsInWindow: z.number(),
          nearestDecision: z.union([
            z.string(),
            z.looseObject({ reason: z.string().nullable(), deltaSec: z.number() }),
          ]),
        }),
      ),
    }),
  }),
  logs: z
    .array(
      z.looseObject({
        atMs: z.number(),
        logs: z.looseObject({
          read: z.boolean(),
          reason: z.string().optional(),
          lines: z
            .array(
              z.looseObject({
                message: z.string(),
                deviceId: z.string().nullable(),
                addon: z.string().nullable(),
                node: z.string().nullable(),
              }),
            )
            .optional(),
        }),
      }),
    )
    .optional(),
  ledger: z.looseObject({ coversWindow: z.boolean().nullable().optional() }),
  comparison: z.looseObject({
    items: z.array(z.looseObject({ text: z.string() })).optional(),
    skipped: z.string().optional(),
  }),
  drillDown: z
    .looseObject({
      notifications: z.looseObject({
        found: z.number(),
        matchedBy: z.string().optional(),
        entries: z
          .array(
            z.looseObject({
              recordKind: z.string(),
              trackId: z.string().nullable(),
              path: z.array(z.string()),
              ruleConditions: z.unknown(),
              around: z.looseObject({ nearestDecision: z.unknown() }),
            }),
          )
          .optional(),
      }),
    })
    .optional(),
})

async function run(
  hub: ReadHub,
  args: Partial<Parameters<typeof trackFunnel>[1]> = {},
): Promise<z.infer<typeof Out>> {
  const { structured } = await trackFunnel(hub, { camera: CAM, timeZone: TZ, ...args }, NOW)
  return Out.parse(structured)
}

describe('local time', () => {
  it('reads a wall-clock string in the hub zone, winter and summer', () => {
    expect(parseLocalTime('2026-12-19 14:32', 'Europe/Rome')).toBe(Date.UTC(2026, 11, 19, 13, 32))
    expect(parseLocalTime('2026-07-01 14:32:10', 'Europe/Rome')).toBe(
      Date.UTC(2026, 6, 1, 12, 32, 10),
    )
    expect(parseLocalTime('2026-12-19T13:32:00Z', 'Europe/Rome')).toBe(
      Date.UTC(2026, 11, 19, 13, 32),
    )
    expect(parseLocalTime('yesterday at noon', 'Europe/Rome')).toBeNull()
  })

  it('formats back to the same wall clock', () => {
    const ms = Date.UTC(2026, 11, 19, 13, 32, 5)
    expect(formatLocalTime(ms, 'Europe/Rome')).toBe('2026-12-19 14:32:05')
    expect(parseLocalTime(formatLocalTime(ms, 'Europe/Rome'), 'Europe/Rome')).toBe(ms)
  })
})

describe('server logs', () => {
  it('attaches the flow lines around an unmatched episode, with node, addon and device tag', async () => {
    const out = await run(fakeHub())
    const at = out.logs?.find((l) => l.atMs === E2)
    expect(at?.logs.read).toBe(true)
    expect(at?.logs.lines?.[0]).toMatchObject({
      addon: 'pipeline-orchestrator',
      node: 'hub',
      deviceId: String(CAM),
    })
  })

  it('says the logs are not available instead of showing an empty excerpt', async () => {
    const hub = fakeHub({ noLogs: true })
    const out = await run(hub)
    const first = out.logs?.[0]
    expect(first?.logs.read).toBe(false)
    expect(first?.logs.reason).toContain('no log destination can be read')
    const { report } = await trackFunnel(hub, { camera: CAM, timeZone: TZ }, NOW)
    expect(report).toContain('not available from the hub API')
  })
})

describe('nearestDecision', () => {
  const rows: Decision[] = cameraDecisions()
  it('finds the closest verdict and says none was recorded beyond the bound', () => {
    expect(nearestDecision(E3, rows, 5 * MIN)).toMatchObject({
      reason: 'scored-below-threshold',
      deltaSec: 200,
    })
    expect(nearestDecision(E4, rows, 5 * MIN)).toBeNull()
  })
})

describe('track_funnel', () => {
  it('builds the funnel per class with the conversion at each step', async () => {
    const out = await run(fakeHub())
    const person = out.funnel.classes.find((c) => c.className === 'person')
    const total = 3 + EXTRA_SUPPRESSED + EXTRA_CONFIRMED
    const suppressed = 2 + EXTRA_SUPPRESSED
    expect(person).toMatchObject({
      objectEvents: 2,
      objectEventSubjects: 1,
      candidates: total,
      confirmed: 1 + EXTRA_CONFIRMED,
      suppressed,
      tracksBorn: 1,
      mediaChecked: 1,
      mediaComplete: 1,
    })
    expect(person?.conversionPct.candidateToPassedGate).toBe(
      Math.round((1000 * (1 + EXTRA_CONFIRMED)) / total) / 10,
    )
    expect(person?.conversionPct.passedGateToTrack).toBe(
      Math.round(1000 / (1 + EXTRA_CONFIRMED)) / 10,
    )
    expect(person?.conversionPct.trackToCompleteMedia).toBe(100)
    const dog = out.funnel.classes.find((c) => c.className === 'dog')
    expect(dog).toMatchObject({
      exhaustedFallback: 1,
      tracksBorn: 1,
      mediaChecked: 1,
      mediaComplete: 0,
    })
    expect(dog?.conversionPct.trackToCompleteMedia).toBe(0)
  })

  it('counts a parked-object promotion apart from tracks born', async () => {
    const out = await run(fakeHub())
    expect(out.funnel.tracks.parkedPromoted).toBe(1)
    const car = out.funnel.classes.find((c) => c.className === 'car')
    expect(car).toMatchObject({ tracksBorn: 0, tracksParked: 1, confirmed: 1 })
  })

  it('ranks the recorded gate reasons and names each governing setting with its value', async () => {
    const out = await run(fakeHub())
    const ranked = out.whyNot.birthCandidatesSuppressed ?? []
    expect(ranked.map((r) => [r.reason, r.count])).toEqual([
      ['no-detection', 1 + EXTRA_SUPPRESSED],
      ['scored-below-threshold', 1],
    ])
    expect(ranked.every((r) => r.recorded)).toBe(true)
    const below = ranked.find((r) => r.reason === 'scored-below-threshold')
    expect(below?.settings).toEqual([
      { key: 'confirmationGateMinConfidence', value: 0.4, read: true },
    ])
  })

  it("marks the pre-gate refusals as not recorded, with the camera's current settings", async () => {
    const out = await run(fakeHub(), { className: 'person' })
    const before = out.whyNot.beforeAnyCandidate
    expect(before.recorded).toBe(false)
    expect(before.count).toBe(2)
    const floor = before.possibleCauses.find((c) => c.reason === 'score-floor')
    expect(floor?.recorded).toBe(false)
    expect(floor?.settings).toContainEqual({ key: 'minScorePerson', value: 0.25, read: true })
    // a key the camera did not report is `read: false`, never a guessed default
    const stationary = before.possibleCauses.find((c) => c.reason.startsWith('stationary'))
    expect(stationary?.settings.every((s) => !s.read && s.value === null)).toBe(true)
    const session = before.possibleCauses.find((c) => c.reason.startsWith('session not running'))
    expect(session?.settings).toContainEqual({ key: 'motionCooldownMs', value: 30_000, read: true })
    expect(session?.settings).toContainEqual({
      key: 'detectionMode',
      value: 'on-motion',
      read: true,
    })
  })

  it('matches events to tracks and lists the unmatched ones with the nearest decision', async () => {
    const out = await run(fakeHub())
    expect(out.funnel.motion).toMatchObject({
      episodesTotal: 4,
      episodesWithTrack: 1,
      episodesWithDecisionNoTrack: 1,
      episodesNoDecision: 2,
      trackedPct: 25,
    })
    const events = out.matching.unmatchedEpisodes.events
    expect(out.matching.unmatchedEpisodes.total).toBe(3)
    const byAt = (at: number) => events.find((e) => e.atMs === at)
    expect(byAt(E2)).toMatchObject({ decisionsInWindow: 1 })
    expect(byAt(E3)?.nearestDecision).toMatchObject({
      reason: 'scored-below-threshold',
      deltaSec: 200,
    })
    expect(byAt(E4)?.nearestDecision).toBe('no decision recorded')
  })

  it('says a read that failed is unreadable, never a zero', async () => {
    const out = await run(fakeHub({ ledgerFails: true }))
    expect(out.unreadable?.join(' ')).toContain('birth decisions: ledger unavailable')
    expect(out.whyNot.birthCandidatesSuppressed).toBeNull()
    const person = out.funnel.classes.find((c) => c.className === 'person')
    expect(person?.candidates).toBeNull()
    expect(person?.conversionPct.candidateToPassedGate).toBeNull()
    expect(out.comparison.skipped).toContain('fleet')
  })

  it('compares the camera with the cluster median', async () => {
    const out = await run(fakeHub())
    expect(out.ledger.coversWindow).toBe(true)
    const items = out.comparison.items ?? []
    expect(items).toHaveLength(1)
    expect(items[0]?.text).toContain('"no-detection"')
    expect(items[0]?.text).toContain('4 other cameras')
  })

  it('drills into a notification by local time: event, track, decision', async () => {
    const at = formatLocalTime(E1 + 5000, TZ)
    const out = await run(fakeHub(), { at })
    const note = out.drillDown?.notifications
    expect(note?.found).toBe(1)
    const entry = note?.entries?.[0]
    expect(entry).toMatchObject({ recordKind: 'object-event', trackId: 'trk-person-1' })
    expect(entry?.path.join(' | ')).toContain('track trk-person-1 (person, 20s)')
    expect(entry?.path.join(' | ')).toContain('birth decision: confirmed')
    expect(entry?.ruleConditions).toMatchObject({ minConfidence: 0.7 })
  })

  it('says a device-event notification never descended from a track', async () => {
    const at = formatLocalTime(E4 + 2000, TZ)
    const out = await run(fakeHub(), { at })
    const entry = out.drillDown?.notifications.entries?.[0]
    expect(entry?.recordKind).toBe('device-event')
    expect(entry?.trackId).toBeNull()
    expect(entry?.path.join(' ')).toContain('does not descend from a track')
    expect(entry?.around.nearestDecision).toBe('no decision recorded within 5 min')
  })

  it('finds a notification by id prefix, and still reports the instant when none fired', async () => {
    const byId = await run(fakeHub(), { notificationId: 'rule-b:pa-sensor' })
    expect(byId.drillDown?.notifications.matchedBy).toBe('notificationId')
    expect(byId.drillDown?.notifications.found).toBe(1)
    const none = await run(fakeHub({ noHistory: true }), { at: formatLocalTime(E3, TZ) })
    expect(none.drillDown?.notifications.found).toBe(0)
    expect(none.drillDown).toHaveProperty('aroundRequested')
  })

  it('resolves a camera name and refuses an ambiguous one with the candidates', async () => {
    const out = await run(fakeHub(), { camera: 'Cortile' })
    expect(out.camera).toEqual({ deviceId: CAM, name: 'Cortile' })
    await expect(run(fakeHub(), { camera: 'Utenze' })).rejects.toThrow(/21 "Utenze", 22 "Utenze"/)
  })

  it('refuses an instant outside the window or not a time', async () => {
    await expect(run(fakeHub(), { at: '2020-01-01 10:00' })).rejects.toThrow(
      /outside the last 3 day/,
    )
    await expect(run(fakeHub(), { at: 'noon' })).rejects.toThrow(/not a time/)
  })

  it('is bounded: caps travel to the hub, only read paths are used, no bytes', async () => {
    const hub = fakeHub()
    await run(hub, { maxMotionEvents: 50, maxObjectEvents: 60, maxTracks: 70, days: 2 })
    const sent = (path: string) => hub.calls.find((c) => c.path === path)?.input
    expect(sent('pipelineAnalytics.getMotionEvents')).toMatchObject({
      limit: 50,
      projection: 'slim',
    })
    expect(sent('pipelineAnalytics.getObjectEvents')).toMatchObject({
      limit: 60,
      projection: 'slim',
    })
    expect(sent('pipelineAnalytics.listRecentTracks')).toMatchObject({
      limit: 70,
      projection: 'slim',
    })
    expect(sent('pipelineAnalytics.getEventDensity')).toMatchObject({ bucketMs: 2 * 86_400_000 })
    expect(hub.calls.every((c) => ALLOWED.has(c.path))).toBe(true)
    expect(hub.calls.some((c) => c.path === 'pipelineAnalytics.getTrackMedia')).toBe(false)
  })
})
