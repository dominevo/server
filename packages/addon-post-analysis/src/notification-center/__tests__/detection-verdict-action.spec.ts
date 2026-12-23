/**
 * "Was this detection right?" — a notification button that marks the track for
 * retraining (#243), through the token-only action plane (D47).
 *
 * Same chain as server-update-action.spec.ts, asserted on what LEAVES the
 * process: a detection event -> the rule (`askVerdict`) -> the outbox -> the
 * minted buttons -> the real `NcActionPlane` handler -> the mark port and the
 * who/when ledger.
 */

import type { ServerResponse } from 'node:http'
import {
  type IScopedLogger,
  type LogExtras,
  NcRuleInputSchema,
  type ObjectEvent,
  type RetrainVerdictSubject,
  type Track,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestObjectEvent } from '../../__tests__/support/events.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcVerdictCopyOutcome, NcVerdictFrameOutcome } from '../center-deps.js'
import { NcActionPlane } from '../action-plane.js'
import {
  NcActionTokenRegistry,
  buildActionUrl,
  type NcActionGrant,
  type NcVerdictSourceMedia,
} from '../action-token.js'
import type { NcSendInput, NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { buildReviewSet } from '../review-set.js'
import { NcReviewSetStore } from '../review-set-store.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const BASE = 'https://dominevo.example.top'
const ROUTE_PREFIX = '/addon/pipeline-analytics/nc-action'
const SECRET = 'per-install-secret'
const T0 = 1_800_000_000_000
const ADMIN = { userId: 'admin-1', isAdmin: true }

type MarkOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'trained' | 'budget' | 'unknown-track' }

interface HarnessOptions {
  readonly askVerdict?: boolean
  readonly unowned?: boolean
  /** The target kind's declared action budget (`TargetKindCaps.actions`). */
  readonly maxActions?: number
  readonly mark?: MarkOutcome
  /** The recording fallback's answer; absent = no fallback wired. */
  readonly frame?: NcVerdictFrameOutcome
  /** The frame the notification's picture was built from, as the dispatcher freezes it. */
  readonly sourceMedia?: NcVerdictSourceMedia
  /** What the training-frame copy answers (default: it lands); `'throw'` makes the port throw. */
  readonly copy?: NcVerdictCopyOutcome | 'throw' | 'hang'
  /** Fused-away ids and the survivor each lives on (L2, D683). */
  readonly aliases?: Readonly<Record<string, string>>
  /** Leave the copy port unwired (a node without the corpus). */
  readonly noCopyPort?: boolean
  /** Author the rule as a package-event rule (both phases) instead of a detection rule. */
  readonly packageRule?: boolean
  /** Author a track-end rule: its subject box is the track's ENVELOPE. */
  readonly trackEndRule?: boolean
  /** Hold review sets (planning#1499): the frozen frame lands from bytes, never from the recording. */
  readonly reviewSets?: boolean
}

const centers: NotificationCenter[] = []

/** A 640x360 frame: the parcel is 100x60 px at (200, 250). */
interface WarnLine {
  readonly message: string
  readonly extras?: LogExtras
}

const PARCEL_BOX = { x: 200, y: 250, w: 100, h: 60 }

function fakeRes(): { res: ServerResponse; body: () => string } {
  let body = ''
  const res = {
    writeHead: () => undefined,
    end: (chunk: string) => {
      body = chunk
    },
  }
  return { res: res as unknown as ServerResponse, body: () => body }
}

