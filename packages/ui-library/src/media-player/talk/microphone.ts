/** The microphone of a talk: the browser's, or one the page has. */
import { CAPTURE_ADDRESS, CAPTURE_NAME } from './capture-worklet'

export type MicrophoneTrouble =
  /** The person, or the system for them, said no. */
  | 'microphone-denied'
  | 'no-microphone'
  /** Another application has it. */
  | 'microphone-busy'
  | 'microphone-failed'

export interface MicrophoneEvents {
  /** It listens from now on. Once, before the first samples. */
  opened(): void
  /** One channel, -1 to 1, in the order it was spoken and as soon as it was. Read in the call. */
  samples(samples: Float32Array, sampleRate: number): void
  /** It could not be opened, or stopped by itself. Nothing follows. `detail` is for the log. */
  failed(reason: MicrophoneTrouble, detail: string | null): void
}

export interface Microphone {
  /** Gives it back at once, also while it is being opened. Nothing is told after it. */
  close(): void
}

/** Called inside the touch of the person. */
export type OpenMicrophone = (events: MicrophoneEvents) => Microphone

/** What a person says, without what the page plays: the sound of the camera would go back to it. */
const ASKED: MediaStreamConstraints = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  },
  video: false,
}

/** A page that is not secure has neither. */
export const hasBrowserMicrophone = (): boolean =>
  typeof navigator !== 'undefined' &&
  typeof navigator.mediaDevices?.getUserMedia === 'function' &&
  typeof AudioWorkletNode !== 'undefined'

const nameOf = (error: unknown): string | null =>
  error instanceof Error || error instanceof DOMException ? error.name : null

function troubleOf(name: string | null): MicrophoneTrouble {
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'microphone-denied'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'no-microphone'
    case 'NotReadableError':
    case 'AbortError':
      return 'microphone-busy'
    default:
      return 'microphone-failed'
  }
}

const release = (stream: MediaStream): void => {
  for (const track of stream.getTracks()) track.stop()
}

class BrowserMicrophone implements Microphone {
  private context: AudioContext | null = null
  private stream: MediaStream | null = null
  private nodes: readonly AudioNode[] = []
  private port: MessagePort | null = null
  private isClosed = false

  constructor(private readonly events: MicrophoneEvents) {}

  open(): void {
    try {
      const context = new AudioContext({ latencyHint: 'interactive' })
      this.context = context
      this.runs(context)
      const module = context.audioWorklet.addModule(CAPTURE_ADDRESS)
      // Its `AbortError` is not the one of a microphone.
      module.catch((error: unknown) => this.fails(error, 'microphone-failed'))
      const stream = navigator.mediaDevices.getUserMedia(ASKED).then((given) => this.holds(given))
      Promise.all([stream, module]).then(
        ([given]) => this.listens(context, given),
        (error: unknown) => this.fails(error),
      )
    } catch (error) {
      this.fails(error)
    }
  }

  close(): void {
    if (this.isClosed) return
    this.isClosed = true
    const { context, stream, nodes, port } = this
    if (stream !== null) release(stream)
    if (port !== null) port.onmessage = null
    port?.close()
    for (const node of nodes) node.disconnect()
    // One that is closed already says so, and is what was wanted.
    context?.close().catch(() => undefined)
    this.context = null
    this.stream = null
    this.nodes = []
    this.port = null
  }

  /** The person may have let go while they were asked. */
  private holds(stream: MediaStream): MediaStream {
    if (this.isClosed) release(stream)
    else this.stream = stream
    return stream
  }

  private listens(context: AudioContext, stream: MediaStream): void {
    if (this.isClosed) return
    try {
      const source = context.createMediaStreamSource(stream)
      const capture = new AudioWorkletNode(context, CAPTURE_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit',
      })
      this.nodes = [source, capture]
      this.port = capture.port
      const { sampleRate } = context
      capture.port.onmessage = ({ data }: MessageEvent<unknown>): void => {
        if (!this.isClosed && data instanceof Float32Array) this.events.samples(data, sampleRate)
      }
      source.connect(capture)
      // Nothing comes out of it, but a graph that leads nowhere is not run.
      capture.connect(context.destination)
      for (const track of stream.getAudioTracks()) {
        track.addEventListener('ended', () => this.fails(null), { once: true })
      }
      this.runs(context)
      this.events.opened()
    } catch (error) {
      this.fails(error)
    }
  }

  /** Allowed by the touch, or by the microphone the person gave. */
  private runs(context: AudioContext): void {
    if (context.state !== 'running') context.resume().catch(() => undefined)
  }

  private fails(error: unknown, trouble = troubleOf(nameOf(error))): void {
    if (this.isClosed) return
    this.close()
    this.events.failed(trouble, nameOf(error))
  }
}

export const openBrowserMicrophone: OpenMicrophone = (events) => {
  const microphone = new BrowserMicrophone(events)
  microphone.open()
  return microphone
}
