/**
 * Handing a video's address to whoever saves links into the library (`media-link-save`). Media
 * never fetches a video and names no provider. Off unless the administrator turned it on: YouTube's
 * terms forbid an API client to download, and the home's key may be blocked for it.
 *
 * WHO may ask is decided in one place, {@link SaveGate}: a stricter surface (Kids, with its PIN
 * checked by the hub) plugs its check in there and gets no second path. Nothing of the reading side
 * is imported here, and the request has no field a key or a sign-in could travel in.
 */
import { isAbsolute, join } from 'node:path'
import type {
  MediaLinkSaveAnswer,
  MediaLinkSaveQuality,
  MediaLinkSaveRequest,
  MediaLinkSaveStatus,
  YoutubeSaveResult,
  YoutubeSaveStatus,
} from '@dominevo/types'
import type { IScopedLogger } from '@dominevo/types'
import type { AgeLimit } from '../visibility.js'
import { isVideoId, watchUrlOf } from './links.js'
import { cleanText, isFolderName } from './text.js'

export interface SaveAsker {
  readonly userId: string
  /** Only an administrator is told where the file is and what the provider said. */
  readonly isAdmin: boolean
  /** What a stricter surface sends along (the Kids PIN); absent from the grown-ups' app. */
  readonly proof?: string
}

/** Checks the proof of a person held to an age limit. The hub checks it, never the app. */
export type LimitedPersonProof = (asker: SaveAsker) => Promise<boolean>

export interface SaveGate {
  /** Whether this person may ask for a copy, now. Throws when their limit cannot be read. */
  mayAsk(asker: SaveAsker): Promise<boolean>
}

export interface SaveGateDeps {
  readonly ageLimitOf: (userId: string) => Promise<AgeLimit>
  /** Absent: a person held to an age limit is always refused. */
  readonly limitedPersonProof?: LimitedPersonProof
}

export function createSaveGate(deps: SaveGateDeps): SaveGate {
  return {
    mayAsk: async (asker) => {
      const limit = await deps.ageLimitOf(asker.userId)
      if (limit.maxAge === null) return true
      // A child's own account: only with the check a stricter surface brings, and only when it passes.
      return deps.limitedPersonProof === undefined ? false : deps.limitedPersonProof(asker)
    },
  }
}

export type SaverPresence = 'present' | 'absent' | 'unknown'

/** The provider of `media-link-save`, whoever it is. */
export interface LinkSaver {
  presence(): Promise<SaverPresence>
  save(request: MediaLinkSaveRequest): Promise<MediaLinkSaveAnswer>
  status(requestId: string): Promise<MediaLinkSaveStatus>
}

export interface SaveInput {
  readonly videoId: string
  readonly album: string
  readonly title?: string
  readonly quality?: MediaLinkSaveQuality
  readonly subtitles?: boolean
}

export interface YoutubeSavesDeps {
  readonly enabled: () => Promise<boolean>
  readonly videoRoots: () => Promise<readonly string[]>
  readonly saver: LinkSaver
  /** Whether an album of this name is hidden from the person. Throws when that cannot be read. */
  readonly hasHiddenAlbum: (userId: string, name: string) => Promise<boolean>
  readonly gate: SaveGate
  readonly logger: IScopedLogger
}

const MAX_REMEMBERED = 500
/** How many saves one person may have running at once. */
export const MAX_RUNNING_SAVES = 3
const ENDED: ReadonlySet<MediaLinkSaveStatus['state']> = new Set(['done', 'failed', 'unknown'])

/** A refused save, logged with its reason. */
type Refuse = (reason: Extract<YoutubeSaveResult, { ok: false }>['reason']) => YoutubeSaveResult

export class YoutubeSaves {
  /** Who asked for what, so one person follows only their own requests. Lost at a restart. */
  private readonly askedBy = new Map<string, string>()
  /** Requests of each person not yet seen ended. */
  private readonly running = new Map<string, readonly string[]>()
  /** Saves of each person being handed over now. */
  private readonly starting = new Map<string, number>()

  constructor(private readonly deps: YoutubeSavesDeps) {}

  /** What the app may show: on, somebody provides it, and this person may ask. Never throws. */
  async offeredTo(asker: SaveAsker): Promise<boolean> {
    try {
      if (!(await this.deps.enabled())) return false
      if ((await this.deps.saver.presence()) !== 'present') return false
      // Without a proof, a person who needs one is not offered it here: their surface asks again with it.
      return await this.deps.gate.mayAsk(asker)
    } catch {
      return false
    }
  }

