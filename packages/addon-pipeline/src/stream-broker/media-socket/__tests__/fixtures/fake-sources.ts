import type { EgressTranscodeRequest, ProfileSlot } from '@dominevo/types'
import { egressTranscodeSharingKey } from '@dominevo/types/node'
import { vi } from 'vitest'
import { FakeSounds } from '../../../camera-sound/__tests__/fixtures/fake-sounds.js'
import { viewEncodeProfile } from '../../../encode-profile-resolver.js'
import { codecStringOf } from '../../../media-session/codec-string.js'
import type { AttachableBroker } from '../../../stream-broker/gop-attach/attachable-broker.js'
import type {
  GopAttachHandlers,
  GopAttachPhase,
} from '../../../stream-broker/gop-attach/gop-attachment.js'
import type { GopVideoCodec } from '../../../stream-broker/gop-attach/picture-head.js'
import type { ReducedStart, ViewConversions } from '../../../stream-broker/view-conversions.js'
import type { MediaLiveSources } from '../../live-sources.js'

export const DEVICE = 7

/** A sequence set that says this profile, constraints and level. */
export const h264Set = (profileLevelId: string): Buffer =>
  Buffer.from(`67${profileLevelId}95a0`, 'hex')
export const H265_SET = Buffer.from('4201010160000003009000000300000300789a', 'hex')

export interface Stream {
  readonly codec: GopVideoCodec
  readonly set: Buffer
}
export const h264 = (profileLevelId: string): Stream => ({
  codec: 'h264',
  set: h264Set(profileLevelId),
})
export const H265: Stream = { codec: 'h265', set: H265_SET }
export const stringOf = ({ codec, set }: Stream): string => codecStringOf(codec, set) ?? 'none'

const START_CODE = Buffer.from([0, 0, 0, 1])

/** A broker that holds a GOP of this stream, or is dialled by its first consumer and says nothing. */
export class FakeBroker implements AttachableBroker {
  /** Who is attached now, by the kind they gave. */
  readonly attached: string[] = []
  /** Everyone who ever attached to be shown a picture. */
  viewers = 0
  private readonly waiting = new Set<GopAttachHandlers>()
  private readonly ends = new Set<() => void>()

  constructor(
    readonly stream: Stream,
    private warm = true,
  ) {}

  /** The source of a cold one delivers its first keyframe. */
  arrives(): void {
    this.warm = true
    for (const handlers of [...this.waiting]) this.deliver(handlers)
    this.waiting.clear()
  }

  /** The broker ends: whoever is attached is told. */
  stops(): void {
    for (const told of [...this.ends]) told()
  }

  getStats(): { readonly codec?: string } {
    return this.warm ? { codec: this.stream.codec } : {}
  }

  onSdpParameterSets(): () => void {
    return () => {}
  }

  attachFromCurrentGop: AttachableBroker['attachFromCurrentGop'] = (handlers, { kind }) => {
    if (kind !== 'warmup') this.viewers += 1
    this.attached.push(kind)
    let phase: GopAttachPhase = 'live'
    const handle = {
      get phase() {
        return phase
      },
      close: () => {
        if (phase === 'closed') return
        phase = 'closed'
        this.waiting.delete(handlers)
        this.ends.delete(ends)
        this.attached.splice(this.attached.indexOf(kind), 1)
      },
    }
    const ends = (): void => {
      handle.close()
      handlers.onClosed?.('the broker stopped')
    }
    this.ends.add(ends)
    if (this.warm) this.deliver(handlers)
    else this.waiting.add(handlers)
    return handle
  }

  private deliver(handlers: GopAttachHandlers): void {
    const handle = { phase: 'live', close: () => {} } as const
    const { codec, set } = this.stream
    const slice = codec === 'h264' ? Buffer.from([0x65, 0x88]) : Buffer.from([0x26, 0x01, 0xaf])
    const pps = codec === 'h264' ? Buffer.from([0x68, 0xce]) : Buffer.from([0x44, 0x01, 0xc1])
    const data = Buffer.concat([set, pps, slice].flatMap((nal) => [START_CODE, nal]))
    const start = {
      run: 1,
      source: 'current-gop',
      codec,
      reordering: 'none',
      reorderingBasis: 'pictures',
      parameterSets: 'in-band',
    } as const
    handlers.onStart(start, handle)
    handlers.onUnit({ data, keyframe: true, mediaMs: 0, burst: true }, handle)
    handlers.onAttached?.({
      ...start,
      ...{ requestedMs: 0, burstUnits: 1, burstBytes: data.byteLength, burstMs: 0 },
      ...{ waitedMs: 0, drainMs: 0, skippedUnits: 0 },
    })
  }
}

