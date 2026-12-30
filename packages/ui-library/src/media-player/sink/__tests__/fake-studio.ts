/**
 * An audio context whose tracks can be looked into: which frame is in them at each moment, how far into it,
 * and how loud. It decodes as browsers do: some leave out two frames and a little at the beginning, others
 * take no fewer than three.
 */
import type {
  SoundBuffer,
  SoundContext,
  SoundGain,
  SoundNode,
  SoundPiece,
  SoundStillness,
} from '../sound-context'

const HEADER = 7
const FRAME = 1024
const RATES = [96, 88.2, 64, 48, 44.1, 32, 24, 22.05, 16, 12, 11.025, 8, 7.35] as const

interface Level {
  readonly at: number
  readonly value: number
  readonly isRamp: boolean
}

export interface Heard {
  /** The last byte of the frame. */
  readonly mark: number
  readonly intoMs: number
  readonly gain: number
}

class FakeNode implements SoundNode {
  readonly to = new Set<SoundNode>()
  connect(to: SoundNode): void {
    this.to.add(to)
  }
  /** As in a browser, it is an error to cut an edge that is not there. */
  disconnect(to?: SoundNode): void {
    if (to === undefined) return this.to.clear()
    if (!this.to.delete(to)) throw new DOMException('not connected', 'InvalidAccessError')
  }
}

class FakeGain extends FakeNode implements SoundGain {
  private levels: readonly Level[] = []
  readonly gain = {
    setValueAtTime: (value: number, at: number): void => this.adds({ at, value, isRamp: false }),
    linearRampToValueAtTime: (value: number, at: number): void =>
      this.adds({ at, value, isRamp: true }),
  }
  at(when: number): number {
    const before = this.levels.findLast(({ at }) => at <= when)
    const next = this.levels.find(({ at }) => at > when)
    const value = before?.value ?? 1
    if (next?.isRamp !== true || before === undefined) return value
    return value + ((next.value - value) * (when - before.at)) / (next.at - before.at)
  }
  private adds(level: Level): void {
    this.levels = [...this.levels, level].sort((a, b) => a.at - b.at)
  }
}

interface FakeBuffer extends SoundBuffer {
  readonly marks: readonly number[]
  readonly frameS: number
  readonly leftOutS: number
}

class FakePiece extends FakeNode implements SoundPiece {
  buffer: SoundBuffer | null = null
  from = Infinity
  to_ = Infinity
  offset = 0
  isTold = false
  readonly listeners: (() => void)[] = []
  start(at: number, offset: number, duration: number): void {
    if (offset < 0 || this.buffer === null) throw new Error('nothing to start')
    this.from = at
    this.offset = offset
    this.to_ = at + duration
  }
  stop(at: number): void {
    this.to_ = Math.min(this.to_, at)
  }
  addEventListener(_: 'ended', listener: () => void): void {
    this.listeners.push(listener)
  }
}

export class FakeStudio implements SoundContext {
  state: string
  currentTime = 0
  readonly sampleRate = 48_000
  /** `false`: it waits for a touch. */
  mayRun: boolean
  /** The browser cannot read what it is given. */
  isBroken = false
  decodes = 0
  /** One more is never answered: a loop without end would hang the test. */
  decodesMax: number = Infinity
  resumes = 0
  readonly outlets: { readonly node: SoundNode; readonly track: MediaStreamTrack }[] = []
  private readonly buffers = new WeakMap<SoundBuffer, FakeBuffer>()
  private nodes: readonly FakeNode[] = []
  private pieces: readonly FakePiece[] = []
  private listeners: readonly (() => void)[] = []

  constructor({ mayRun = true, leavesOut = 0 }: { mayRun?: boolean; leavesOut?: number } = {}) {
    this.mayRun = mayRun
    this.leavesOut = leavesOut
    this.state = mayRun ? 'running' : 'suspended'
  }

  /** Samples of its own rate. */
  private readonly leavesOut: number

  passes(ms: number): void {
    if (this.state !== 'running') return
    this.currentTime += ms / 1000
    for (const piece of this.pieces) {
      if (piece.isTold || piece.to_ > this.currentTime) continue
      piece.isTold = true
      for (const listener of piece.listeners) listener()
    }
  }

  is(state: string): void {
    this.state = state
    for (const listener of this.listeners) listener()
  }

  /** From one node to another, all there are: what is not cut stays for as long as the context. */
  get edges(): number {
    return this.nodes.reduce((sum, { to }) => sum + to.size, 0)
  }

