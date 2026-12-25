/**
 * The world of the "answers in a notification" specs (planning#1504): a real outbox, dispatcher,
 * delivery index, content store, raise provider and content plane over one in-memory records
 * engine, and the contract vectors the phone builds against.
 */
import { readFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  DOMINEVO_APP_TARGET_KIND,
  type DataPlaneHandler,
  type InMemoryRecords,
  type NotificationRaiseInput,
  type RecordsAccess,
  NotificationRaiseInputSchema,
} from '@dominevo/types'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../../pipeline-analytics/__tests__/boot-analytics.js'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { NcAnswerRateLimiter } from '../../content-answers.js'
import { NcDeliveryIndexStore } from '../../delivery-index-store.js'
import { answersRaiseOf, type NcContentAnswersPorts } from '../../content-answers-plane.js'
import { NcContentAnswersStore } from '../../content-answers-store.js'
import { createContentHandler } from '../../content-plane.js'
import { NcDeliveryIndex } from '../../delivery-index.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../../dispatcher.js'
import { NcOutbox } from '../../outbox.js'
import { NcRaiseAddonState } from '../../raise/addon-state.js'
import { NcRaiseProvider } from '../../raise/provider.js'
import { raiseOf } from '../../raise/raise-row.js'
import {
  type ContentSetBlobs,
  NcReviewSetStore,
  type ReviewSetBlobs,
} from '../../review-set-store.js'
import type { NcTextCatalog } from '../../text-catalog.js'
import { makeNcRecords } from './nc-test-deps.js'

/** A little before the instants of the contract examples, so a delivery made now is still live at them. */
export const ASK_T0 = 1_798_099_000_000
export const ASK_ADDON = 'words'

/** `packages/types/src/schemas/notification-ask-contract-vectors.json`, as the phone reads it. */
export function askVectors(): Record<string, unknown> {
  const url = new URL(
    '../../../../../types/src/schemas/notification-ask-contract-vectors.json',
    import.meta.url,
  )
  const parsed: unknown = JSON.parse(readFileSync(url, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('the contract vectors are not an object')
  }
  return Object.fromEntries(Object.entries(parsed))
}

/** A raise as the capability's own door admits it: the draft is typed by the schema, not by a cast. */
export function raiseInput(raw: Record<string, unknown>): NotificationRaiseInput {
  return NotificationRaiseInputSchema.parse(raw)
}

/** The transport's stamp, as it arrives beside the validated input. */
export function stamped<T extends object>(input: T, addonId: string): T {
  return Object.assign({}, input, { callerAddonId: addonId })
}

export function appTarget(id: string, ownerUserId: string): NcTargetRef {
  return {
    id,
    addonId: 'personal',
    name: id,
    kind: DOMINEVO_APP_TARGET_KIND,
    enabled: true,
    ownerUserId,
    liveGrant: true,
  }
}

export interface Reply {
  readonly status: number
  readonly text: string
  readonly retryAfter: string | null
}

export interface CallOptions {
  readonly method?: 'GET' | 'POST' | 'PUT'
  readonly body?: string
}

const servers: Server[] = []

/** Close every server a spec opened (call it from `afterEach`). */
export async function closeAskServers(): Promise<void> {
  for (const server of servers.splice(0)) {
    await new Promise<void>((ok) => server.close(() => ok()))
  }
}

export async function callPlane(
  handler: DataPlaneHandler,
  path: string,
  userId: string | null,
  options: CallOptions = {},
): Promise<Reply> {
  const server = createServer((req, res) => void handler(req, res))
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const address = server.address()
  const port =
    address !== null && typeof address === 'object' ? (address satisfies AddressInfo).port : 0
  const headers: Record<string, string> =
    userId === null ? {} : { [CALLER_USER_ID_HEADER]: userId, [CALLER_DEVICE_BINDING_HEADER]: '7' }
  return new Promise((ok, fail) => {
    const req = request(
      { host: '127.0.0.1', port, path, method: options.method ?? 'GET', headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const retryAfter = res.headers['retry-after']
          ok({
            status: res.statusCode ?? 0,
            text: Buffer.concat(chunks).toString('utf8'),
            retryAfter: typeof retryAfter === 'string' ? retryAfter : null,
          })
        })
      },
    )
    req.on('error', fail)
    req.end(options.body)
  })
}

export interface AskWorld {
  readonly records: InMemoryRecords
  readonly outbox: NcOutbox
  readonly index: NcDeliveryIndex
  readonly store: NcReviewSetStore
  readonly provider: NcRaiseProvider
  readonly sends: NcSendInput[]
  readonly logs: LogLine[]
  readonly clock: { now: number }
  targets: readonly NcTargetRef[]
  /** Raise the contract example (or `input`) as {@link ASK_ADDON} and send what was queued. */
  raiseAndSend(input?: Record<string, unknown>): Promise<readonly string[]>
}

const noFrames: ReviewSetBlobs = {
  write: async () => undefined,
  read: async () => Buffer.alloc(0),
  delete: async () => undefined,
}