interface Child {
  readonly promise: Promise<FakeBroker>
  readonly resolve: (broker: FakeBroker) => void
  readonly reject: (err: Error) => void
}

function newChild(): Child {
  let resolve: Child['resolve'] = () => {}
  let reject: Child['reject'] = () => {}
  const promise = new Promise<FakeBroker>((done, failed) => {
    resolve = done
    reject = failed
  })
  return { promise, resolve, reject }
}

/** Conversions that start when the spec says so, shared by equal requests as the real ones are. */
export class FakeConversions implements ViewConversions {
  brakeOn = false
  /** What each child was asked for, once per child. */
  readonly started: EgressTranscodeRequest[] = []
  readonly reduced: ReducedStart[] = []
  /** References held now. */
  held = 0
  output: Stream = h264('42c033')
  private readonly children = new Map<string, Child>()
  private readonly ready = new Set<string>()
  private readonly waiting = new Set<(full: boolean) => void>()

  open: ViewConversions['open'] = async (request) => {
    const key = egressTranscodeSharingKey(request)
    const child = this.children.get(key) ?? newChild()
    if (!this.children.has(key)) this.started.push(request)
    this.children.set(key, child)
    const broker = await child.promise
    this.held += 1
    let released = false
    const release = (): void => {
      if (!released) this.held -= 1
      released = true
    }
    return { broker, release }
  }

  /** The children that start give pictures. */
  arrive(): FakeBroker {
    const broker = new FakeBroker(this.output)
    for (const [key, child] of this.children) {
      if (!this.ready.has(key)) child.resolve(broker)
      this.ready.add(key)
    }
    return broker
  }

  fail(): void {
    for (const child of this.children.values()) child.reject(new Error('no first packet'))
    this.children.clear()
  }

  isRunning(request: EgressTranscodeRequest): boolean {
    return this.ready.has(egressTranscodeSharingKey(request))
  }

  startsReduced(request: EgressTranscodeRequest): boolean {
    return this.brakeOn && !this.children.has(egressTranscodeSharingKey(request))
  }

  startedReduced(_request: EgressTranscodeRequest, instead: ReducedStart): void {
    this.reduced.push(instead)
  }

  untilFull(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    if (!this.brakeOn) return Promise.resolve(true)
    return new Promise((resolve) => {
      this.waiting.add(resolve)
      signal.addEventListener('abort', () => resolve(false))
    })
  }

  brakeGoesOff(): void {
    this.brakeOn = false
    for (const told of this.waiting) told(true)
  }

  acquire: ViewConversions['acquire'] = () => Promise.reject(new Error('not used here'))
  release: ViewConversions['release'] = () => Promise.reject(new Error('not used here'))
  brokerOf(_brokerId: string): AttachableBroker | undefined {
    return undefined
  }
}

export type Streams = Readonly<Partial<Record<ProfileSlot['profile'], FakeBroker>>>

export interface FakeSources extends MediaLiveSources {
  readonly conversions: FakeConversions
  readonly sounds: FakeSounds
}

/** A camera with these streams; the size of each is known. */
export function fakeSources(
  streams: Streams,
  over: Partial<Omit<MediaLiveSources, 'conversions' | 'sounds'>> = {},
): FakeSources {
  const slots = (['high', 'mid', 'low'] as const).map((profile) => ({
    deviceId: DEVICE,
    profile,
    sourceCamStreamId: streams[profile] === undefined ? null : `cam-${profile}`,
    brokerId: `${DEVICE}/cam-${profile}`,
    status: 'streaming' as const,
  }))
  const byId = new Map(Object.entries(streams).map(([profile, b]) => [`cam-${profile}`, b]))
  return {
    slots: vi.fn<MediaLiveSources['slots']>(async () => slots),
    admit: vi.fn<MediaLiveSources['admit']>(async () => ({ admit: true })),
    broker: vi.fn<MediaLiveSources['broker']>(async (_deviceId, id) => byId.get(id) ?? null),
    releaseUnused: vi.fn<MediaLiveSources['releaseUnused']>(async () => {}),
    viewProfile: () =>
      viewEncodeProfile({
        video: { codec: 'h265', width: 3840, height: 2160 },
        audio: 'passthrough',
      }),
    rungKbps: () => null,
    conversions: new FakeConversions(),
    sounds: new FakeSounds(),
    ...over,
  }
}