  /** Something is connected to the track, be it silent. */
  isConnected(track: MediaStreamTrack): boolean {
    const outlet = this.outlets.find((one) => one.track === track)
    return outlet !== undefined && this.nodes.some(({ to }) => to.has(outlet.node))
  }

  private adds<Node extends FakeNode>(node: Node): Node {
    this.nodes = [...this.nodes, node]
    return node
  }

  /** What is in the tracks at that moment: now, or of what is placed already. */
  heardAt(when: number): readonly Heard[] {
    return this.pieces.flatMap((piece) => {
      const buffer = piece.buffer === null ? undefined : this.buffers.get(piece.buffer)
      if (buffer === undefined || when < piece.from || when >= piece.to_) return []
      const at = piece.offset + when - piece.from + buffer.leftOutS
      const mark = buffer.marks[Math.floor(at / buffer.frameS)]
      const gain = this.gainOf(piece, when)
      if (mark === undefined || gain === 0) return []
      return [{ mark, intoMs: (at % buffer.frameS) * 1000, gain }]
    })
  }

  private gainOf(piece: FakePiece, when: number): number {
    let gain = 1
    let node: SoundNode | undefined = [...piece.to][0]
    while (node instanceof FakeGain) {
      gain *= node.at(when)
      node = [...node.to][0]
    }
    return this.outlets.some((outlet) => outlet.node === node) ? gain : 0
  }

  decodeAudioData(data: ArrayBuffer): Promise<SoundBuffer> {
    this.decodes += 1
    if (this.decodes > this.decodesMax) return new Promise(() => undefined)
    const bytes = new Uint8Array(data)
    const marks: number[] = []
    let rate = 0
    for (let at = 0; at < bytes.length; ) {
      if (bytes[at] !== 0xff || bytes[at + 1] !== 0xf1) throw new Error('out of step')
      const [, , third = 0, fourth = 0, fifth = 0, sixth = 0] = bytes.subarray(at)
      const length = ((fourth & 3) << 11) | (fifth << 3) | (sixth >> 5)
      rate = (RATES[(third >> 2) & 15] ?? 0) * 1000
      if (length <= HEADER) throw new Error('an empty frame')
      marks.push(bytes[at + length - 1] ?? 0)
      at += length
    }
    if (this.isBroken || marks.length < 3) {
      return Promise.reject(new DOMException('no', 'EncodingError'))
    }
    const frameS = FRAME / rate
    const leftOutS = this.leavesOut / rate
    const buffer = { duration: marks.length * frameS - leftOutS, marks, frameS, leftOutS }
    this.buffers.set(buffer, buffer)
    return Promise.resolve(buffer)
  }

  createGain(): SoundGain {
    return this.adds(new FakeGain())
  }

  createBufferSource(): SoundPiece {
    const piece = this.adds(new FakePiece())
    this.pieces = [...this.pieces, piece]
    return piece
  }

  /** Something goes into the tracks, be it silence. */
  isFed = false
  createConstantSource(): SoundStillness {
    const feeds = (isFed: boolean): void => void (this.isFed = isFed)
    const offset = new FakeGain().gain
    const node = Object.assign(new FakeNode(), {
      ...{ offset, start: () => feeds(true), stop: () => feeds(false) },
    })
    return this.adds(node)
  }

  createMediaStreamDestination(): SoundNode & {
    readonly stream: Pick<MediaStream, 'getAudioTracks'>
  } {
    const track = fakeTrack()
    const node = Object.assign(new FakeNode(), { stream: { getAudioTracks: () => [track] } })
    this.outlets.push({ node, track })
    return node
  }

  resume(): Promise<void> {
    this.resumes += 1
    if (!this.mayRun) return new Promise(() => undefined)
    if (this.state !== 'running') this.is('running')
    return Promise.resolve()
  }

  close(): Promise<void> {
    this.is('closed')
    return Promise.resolve()
  }

  addEventListener(_: 'statechange', listener: () => void): void {
    this.listeners = [...this.listeners, listener]
  }
}

function fakeTrack(): MediaStreamTrack {
  const live: MediaStreamTrackState = 'live'
  const track = Object.assign(new EventTarget(), {
    contentHint: '',
    enabled: true,
    id: 'sound',
    kind: 'audio',
    label: '',
    muted: false,
    onended: null,
    onmute: null,
    onunmute: null,
    readyState: live,
    applyConstraints: () => Promise.resolve(),
    clone: () => fakeTrack(),
    getCapabilities: () => ({}),
    getConstraints: () => ({}),
    getSettings: () => ({}),
    stop: () => ends(),
  })
  function ends(): void {
    Object.defineProperty(track, 'readyState', { value: 'ended' })
  }
  return track
}