/** A silent logger that keeps what `warn` was given. */
function warnLogger(into: WarnLine[]): IScopedLogger {
  const logger: IScopedLogger = {
    ...makeSilentLogger(),
    warn: (message, extras) => {
      into.push({ message, extras })
    },
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

async function makeHarness(options: HarnessOptions = {}) {
  const warnings: WarnLine[] = []
  const world = makeNcRecords()
  const maxActions = options.maxActions ?? 3
  const targets: readonly NcTargetRef[] = [
    {
      id: 'target-1',
      addonId: 'notifiers',
      name: 'phone',
      kind: 'ntfy',
      enabled: true,
      maxActions,
      ...(options.unowned === true ? {} : { ownerUserId: 'alice' }),
    },
  ]
  const sends: NcSendInput[] = []
  const marked: { deviceId: number; trackId: string }[] = []
  const copied: { deviceId: number; trackId: string; sourceMedia?: NcVerdictSourceMedia }[] = []
  const framed: {
    deviceId: number
    epochMs: number
    subject?: RetrainVerdictSubject
  }[] = []
  const framedBytes: { deviceId: number; subject: RetrainVerdictSubject }[] = []
  const reviewBlobs = new Map<string, Buffer>()
  let now = T0
  let built: NotificationCenter | null = null
  const events = [] as ReturnType<typeof makeTestObjectEvent>[]
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: warnLogger(warnings),
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () => targets,
      send: async (input) => {
        sends.push(input)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
      buildActions: (input) =>
        built?.mintButtons({
          ...input,
          ...(options.sourceMedia !== undefined ? { sourceMedia: options.sourceMedia } : {}),
        }) ?? Promise.resolve([]),
      publicUrlBase: async () => BASE,
    },
    listObjectEventsSince: async (since) => events.filter((e) => e.timestamp >= since),
    listRecentTracks: async () => [],
    now: () => now,
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
    mintActionUrl: async ({ id, expMs }) =>
      buildActionUrl({ baseUrl: BASE, routePrefix: ROUTE_PREFIX, id, secret: SECRET, expMs }),
    markTrackForRetrain: async (input) => {
      const outcome = options.mark ?? { ok: true as const }
      if (outcome.ok) marked.push(input)
      return outcome
    },
    resolveTrackAlias: async (id) => options.aliases?.[id] ?? null,
    ...(options.reviewSets === true
      ? {
          reviewBlobs: {
            write: async (d: number, id: string, b: Buffer) => {
              reviewBlobs.set(`${d}/${id}`, b)
            },
            read: async (d: number, id: string) => reviewBlobs.get(`${d}/${id}`) ?? Buffer.alloc(0),
            delete: async (d: number, id: string) => {
              reviewBlobs.delete(`${d}/${id}`)
            },
          },
          addVerdictFrameFromBytes: async (input: {
            deviceId: number
            subject: RetrainVerdictSubject
          }) => {
            framedBytes.push({ deviceId: input.deviceId, subject: input.subject })
            return { ok: true as const }
          },
        }
      : {}),
    ...(options.noCopyPort === true
      ? {}
      : {
          copyVerdictFrame: async (input: {
            deviceId: number
            trackId: string
            sourceMedia?: NcVerdictSourceMedia
          }) => {
            copied.push(input)
            if (options.copy === 'hang') return new Promise<never>(() => undefined)
            if (options.copy === 'throw') throw new Error('corpus unavailable')
            return options.copy ?? { ok: true as const }
          },
        }),
    ...(options.frame === undefined
      ? {}
      : {
          addVerdictFrameFromRecording: async (input: {
            deviceId: number
            epochMs: number
            subject?: RetrainVerdictSubject
          }) => {
            framed.push(input)
            return options.frame!
          },
        }),
  })
  built = center
  centers.push(center)
  await center.start({ evaluation: true })
  await center.buildProvider().createRule({
    caller: ADMIN,
    rule: NcRuleInputSchema.parse({
      name: 'person at gate',
      delivery:
        options.packageRule === true
          ? 'package-event'
          : options.trackEndRule === true
            ? 'track-end'
            : 'immediate',
      targets: [{ targetId: 'target-1' }],
      conditions: options.packageRule === true ? {} : { classes: ['person', 'dog'] },
      throttle: { cooldownSec: 0, scope: 'rule-device' },
      snoozeOptions: [],
      media: { attach: 'none' },
      ...(options.askVerdict === false ? {} : { askVerdict: true }),
    }),
  })
  const plane = new NcActionPlane({
    registry: center.actionTokenRegistry,
    secret: SECRET,
    logger: makeSilentLogger(),
    run: (grant) => center.runGrantedAction(grant),
    now: () => now,
  })
  return {
    warnings,
    center,
    world,
    sends,
    marked,
    copied,
    framed,
    framedBytes,
    reviewBlobs,
    plane,
    fire: async (trackId: string, overrides: Partial<ObjectEvent> = {}) => {
      const event = makeTestObjectEvent({
        trackId,
        deviceId: 101,
        timestamp: now,
        zones: [],
        ...overrides,
      })
      events.push(event)
      center.onObjectEventPersisted(event)
      await vi.waitFor(() => {
        expect(ncTable(world, 'outbox').size).toBeGreaterThan(0)
      })
      await center.drainNow()
    },
    firePackage: async (
      trackId: string,
      phase: 'delivered' | 'picked-up',
      overrides: Partial<ObjectEvent> = {},
    ) => {
      const event = makeTestObjectEvent({
        trackId,
        deviceId: 101,
        timestamp: now,
        zones: [],
        className: 'package',
        state: phase === 'delivered' ? 'idle' : 'left',
        bbox: PARCEL_BOX,
        ...DETECTION_FRAME,
        ...overrides,
      })
      events.push(event)
      center.onPackageEventPersisted(event, phase)
      await vi.waitFor(() => {
        expect(ncTable(world, 'outbox').size).toBeGreaterThan(0)
      })
      await center.drainNow()
    },
    closeTrack: async (trackId: string, envelope: NonNullable<Track['envelope']>) => {
      const track: Track = {
        trackId,
        deviceId: 101,
        className: 'person',
        firstSeen: now - 10_000,
        lastSeen: now,
        positions: [],
        snapshots: [],
        zonesVisited: [],
        totalDistance: 0.5,
        state: 'left',
        active: false,
        envelope,
      }
      center.onTrackClosed(track, [])
      await vi.waitFor(() => {
        expect(ncTable(world, 'outbox').size).toBeGreaterThan(0)
      })
      await center.drainNow()
    },
    advance: (ms: number) => {
      now += ms
    },
  }
}

