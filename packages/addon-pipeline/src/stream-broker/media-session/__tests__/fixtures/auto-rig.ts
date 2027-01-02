import type { QualityStep, QualitySteps, StepOpening } from '../../live-source.js'
import type { RecordedViewer } from '../../recorded-source.js'
import type { PathShape } from './carrier-models.js'
import type { FakeClock } from './fake-clock.js'
import { CAMERA_KBPS, type Served, shapeOf, TIERS } from './quality-camera.js'
import { type CarrierName, OPENED, openLive, SessionRig } from './session-rig.js'
import { type CameraShape, SyntheticCamera } from './synthetic-camera.js'
import type { SyntheticSound } from './synthetic-sound.js'

export const DEVICE = 104
const servedOf = (step: QualityStep) =>
  step === 'smallest'
    ? ({ served: 'low', codecPath: 'converted', reduced: 'link-slow' } as const)
    : ({ served: step, codecPath: 'as-is', reduced: null } as const)

/** The steps of a camera, as the opener gives them, and what was asked of them. */
export class FakeSteps implements QualitySteps {
  readonly start = 'low'
  readonly asked: QualityStep[] = []
  readonly attached: SyntheticCamera[] = []
  released = 0
  /** How many pictures of its GOP a stream has when it is attached. */
  held = 20
  kbpsOf: (step: QualityStep) => number | null = (step) => CAMERA_KBPS[step]
  shapeOf: (step: QualityStep) => CameraShape = (step) => shapeOf(CAMERA_KBPS[step])
  /** Instead of the pictures of a step. */
  answer: (step: QualityStep) => Extract<StepOpening, { ok: false }> | null = () => null
  onAnswered: () => void = () => {}
  /** The source of this step neither comes nor fails. */
  silent: QualityStep | null = null
  /** This step is answered when {@link arrives} is called. */
  late: QualityStep | null = null
  arrives: () => void = () => {}
  /** The pictures of this step cannot be attached. */
  broken: QualityStep | null = null
  private readonly brakeWaits = new Set<(isOver: boolean) => void>()

  constructor(
    private readonly clock: () => FakeClock,
    readonly tiers: QualitySteps['tiers'] = TIERS,
  ) {}

  kbps(step: QualityStep): number | null {
    return this.kbpsOf(step)
  }

  open(step: QualityStep): Promise<StepOpening> {
    this.asked.push(step)
    if (step === this.silent) return new Promise(() => {})
    if (step === this.late) {
      return new Promise((resolve) => {
        this.arrives = () => resolve(this.answer(step) ?? this.picturesOf(step))
      })
    }
    return Promise.resolve(this.answer(step) ?? this.picturesOf(step))
  }

  answered(): void {
    this.onAnswered()
  }

  untilNotBusy(signal: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      this.brakeWaits.add(resolve)
      signal.addEventListener('abort', () => {
        this.brakeWaits.delete(resolve)
        resolve(false)
      })
    })
  }

  /** Who waits for the brake now. */
  get brakeWaiting(): number {
    return this.brakeWaits.size
  }

  brakeGoesOff(): void {
    for (const told of this.brakeWaits) told(true)
    this.brakeWaits.clear()
  }

  picturesOf(step: QualityStep): Extract<StepOpening, { ok: true }> {
    const attach: Extract<StepOpening, { ok: true }>['pictures']['attach'] = (handlers) => {
      if (step === this.broken) throw new Error('no such broker')
      const camera = new SyntheticCamera(this.clock(), this.shapeOf(step), this.held)
      this.attached.push(camera)
      return camera.attach(handlers)
    }
    const release = (): void => {
      this.released += 1
    }
    return { ok: true, served: servedOf(step), pictures: { attach, release } }
  }

  /** Sources that are open now. */
  get openSources(): number {
    return this.attached.filter(({ closed }) => !closed).length
  }
}

export interface AutoRun {
  readonly rig: SessionRig
  /** The steps of the first stream. */
  readonly steps: FakeSteps
  /** What the page was told is on the wire, and when. */
  readonly served: (stream?: number) => readonly Served[]
  /** Opens one more view of another camera. */
  readonly openAnother: (stream: number) => FakeSteps
}

/** A page that opened one camera with `auto`, over a modelled carrier. */
export function autoRig(
  carrier: CarrierName,
  path: PathShape,
  prepare: (steps: FakeSteps) => void = () => {},
  /** The sound of the first camera: it is asked for with the stream. */
  sound?: (clock: FakeClock) => SyntheticSound,
  /** Recordings beside the live pictures. Absent: the hub has none. */
  recorded?: () => RecordedViewer,
): AutoRun {
  const all = new Map<number, FakeSteps>()
  const times = new Map<number, Served[]>()
  const rig: SessionRig = new SessionRig(carrier, path, {
    ...(recorded === undefined ? {} : { recorded }),
    opener: {
      open: ({ stream }) => {
        const steps = all.get(stream)
        if (steps === undefined) throw new Error(`stream ${stream} has no steps`)
        const { pictures } = steps.picturesOf('low')
        const opened = { ...OPENED, profiles: [...steps.tiers] }
        const heard = rig.sounds.get(DEVICE + stream - 1)
        const withSound = heard === undefined ? {} : { sound: heard }
        return Promise.resolve({ ok: true, opened, ...pictures, ...withSound, auto: steps })
      },
    },
  })
  const receive = rig.carrier.onArrived
  rig.carrier.onArrived = (message) => {
    const before = rig.said('profile').length
    receive(message)
    const profile = rig.said('profile').at(before)
    const step = profile?.auto?.step
    if (profile === undefined || step === undefined || step === 'other') return
    times.get(profile.stream)?.push({ at: rig.clock.now(), step })
  }
  const openAnother = (stream: number): FakeSteps => {
    const steps = new FakeSteps(() => rig.clock)
    if (stream === 1) prepare(steps)
    all.set(stream, steps)
    times.set(stream, [{ at: rig.clock.now(), step: 'low' }])
    const camera = DEVICE + stream - 1
    const audio = rig.sounds.has(camera)
    rig.page.say({ ...openLive(stream, camera), profile: 'auto', audio })
    return steps
  }
  if (sound !== undefined) rig.sounds.set(DEVICE, sound(rig.clock))
  const steps = openAnother(1)
  return { rig, steps, served: (stream = 1) => times.get(stream) ?? [], openAnother }
}