/** A centre over `records` (a second one over the same records is the hub after a restart). */
export function makeAskWorld(
  records: InMemoryRecords = makeNcRecords(),
  clock: { now: number } = { now: ASK_T0 },
  options: { readonly askIndexWriteWaitMs?: number; readonly texts?: NcTextCatalog } = {},
): AskWorld {
  const sends: NcSendInput[] = []
  const logs: LogLine[] = []
  const blobs = new Map<string, Buffer>()
  const contentBlobs: ContentSetBlobs = {
    write: async (id, bytes) => void blobs.set(id, bytes),
    read: async (id) => {
      const held = blobs.get(id)
      if (held === undefined) throw new Error('missing')
      return held
    },
    delete: async (id) => void blobs.delete(id),
  }
  const store = new NcReviewSetStore({
    records: records.records,
    logger: makeSilentLogger(),
    blobs: noFrames,
    contentBlobs,
    now: () => clock.now,
  })
  const index = new NcDeliveryIndex(() => clock.now)
  // As on a hub: an index with no store has read nothing, and the answers route says so.
  index.attach(
    new NcDeliveryIndexStore({ records: records.records, logger: makeSilentLogger() }),
    makeSilentLogger(),
  )
  const world: AskWorld = {
    records,
    index,
    store,
    sends,
    logs,
    clock,
    targets: [
      appTarget('phone-ann', 'ann'),
      appTarget('tablet-ann', 'ann'),
      appTarget('phone-bob', 'bob'),
    ],
    outbox: new NcOutbox({
      records: records.records,
      logger: makeSilentLogger(),
      deliver: (entry) => dispatcher.deliver(entry),
      now: () => clock.now,
    }),
    provider: new NcRaiseProvider({
      logger: makeRecordingLogger(logs),
      outbox: {
        raiseRow: (input) => world.outbox.raiseRow(input),
        cancelRaised: (ruleId, key) => world.outbox.cancelRaised(ruleId, key),
        raisedSince: (ruleId, since) => world.outbox.raisedSince(ruleId, since),
        raisedPendingCount: (ruleId) => world.outbox.raisedPendingCount(ruleId),
        raisedPendingContentBytes: (ruleId) => world.outbox.raisedPendingContentBytes(ruleId),
      },
      now: () => clock.now,
      catalogue: async () => ({ targets: world.targets, unreadable: [] }),
      language: () => 'en',
      more: (left) => `and ${left} more`,
      closedMore: (left) => `plus ${left}`,
      describeArtifact: async () => null,
      content: { index, contents: store },
      addonState: new NcRaiseAddonState({
        logger: makeSilentLogger(),
        listAddons: async () => [{ id: ASK_ADDON, name: 'Words' }],
        now: () => clock.now,
      }),
    }),
    raiseAndSend: async (input = {}) => {
      const answer = await world.provider.raise(
        stamped(
          raiseInput({
            occurrenceKey: 'practice:1',
            recipients: [{ kind: 'user', userId: 'ann' }],
            title: 'Time to practise',
            body: 'das Haus',
            content: askVectors()['draft'],
            ...input,
          }),
          ASK_ADDON,
        ),
      )
      await world.outbox.drainOnce()
      await world.outbox.idle()
      return answer.results.flatMap((result) =>
        result.status === 'queued' || result.status === 'duplicate' ? [result.deliveryId] : [],
      )
    },
  }
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(logs),
    listTargets: async () => [...world.targets],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Hub',
    deliveryIndex: index,
    ...(options.texts !== undefined ? { texts: options.texts } : {}),
    ...(options.askIndexWriteWaitMs !== undefined
      ? { askIndexWriteWaitMs: options.askIndexWriteWaitMs }
      : {}),
    contents: { ensureContent: (row, bytes) => store.ensureContent(row, bytes) },
    releaseCooldown: () => undefined,
    now: () => clock.now,
    sleep: async () => undefined,
  })
  return world
}

/** The ports of `content/<dlv>/answers` over the world's stores, as the centre builds them. */
export function answersPorts(
  world: AskWorld,
  records: Pick<RecordsAccess, 'kind'> = world.records.records,
): NcContentAnswersPorts {
  const ledger = new NcContentAnswersStore({
    records,
    logger: makeRecordingLogger(world.logs),
  })
  return {
    contentState: (id) => world.store.contentState(id),
    readContent: (row) => world.store.readContent(row),
    raiseOf: async (deliveryId) => {
      const entry = await world.outbox.readEntry(deliveryId)
      const raise = entry === null ? undefined : raiseOf(entry)
      return raise === undefined || entry === null ? null : answersRaiseOf(raise, entry.createdAt)
    },
    read: (owner) => ledger.read(owner),
    change: (owner, decide) => ledger.change(owner, decide),
  }
}

export interface AnswersPlaneOptions {
  /** `null` = a node whose answers store is not loaded. */
  readonly ports?: NcContentAnswersPorts | null
  readonly indexRead?: () => Promise<boolean>
  /** The budget of `POST`. Absent: the default one. */
  readonly rate?: NcAnswerRateLimiter
  /** The budget of `GET`. Absent: unbounded. */
  readonly readRate?: NcAnswerRateLimiter
}

/** The content plane with its answers route, over the world. */
export function answersPlane(world: AskWorld, options: AnswersPlaneOptions = {}): DataPlaneHandler {
  const ports = options.ports === undefined ? answersPorts(world) : options.ports
  return createContentHandler({
    index: world.index,
    content: () => ({
      get: (id) => world.store.getContent(id),
      read: (row) => world.store.readContent(row),
    }),
    mayAccess: async () => true,
    logger: makeRecordingLogger(world.logs),
    answers: {
      answers: () => ports,
      rate: options.rate ?? new NcAnswerRateLimiter(() => world.clock.now),
      now: () => world.clock.now,
      ...(options.readRate !== undefined ? { readRate: options.readRate } : {}),
      indexRead:
        options.indexRead ??
        (async () => {
          if (!world.index.isRead()) await world.index.hydrate()
          return world.index.isRead()
        }),
    },
  })
}