type Harness = Awaited<ReturnType<typeof makeHarness>>

function button(h: Harness, id: string) {
  return (h.sends.at(-1)?.notification.actions ?? []).find((a) => a.id === id)
}

async function tap(h: Harness, url: string, method: 'GET' | 'POST' = 'POST'): Promise<string> {
  const { res, body } = fakeRes()
  await h.plane.handler({ url: url.slice(BASE.length), method } as never, res)
  return body()
}

function verdictRows(h: Harness): Record<string, unknown>[] {
  return [...ncTable(h.world, 'detection-verdicts').values()]
}

afterEach(async () => {
  await Promise.all(centers.map((c) => c.stop()))
  centers.length = 0
})

describe('a detection notification asks for a verdict only when the rule says so', () => {
  it('carries Correct and Wrong, as background calls', async () => {
    const h = await makeHarness()
    await h.fire('trk-1')
    expect(button(h, 'detection-verdict-correct')?.mode).toBe('background')
    expect(button(h, 'detection-verdict-wrong')?.mode).toBe('background')
    // The phone hides exactly these buttons when it shows the review bar (planning#1499).
    expect(button(h, 'detection-verdict-correct')?.verdict).toBe(true)
    expect(button(h, 'detection-verdict-wrong')?.verdict).toBe(true)
  })

  it('carries nothing when askVerdict is off (the default)', async () => {
    const h = await makeHarness({ askVerdict: false })
    await h.fire('trk-1')
    expect(h.sends).toHaveLength(1)
    expect(button(h, 'detection-verdict-correct')).toBeUndefined()
    expect(button(h, 'detection-verdict-wrong')).toBeUndefined()
  })

  it('a destination nobody owns gets no button: there is no one to record', async () => {
    const h = await makeHarness({ unowned: true })
    await h.fire('trk-1')
    expect(button(h, 'detection-verdict-correct')).toBeUndefined()
  })
})