  /** Take one of the person's places for a running save; `false` when all are taken. */
  private async takePlace(userId: string): Promise<boolean> {
    for (const requestId of this.running.get(userId) ?? []) {
      try {
        const { state } = await this.deps.saver.status(requestId)
        if (!ENDED.has(state)) continue
      } catch {
        // Not told is not ended: the place stays taken.
        continue
      }
      this.running.set(
        userId,
        (this.running.get(userId) ?? []).filter((held) => held !== requestId),
      )
    }
    // Counted and taken with no await between: saves asked at once cannot all pass.
    const starting = this.starting.get(userId) ?? 0
    if ((this.running.get(userId)?.length ?? 0) + starting >= MAX_RUNNING_SAVES) return false
    this.starting.set(userId, starting + 1)
    return true
  }

  async save(asker: SaveAsker, input: SaveInput): Promise<YoutubeSaveResult> {
    const refuse: Refuse = (reason) => {
      this.deps.logger.info('youtube save refused', { meta: { reason, userId: asker.userId } })
      return { ok: false, reason }
    }
    if (!(await this.deps.enabled())) return { ok: false, reason: 'not-offered' }
    if (!(await this.deps.gate.mayAsk(asker))) return refuse('not-allowed')
    if (!isVideoId(input.videoId)) return refuse('invalid-link')
    // One folder name, taken as it was sent: no path, and nothing a file system reads differently.
    const { album } = input
    if (!isFolderName(album)) return refuse('invalid-album')
    // A title hidden from the person does not exist for them: nothing of theirs is added to it.
    if (await this.deps.hasHiddenAlbum(asker.userId, album)) return refuse('invalid-album')
    const root = (await this.deps.videoRoots()).find((path) => isAbsolute(path))
    if (root === undefined) return refuse('no-video-folder')
    if ((await this.deps.saver.presence()) === 'absent') return refuse('provider-unavailable')
    const request: MediaLinkSaveRequest = {
      url: watchUrlOf(input.videoId),
      folder: join(root, album),
      // Written by the uploader: handed on cleaned, and documented to the provider as untrusted.
      ...(input.title === undefined || cleanText(input.title) === ''
        ? {}
        : { title: cleanText(input.title) }),
      quality: input.quality ?? '1080p',
      subtitles: input.subtitles ?? false,
      requestedBy: asker.userId,
    }
    if (!(await this.takePlace(asker.userId))) return refuse('too-many-saves')
    try {
      return await this.handOver(request, input.videoId, refuse)
    } finally {
      this.starting.set(asker.userId, (this.starting.get(asker.userId) ?? 1) - 1)
    }
  }

  private async handOver(
    request: MediaLinkSaveRequest,
    videoId: string,
    refuse: Refuse,
  ): Promise<YoutubeSaveResult> {
    const userId = request.requestedBy
    let answer: MediaLinkSaveAnswer
    try {
      answer = await this.deps.saver.save(request)
    } catch (error) {
      this.deps.logger.warn('youtube save: the provider did not answer', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return refuse('provider-unavailable')
    }
    if (!answer.accepted) return refuse('provider-refused')
    if (this.askedBy.size >= MAX_REMEMBERED) {
      const oldest = this.askedBy.keys().next()
      if (oldest.done !== true) this.askedBy.delete(oldest.value)
    }
    this.askedBy.set(answer.requestId, userId)
    this.running.set(userId, [...(this.running.get(userId) ?? []), answer.requestId])
    this.deps.logger.info('youtube save handed over', {
      meta: { requestId: answer.requestId, userId, videoId },
    })
    return { ok: true, requestId: answer.requestId }
  }

  async status(asker: SaveAsker, requestId: string): Promise<YoutubeSaveStatus> {
    if (!(await this.deps.enabled())) return { ok: false, reason: 'not-offered' }
    if (!(await this.deps.gate.mayAsk(asker))) return { ok: false, reason: 'not-allowed' }
    const unknown: MediaLinkSaveStatus = {
      state: 'unknown',
      percent: null,
      path: null,
      detail: null,
    }
    if (this.askedBy.get(requestId) !== asker.userId) return { ok: true, status: unknown }
    try {
      const status = await this.deps.saver.status(requestId)
      // A path on the server and the provider's free words are the administrator's to read.
      return {
        ok: true,
        status: asker.isAdmin ? status : { ...status, path: null, detail: null },
      }
    } catch {
      return { ok: false, reason: 'provider-unavailable' }
    }
  }
}
