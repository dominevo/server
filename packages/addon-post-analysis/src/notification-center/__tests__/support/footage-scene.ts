/**
 * One ring, sent by the real outbox and dispatcher to phones and other targets, with footage that is made
 * when a spec says so (planning#1754).
 */
import type { InMemoryRecords, Target } from '@dominevo/types'
import { vi } from 'vitest'
import { makeTestMediaFile } from '../../../__tests__/support/media-file.js'
import type { NcArtifactMaking, NcArtifactPublishMeta } from '../../artifact-index.js'
import type { NcEventMedia, NcEventMediaRequest } from '../../dispatcher.js'
import {
  NcOutbox,
  type NcOutboxEnqueueInput,
  type NcOutboxEntry,
  type NcOutboxPayload,
} from '../../outbox.js'
import { makeNcRecords, ncTable } from './nc-test-deps.js'
import {
  makePhoneWorld,
  PHONE_NOW,
  type PhoneWorld,
  type PhoneWorldOptions,
  phone,
} from './phone-world.js'

export const CAMERA = 17
export const PROMISED = `art_${'p'.repeat(22)}`
export const STILL = `art_${'s'.repeat(22)}`
export const GIF = `art_${'g'.repeat(22)}`
export const CLIP = `art_${'c'.repeat(22)}`

type Late = 'left-out' | 'pending'

export const app = (id: number, owner: string, lateMedia?: Late): Target => {
  const target = phone(id, owner)
  return lateMedia === undefined ? target : { ...target, config: { ...target.config, lateMedia } }
}

export function ring(targetId: string, over: Partial<NcOutboxPayload> = {}): NcOutboxEnqueueInput {
  return {
    ruleId: 'rule-1',
    targetId,
    deviceId: CAMERA,
    recordKind: 'device-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    payload: {
      ruleName: 'Rang',
      delivery: 'immediate',
      priority: 4,
      media: 'best',
      mediaGif: true,
      subject: {
        deviceId: CAMERA,
        trackId: 'trk-1',
        className: 'doorbell',
        zones: [],
        timestamp: PHONE_NOW,
      },
      ...over,
    },
  }
}

export interface Scene {
  readonly world: PhoneWorld
  readonly records: InMemoryRecords
  readonly outbox: NcOutbox
  /** The log lines of the outbox at `warn`. */
  readonly warned: string[]
  readonly told: NcOutboxEntry[]
  readonly promises: { readonly meta: NcArtifactPublishMeta; readonly window: NcArtifactMaking }[]
  readonly givenUp: string[]
  /** How many times the footage of the row was made. */
  readonly renders: () => number
  /** The footage is ready (null: it could not be made). */
  finish(gif: boolean): void
  /** Move the clock of the outbox on, past a retry's delay. */
  later(ms: number): void
  row(): Record<string, unknown> | undefined
}

export interface SceneOptions extends Partial<PhoneWorldOptions> {
  readonly promise?: boolean
  /** The rule of the row was deleted. */
  readonly ruleGone?: () => boolean
  readonly maxAttempts?: number
}

export function scene(targets: readonly Target[], options: SceneOptions = {}): Scene {
  const { promise = true, ruleGone, maxAttempts, dispatcher, ...rest } = options
  const promises: Scene['promises'] = []
  const givenUp: string[] = []
  let finish: (media: NcEventMedia) => void = () => undefined
  const footage = new Promise<NcEventMedia>((resolve) => {
    finish = resolve
  })
  const render = vi.fn(async (asked: NcEventMediaRequest): Promise<NcEventMedia> => {
    const media = await footage
    return { ...media, mp4: asked.wantMp4 ? media.mp4 : null }
  })
  const world = makePhoneWorld({
    rule: null,
    targets,
    withMedia: true,
    ...rest,
    dispatcher: {
      getMediaForOwner: async () => [
        makeTestMediaFile({
          kind: 'keyFrame',
          base64: Buffer.from('still').toString('base64'),
          sizeBytes: 5,
          timestamp: PHONE_NOW,
        }),
      ],
      renderEventMedia: render,
      indexArtifact: async (_bytes, _mime, meta, reserved) => ({
        artifactId:
          reserved?.artifactId ??
          (meta.kind === 'event-gif' ? GIF : meta.kind === 'event-clip' ? CLIP : STILL),
      }),
      ...(promise
        ? {
            reserveArtifact: async (_mime, meta, window) => {
              promises.push({ meta, window })
              return { artifactId: PROMISED, ownerRecordId: 'ncm_1' }
            },
          }
        : {}),
      giveUpArtifact: async ({ artifactId }) => {
        givenUp.push(artifactId)
      },
      ...dispatcher,
    },
  })
  const records = makeNcRecords()
  const told: NcOutboxEntry[] = []
  const warned: string[] = []
  let ahead = 0
  const outbox = new NcOutbox({
    records: records.records,
    logger: { ...silent, warn: (message: string) => void warned.push(message) },
    ...(ruleGone === undefined ? {} : { ruleGone }),
    ...(maxAttempts === undefined ? {} : { maxAttempts }),
    deliver: (entry) => world.dispatcher.deliver(entry),
    now: () => PHONE_NOW + ahead,
    onSent: async (entry) => {
      told.push(entry)
    },
  })
  return {
    world,
    records,
    outbox,
    warned,
    told,
    promises,
    givenUp,
    later: (ms) => {
      ahead += ms
    },
    renders: () => render.mock.calls.length,
    finish: (gif) =>
      finish({ gif: gif ? new Uint8Array([8]) : null, mp4: new Uint8Array([9]), audio: null }),
    row: () => [...(ncTable(records, 'outbox')?.values() ?? [])][0],
  }
}

export const silent = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
  withTags: () => silent,
}

/** The files each push to one phone names; its links to the live view and the controls are not files. */
export const attOf = (world: PhoneWorld, targetId: string): unknown[] =>
  world.pushes
    .filter((p) => p.targetId === targetId)
    .map((p) => {
      const att: unknown = p.plain['att']
      return Array.isArray(att) ? att.filter((item) => !String(item).includes('_GRANT:')) : att
    })

export const ANDROID = app(1, 'anna', 'left-out')
export const IPHONE = app(2, 'ivan', 'pending')
export const OLD_IPHONE = app(3, 'otto')

/** Everything already under way has run; the footage is still not ready. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))