describe('tapping applies the mark exactly once and records who and when', () => {
  it('Correct marks the track and writes the ledger row', async () => {
    const h = await makeHarness()
    await h.fire('trk-1')
    h.advance(5_000)
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')

    expect(h.marked).toEqual([{ deviceId: 101, trackId: 'trk-1' }])
    expect(verdictRows(h)).toHaveLength(1)
    const row = JSON.stringify(verdictRows(h)[0])
    expect(row).toContain('"verdict":"correct"')
    expect(row).toContain('"userId":"alice"')
    expect(row).toContain(String(T0 + 5_000))
  })

  it('Wrong marks the track and records the verdict, with no class', async () => {
    const h = await makeHarness()
    await h.fire('trk-1')
    await tap(h, button(h, 'detection-verdict-wrong')!.url!)
    expect(h.marked).toHaveLength(1)
    expect(JSON.stringify(verdictRows(h)[0])).toContain('"verdict":"wrong"')
  })

  it('a class button records the class the operator named', async () => {
    const h = await makeHarness({ maxActions: 4 })
    await h.fire('trk-1')
    const choice = (h.sends.at(-1)?.notification.actions ?? []).find((a) =>
      a.id.startsWith('detection-verdict-wrong:'),
    )
    expect(choice).toBeDefined()
    await tap(h, choice!.url!)
    expect(JSON.stringify(verdictRows(h)[0])).toContain(
      `"suggestedClass":"${choice!.id.split(':')[1]}"`,
    )
    expect(h.marked).toHaveLength(1)
  })

  it('a reused token is refused by name and marks nothing twice', async () => {
    const h = await makeHarness()
    await h.fire('trk-1')
    const url = button(h, 'detection-verdict-correct')!.url!
    expect(await tap(h, url)).toContain('Done')
    expect(await tap(h, url)).toContain('Already done')
    expect(h.marked).toHaveLength(1)
    expect(verdictRows(h)).toHaveLength(1)
  })

  it('an expired link is refused and marks nothing', async () => {
    const h = await makeHarness()
    await h.fire('trk-1')
    const url = button(h, 'detection-verdict-correct')!.url!
    h.advance(48 * 3_600_000)
    expect(await tap(h, url)).toContain('not valid')
    expect(h.marked).toEqual([])
  })

  it('names the reason when the retrain flow refuses the mark', async () => {
    const h = await makeHarness({ mark: { ok: false, reason: 'trained' } })
    await h.fire('trk-1')
    const page = await tap(h, button(h, 'detection-verdict-correct')!.url!)
    expect(page).toContain('Nothing was done')
    expect(page).toContain('already used for training')
    expect(verdictRows(h)).toHaveLength(0)
  })
})

describe('a verdict on a track that is gone still lands a training frame', () => {
  const GONE: MarkOutcome = { ok: false, reason: 'unknown-track' }

  it('falls back to the recording at the notification instant and records the verdict', async () => {
    const h = await makeHarness({ mark: GONE, frame: { ok: true } })
    await h.fire('trk-1')
    h.advance(30_000)
    const page = await tap(h, button(h, 'detection-verdict-wrong')!.url!)
    expect(page).toContain('Done')
    expect(h.framed.map(({ deviceId, epochMs }) => ({ deviceId, epochMs }))).toEqual([
      { deviceId: 101, epochMs: T0 },
    ])
    expect(verdictRows(h)).toHaveLength(1)
    expect(JSON.stringify(verdictRows(h)[0])).toContain('"verdict":"wrong"')
  })

  it('a refused recording is named to the tapper and writes no ledger row', async () => {
    const h = await makeHarness({
      mark: GONE,
      frame: { ok: false, reason: 'still-unavailable' },
    })
    await h.fire('trk-1')
    const page = await tap(h, button(h, 'detection-verdict-correct')!.url!)
    expect(page).toContain('Nothing was done')
    expect(page).toContain('recording')
    expect(verdictRows(h)).toHaveLength(0)
  })

  it('other refusals (trained, budget) never reach the recording', async () => {
    const h = await makeHarness({ mark: { ok: false, reason: 'trained' }, frame: { ok: true } })
    await h.fire('trk-1')
    await tap(h, button(h, 'detection-verdict-correct')!.url!)
    expect(h.framed).toEqual([])
  })
})

describe('the registry names why a verdict token is unusable', () => {
  it('expired and already-used are different answers', () => {
    let now = T0
    const registry = new NcActionTokenRegistry(() => now)
    const grant: NcActionGrant = {
      kind: 'detection-verdict',
      id: 'g1',
      verdict: 'correct',
      trackId: 'trk-1',
      ruleId: 'r',
      ruleName: 'rule',
      userId: 'alice',
      deviceId: 101,
      actionId: 'detection-verdict-correct',
      expiresAt: T0 + 1_000,
    }
    registry.put(grant)
    expect(registry.claim('g1')).toEqual({ ok: true, grant })
    expect(registry.claim('g1')).toEqual({ ok: false, reason: 'already-used' })
    registry.put({ ...grant, id: 'g2' })
    now = T0 + 2_000
    expect(registry.claim('g2')).toEqual({ ok: false, reason: 'expired' })
  })
})

