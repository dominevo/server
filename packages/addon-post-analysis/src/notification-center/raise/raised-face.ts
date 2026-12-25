/**
 * The face of the app behind a raised notification (planning#1607), for the phone it is sent to
 * directly. It is decoration: a send waits a moment for the first read and no more, a read that
 * fails or is late means no face, and what was read is served again while it is read anew.
 */
import { errMsg, type IScopedLogger, type NotificationFace } from '@dominevo/types'
import type { NcOutboxRaise } from './raise-row.js'

/** The longest a notification waits for a face nobody read yet. */
export const RAISED_FACE_WAIT_MS = 500
/** After this a face is read again, behind the send that asked. */
export const RAISED_FACE_FRESH_MS = 10 * 60_000

export interface NcRaisedFacesDeps {
  readonly logger: IScopedLogger
  /** `apps.faceOf`, in the hub's language. */
  readonly read: (addonId: string, appId: string | undefined) => Promise<NotificationFace | null>
  /** The hub's language: a face read in another one is not served. */
  readonly language: () => string
  readonly now?: () => number
  readonly waitMs?: number
}

interface KnownFace {
  readonly face: NotificationFace | null
  readonly readAt: number
}

export type RaisedFaceSubject = Pick<NcOutboxRaise, 'addonId' | 'open'>

export class NcRaisedFaces {
  private readonly known = new Map<string, KnownFace>()
  private readonly reading = new Map<string, Promise<void>>()

  constructor(private readonly deps: NcRaisedFacesDeps) {}

  /** Read the face ahead of the send. */
  warm(raise: RaisedFaceSubject): void {
    void this.refresh(raise)
  }

  async faceOf(raise: RaisedFaceSubject): Promise<NotificationFace | undefined> {
    const key = this.keyOf(raise)
    const reading = this.refresh(raise)
    if (!this.known.has(key)) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, this.deps.waitMs ?? RAISED_FACE_WAIT_MS)
      })
      await Promise.race([reading, late])
      clearTimeout(timer)
    }
    return this.known.get(key)?.face ?? undefined
  }

  private appOf({ open }: RaisedFaceSubject): string | undefined {
    return open !== undefined && 'app' in open ? open.app : undefined
  }

  private keyOf(raise: RaisedFaceSubject): string {
    return [this.deps.language(), raise.addonId, this.appOf(raise) ?? ''].join('\u0000')
  }

  /** One read at a time per face, and none while the known one is fresh. Never rejects. */
  private refresh(raise: RaisedFaceSubject): Promise<void> {
    const key = this.keyOf(raise)
    const now = this.deps.now ?? Date.now
    const known = this.known.get(key)
    if (known !== undefined && now() - known.readAt < RAISED_FACE_FRESH_MS) return Promise.resolve()
    const running = this.reading.get(key)
    if (running !== undefined) return running
    const read = this.readInto(key, raise, now).finally(() => this.reading.delete(key))
    this.reading.set(key, read)
    return read
  }

  private async readInto(key: string, raise: RaisedFaceSubject, now: () => number): Promise<void> {
    try {
      const face = await this.deps.read(raise.addonId, this.appOf(raise))
      this.known.set(key, { face, readAt: now() })
    } catch (err) {
      // The face read before, if any, stays: a failed read changes nothing.
      this.deps.logger.warn('the face of an app could not be read', {
        meta: { addonId: raise.addonId, error: errMsg(err) },
      })
    }
  }
}