describe('a channel with no buttons gets a link instead', () => {
  it('puts the links in the body, and keeps them out of the actions', async () => {
    const h = await makeHarness({ maxActions: 0 })
    await h.fire('trk-1')
    const sent = h.sends.at(-1)!.notification
    expect(sent.actions ?? []).toHaveLength(0)
    expect(sent.body).toContain(`${BASE}${ROUTE_PREFIX}/`)
    expect(sent.body).toContain('Correct')
    expect(sent.body).toContain('Wrong')
  })

  it('opening the link (a preview bot does) marks nothing; confirming does, once', async () => {
    const h = await makeHarness({ maxActions: 0 })
    await h.fire('trk-1')
    const link = /https:\/\/\S+correct\S*|https:\/\/\S+/.exec(h.sends.at(-1)!.notification.body)![0]
    const peek = await tap(h, link, 'GET')
    expect(peek).toContain('Confirm')
    expect(h.marked).toEqual([])
    expect(await tap(h, `${link}&confirm=1`, 'POST')).toContain('Done')
    expect(h.marked).toHaveLength(1)
  })
})

/** A 640x360 detection frame: the box is 64x180 px at (320, 90). */
const DETECTION_BOX = { x: 320, y: 90, w: 64, h: 180 }
const DETECTION_FRAME = { frameWidth: 640, frameHeight: 360 }

describe('the verdict freezes the subject the notification reported', () => {
  const GONE: MarkOutcome = { ok: false, reason: 'unknown-track' }

  it('the recording fallback receives the event box, normalised against the full frame', async () => {
    const h = await makeHarness({ mark: GONE, frame: { ok: true } })
    await h.fire('trk-dog', {
      className: 'dog',
      bbox: DETECTION_BOX,
      ...DETECTION_FRAME,
    })
    h.advance(13_000)
    await tap(h, button(h, 'detection-verdict-wrong')!.url!)
    expect(h.framed).toHaveLength(1)
    expect(h.framed[0]?.subject).toEqual({
      trackId: 'trk-dog',
      className: 'dog',
      bbox: { x: 0.5, y: 0.25, w: 0.1, h: 0.5 },
      verdict: 'wrong',
      at: T0 + 13_000,
    })
  })

  it('keeps the label and the class the operator named', async () => {
    const h = await makeHarness({ mark: GONE, frame: { ok: true }, maxActions: 4 })
    await h.fire('trk-1', {
      label: 'Rex',
      bbox: DETECTION_BOX,
      ...DETECTION_FRAME,
    })
    const choice = (h.sends.at(-1)?.notification.actions ?? []).find((a) =>
      a.id.startsWith('detection-verdict-wrong:'),
    )
    await tap(h, choice!.url!)
    expect(h.framed[0]?.subject).toMatchObject({
      label: 'Rex',
      suggestedClass: choice!.id.split(':')[1],
    })
  })

  it('an event with no frame size has no box to freeze, and the subject says so', async () => {
    const h = await makeHarness({ mark: GONE, frame: { ok: true } })
    await h.fire('trk-1', { bbox: DETECTION_BOX })
    await tap(h, button(h, 'detection-verdict-correct')!.url!)
    expect(h.framed[0]?.subject).toBeDefined()
    expect(h.framed[0]?.subject?.bbox).toBeUndefined()
  })
})

describe('the verdict box is frozen only when it was measured at the event instant', () => {
  const GONE: MarkOutcome = { ok: false, reason: 'unknown-track' }

  it('a track-end subject (its box is the whole walk) freezes no box; the frame still lands', async () => {
    const h = await makeHarness({ mark: GONE, frame: { ok: true }, trackEndRule: true })
    await h.closeTrack('trk-walk', { minX: 0.1, minY: 0.2, maxX: 0.9, maxY: 0.8 })
    expect(h.sends).toHaveLength(1)
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.framed).toHaveLength(1)
    expect(h.framed[0]?.subject).toMatchObject({ trackId: 'trk-walk', verdict: 'correct' })
    expect(h.framed[0]?.subject?.bbox).toBeUndefined()
  })

  it('an event-instant subject keeps its box', async () => {
    const h = await makeHarness({ mark: GONE, frame: { ok: true } })
    await h.fire('trk-dog', { className: 'dog', bbox: DETECTION_BOX, ...DETECTION_FRAME })
    await tap(h, button(h, 'detection-verdict-wrong')!.url!)
    expect(h.framed[0]?.subject?.bbox).toEqual({ x: 0.5, y: 0.25, w: 0.1, h: 0.5 })
  })

  it('a delivered package keeps its box in the verdict AND in the outbox payload', async () => {
    const h = await makeHarness({ packageRule: true, mark: GONE, frame: { ok: true } })
    await h.firePackage('trk-parcel', 'delivered')
    await tap(h, button(h, 'detection-verdict-wrong')!.url!)
    expect(h.framed[0]?.subject?.bbox).toEqual({
      x: 200 / 640,
      y: 250 / 360,
      w: 100 / 640,
      h: 60 / 360,
    })
    const payloads = [...ncTable(h.world, 'outbox').values()].map((row) => JSON.stringify(row))
    expect(payloads.some((row) => row.includes('"bbox"'))).toBe(true)
  })
})

describe('"Wrong label, class OK" — only when the subject has a label', () => {
  it('is offered third when the notified subject has a label', async () => {
    const h = await makeHarness({ maxActions: 4 })
    await h.fire('trk-1', { label: 'Rex' })
    const ids = (h.sends.at(-1)?.notification.actions ?? []).map((a) => a.id)
    expect(ids.slice(0, 3)).toEqual([
      'detection-verdict-correct',
      'detection-verdict-wrong',
      'detection-verdict-wrong-label',
    ])
    expect(button(h, 'detection-verdict-wrong-label')?.label).toBe('Wrong label, class OK')
  })

  it('is offered for a sub-class className (dog) even with no label', async () => {
    const h = await makeHarness({ maxActions: 3 })
    await h.fire('trk-1', { className: 'dog' })
    expect(button(h, 'detection-verdict-wrong-label')).toBeDefined()
  })

  it('is omitted for a bare macro class, and the class choices keep their slots', async () => {
    const h = await makeHarness({ maxActions: 4 })
    await h.fire('trk-1')
    expect(button(h, 'detection-verdict-wrong-label')).toBeUndefined()
    const ids = (h.sends.at(-1)?.notification.actions ?? []).map((a) => a.id)
    expect(ids).toHaveLength(4)
  })

  it('a class choice follows it when slots remain', async () => {
    const h = await makeHarness({ maxActions: 4 })
    await h.fire('trk-1', { label: 'Rex' })
    const ids = (h.sends.at(-1)?.notification.actions ?? []).map((a) => a.id)
    expect(ids).toHaveLength(4)
    expect(ids[3]).toMatch(/^detection-verdict-wrong:/)
  })

  it('tapping marks the track and records the verdict wrong-label', async () => {
    const h = await makeHarness()
    await h.fire('trk-1', { label: 'Rex' })
    await tap(h, button(h, 'detection-verdict-wrong-label')!.url!)
    expect(h.marked).toHaveLength(1)
    expect(JSON.stringify(verdictRows(h)[0])).toContain('"verdict":"wrong-label"')
  })

  it('travels as a link on a channel with no buttons', async () => {
    const h = await makeHarness({ maxActions: 0 })
    await h.fire('trk-1', { label: 'Rex' })
    expect(h.sends.at(-1)!.notification.body).toContain('Wrong label, class OK')
  })
})

describe('a tap lands the training frame, not only the mark', () => {
  const SHOWN: NcVerdictSourceMedia = { mediaId: 4242, kind: 'keyFrame' }

  it('copies exactly the frame the notification was built from', async () => {
    const h = await makeHarness({ sourceMedia: SHOWN })
    await h.fire('trk-1')
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.marked).toEqual([{ deviceId: 101, trackId: 'trk-1' }])
    expect(h.copied).toEqual([{ deviceId: 101, trackId: 'trk-1', sourceMedia: SHOWN }])
  })

  it('an older token with no frozen frame still copies, leaving the choice to the port', async () => {
    const h = await makeHarness()
    await h.fire('trk-1')
    expect(await tap(h, button(h, 'detection-verdict-wrong')!.url!)).toContain('Done')
    expect(h.copied).toEqual([{ deviceId: 101, trackId: 'trk-1' }])
  })

  it('a refused or throwing copy never fails the tap: the mark and the verdict stand', async () => {
    for (const copy of [{ ok: false as const, reason: 'source-missing' }, 'throw' as const]) {
      const h = await makeHarness({ sourceMedia: SHOWN, copy })
      await h.fire('trk-1')
      expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
      expect(h.marked).toHaveLength(1)
      expect(verdictRows(h)).toHaveLength(1)
      expect(h.copied).toHaveLength(1)
    }
  })

  it('a copy that never resolves delays neither the ledger row nor the tap response', async () => {
    const h = await makeHarness({ sourceMedia: SHOWN, copy: 'hang' })
    await h.fire('trk-1')
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.copied).toHaveLength(1)
    expect(verdictRows(h)).toHaveLength(1)
  })

  it('a node with no copy port still marks and records', async () => {
    const h = await makeHarness({ noCopyPort: true })
    await h.fire('trk-1')
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.marked).toHaveLength(1)
    expect(verdictRows(h)).toHaveLength(1)
  })

  it('a refused mark copies nothing', async () => {
    const h = await makeHarness({ sourceMedia: SHOWN, mark: { ok: false, reason: 'trained' } })
    await h.fire('trk-1')
    await tap(h, button(h, 'detection-verdict-correct')!.url!)
    expect(h.copied).toEqual([])
    expect(verdictRows(h)).toHaveLength(0)
  })

  it('a fused-away track marks, copies and records on its survivor', async () => {
    const h = await makeHarness({ sourceMedia: SHOWN, aliases: { 'trk-1': 'trk-survivor' } })
    await h.fire('trk-1')
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.marked).toEqual([{ deviceId: 101, trackId: 'trk-survivor' }])
    expect(h.copied.map((c) => c.trackId)).toEqual(['trk-survivor'])
    expect(JSON.stringify(verdictRows(h)[0])).toContain('"trackId":"trk-survivor"')
    expect([...ncTable(h.world, 'detection-verdicts').keys()]).toEqual(['trk-survivor'])
  })
})

describe('a package delivery asks for the same mark (planning#1480)', () => {
  const GONE: MarkOutcome = { ok: false, reason: 'unknown-track' }
  const ids = (h: Harness): string[] =>
    (h.sends.at(-1)?.notification.actions ?? []).map((a) => a.id)

  it('offers only Correct and Wrong on a delivery, even on a channel with room for class choices', async () => {
    const h = await makeHarness({ packageRule: true, maxActions: 5 })
    await h.firePackage('trk-parcel', 'delivered')
    expect(ids(h)).toEqual(['detection-verdict-correct', 'detection-verdict-wrong'])
  })

  it('offers nothing on a pick-up', async () => {
    const h = await makeHarness({ packageRule: true })
    await h.firePackage('trk-person', 'picked-up')
    expect(h.sends).toHaveLength(1)
    expect(ids(h)).toEqual([])
  })

  it('a parcel with a track: the mark lands on that track', async () => {
    const h = await makeHarness({ packageRule: true })
    await h.firePackage('trk-parcel', 'delivered')
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.marked).toEqual([{ deviceId: 101, trackId: 'trk-parcel' }])
  })

  it('a parcel known only by its stationary entry id: the recording frame lands as a package, box frozen', async () => {
    const h = await makeHarness({ packageRule: true, mark: GONE, frame: { ok: true } })
    await h.firePackage('stationary-entry-7', 'delivered')
    expect(await tap(h, button(h, 'detection-verdict-wrong')!.url!)).toContain('Done')
    expect(h.framed).toHaveLength(1)
    expect(h.framed[0]?.subject).toMatchObject({
      trackId: 'stationary-entry-7',
      className: 'package',
      verdict: 'wrong',
      bbox: { x: 200 / 640, y: 250 / 360, w: 100 / 640, h: 60 / 360 },
    })
    expect(verdictRows(h)).toHaveLength(1)
  })

  it('the track is gone at tap time and the recording refuses: named to the tapper, nothing recorded', async () => {
    const h = await makeHarness({
      packageRule: true,
      mark: GONE,
      frame: { ok: false, reason: 'still-unavailable' },
    })
    await h.firePackage('trk-parcel', 'delivered')
    const page = await tap(h, button(h, 'detection-verdict-correct')!.url!)
    expect(page).toContain('Nothing was done')
    expect(verdictRows(h)).toHaveLength(0)
    const dropped = h.warnings.filter((w) => w.message.includes('the recording refused'))
    expect(dropped).toHaveLength(1)
    expect(dropped[0]?.extras?.tags).toEqual({ deviceId: 101 })
    expect(dropped[0]?.extras?.meta).toMatchObject({
      trackId: 'trk-parcel',
      verdict: 'correct',
      reason: 'still-unavailable',
    })
  })

  it('the track is gone at tap time: Correct lands the recording frame as a package', async () => {
    const h = await makeHarness({ packageRule: true, mark: GONE, frame: { ok: true } })
    await h.firePackage('trk-parcel', 'delivered')
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.framed[0]?.subject).toMatchObject({ className: 'package', verdict: 'correct' })
  })
})

describe('a tap on a ring-frame picture of a delivered parcel (planning#1480)', () => {
  const RING: NcVerdictSourceMedia = { mediaId: -7, kind: 'keyFrame', eventInstant: true }

  it('lands the recording frame of the event instant with the frozen box, not the track best frame', async () => {
    const h = await makeHarness({ packageRule: true, sourceMedia: RING, frame: { ok: true } })
    await h.firePackage('trk-parcel', 'delivered')
    expect(await tap(h, button(h, 'detection-verdict-wrong')!.url!)).toContain('Done')
    expect(h.marked).toEqual([{ deviceId: 101, trackId: 'trk-parcel' }])
    expect(h.copied).toEqual([])
    expect(h.framed).toHaveLength(1)
    expect(h.framed[0]).toMatchObject({ deviceId: 101, epochMs: T0 })
    expect(h.framed[0]?.subject).toMatchObject({
      className: 'package',
      verdict: 'wrong',
      bbox: { x: 200 / 640, y: 250 / 360, w: 100 / 640, h: 60 / 360 },
    })
  })

  it('the recording has no such frame: the verdict stands, no frame is stored, and it is said', async () => {
    const h = await makeHarness({
      packageRule: true,
      sourceMedia: RING,
      frame: { ok: false, reason: 'still-unavailable' },
    })
    await h.firePackage('trk-parcel', 'delivered')
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.marked).toHaveLength(1)
    expect(h.copied).toEqual([])
    expect(verdictRows(h)).toHaveLength(1)
    const said = h.warnings.filter((w) => w.message.includes('none at the event instant'))
    expect(said).toHaveLength(1)
    expect(said[0]?.extras?.tags).toEqual({ deviceId: 101 })
    expect(said[0]?.extras?.meta).toMatchObject({ trackId: 'trk-parcel', epochMs: T0 })
  })
})

describe('a notification with a review set (planning#1499)', () => {
  /** The set of the fired track, built the way the freeze builds it, on the center's own records. */
  async function seedSet(h: Harness, trackId: string, answered?: string) {
    const outbox = JSON.stringify([...ncTable(h.world, 'outbox').values()][0])
    const recordId = /"recordId":"([^"]+)"/.exec(outbox)?.[1]
    expect(recordId).toBeDefined()
    const sets = new NcReviewSetStore({
      records: h.world.records,
      logger: makeSilentLogger(),
      blobs: {
        write: async (d, id, b) => {
          h.reviewBlobs.set(`${d}/${id}`, b)
        },
        read: async (d, id) => h.reviewBlobs.get(`${d}/${id}`) ?? Buffer.alloc(0),
        delete: async () => undefined,
      },
      now: () => T0,
    })
    const row = buildReviewSet({
      recordId: recordId ?? '',
      deviceId: 101,
      subjectTrackId: trackId,
      at: T0,
      width: 640,
      height: 360,
      tracks: [{ trackId, className: 'person', bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }],
      zones: [],
      now: T0,
    }).row
    await sets.ensure(row, Buffer.from('frame'))
    if (answered !== undefined) await sets.setAnswered(row.id, 'b1', { answerId: answered, at: T0 })
    return { sets, setId: row.id }
  }

  it('a button after the bar is refused by name: nothing is marked, landed or recorded', async () => {
    const h = await makeHarness({ reviewSets: true })
    await h.fire('trk-1')
    await seedSet(h, 'trk-1', 'wrong')
    const body = await tap(h, button(h, 'detection-verdict-correct')!.url!)
    expect(body).toContain('Already answered')
    expect(h.marked).toEqual([])
    expect(h.framedBytes).toEqual([])
    expect(verdictRows(h)).toHaveLength(0)
  })

  it('a first tap lands the FROZEN frame from bytes, copies no training frame, and answers the box', async () => {
    const h = await makeHarness({ reviewSets: true })
    await h.fire('trk-1')
    const { sets, setId } = await seedSet(h, 'trk-1')
    expect(await tap(h, button(h, 'detection-verdict-correct')!.url!)).toContain('Done')
    expect(h.framedBytes).toHaveLength(1)
    expect(h.framedBytes[0]?.subject).toMatchObject({ trackId: 'trk-1', verdict: 'correct' })
    expect(h.copied).toEqual([])
    expect(h.framed).toEqual([])
    expect((await sets.get(setId))?.boxes[0]?.answered?.answerId).toBe('correct')
  })
})
