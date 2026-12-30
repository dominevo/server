/** The browser's microphone: asked for in the touch, and nothing of it stays. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CAPTURE_ADDRESS } from '../capture-worklet'
import { type MicrophoneEvents, openBrowserMicrophone } from '../microphone'

class FakeTrack extends EventTarget {
  isStopped = false
  stop(): void {
    this.isStopped = true
  }
}

class FakeNode {
  readonly to: unknown[] = []
  isConnected = false
  readonly port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    isClosed: false,
    close(): void {
      this.isClosed = true
    },
  }
  connect(node: unknown): void {
    this.to.push(node)
    this.isConnected = true
  }
  disconnect(): void {
    this.isConnected = false
  }
}

let track: FakeTrack
let contexts: FakeContext[]
let captures: FakeNode[]
let given: { resolve: () => void; reject: (error: Error) => void }
let loaded: { resolve: () => void; reject: (error: Error) => void }
let asked: unknown[]
let events: { [Name in keyof MicrophoneEvents]: ReturnType<typeof vi.fn> }

class FakeContext {
  state = 'suspended'
  sampleRate = 44_100
  readonly destination = {}
  readonly source = new FakeNode()
  readonly addresses: string[] = []
  readonly audioWorklet = {
    addModule: (address: string) => {
      this.addresses.push(address)
      return new Promise<void>((resolve, reject) => {
        loaded = { resolve, reject }
      })
    },
  }
  constructor() {
    contexts.push(this)
  }
  async resume(): Promise<void> {
    this.state = 'running'
  }
  async close(): Promise<void> {
    this.state = 'closed'
  }
  createMediaStreamSource(): FakeNode {
    return this.source
  }
}

const settled = () => new Promise<void>((done) => setTimeout(done, 0))

beforeEach(() => {
  track = new FakeTrack()
  contexts = []
  captures = []
  asked = []
  events = { opened: vi.fn(), samples: vi.fn(), failed: vi.fn() }
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const getUserMedia = (constraints: unknown) => {
    asked.push(constraints)
    return new Promise((resolve, reject) => {
      given = { resolve: () => resolve(stream), reject }
    })
  }
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal(
    'AudioWorkletNode',
    class extends FakeNode {
      constructor() {
        super()
        captures.push(this)
      }
    },
  )
})
afterEach(() => void vi.unstubAllGlobals())

it('asks in the call itself, for a voice without the sound the page plays', () => {
  openBrowserMicrophone(events)
  expect(asked).toEqual([
    {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      video: false,
    },
  ])
  expect(contexts[0]).toMatchObject({ state: 'running', addresses: [CAPTURE_ADDRESS] })
  expect(CAPTURE_ADDRESS.startsWith('data:text/javascript')).toBe(true)
})

it('hands on its samples with their rate, and gives all of it back', async () => {
  const microphone = openBrowserMicrophone(events)
  loaded.resolve()
  given.resolve()
  await settled()
  expect(events.opened).toHaveBeenCalledTimes(1)
  const [context, capture] = [contexts[0], captures[0]]
  // A graph that leads nowhere is not run.
  expect(context?.source.to).toEqual([capture])
  expect(capture?.to).toEqual([context?.destination])
  const samples = new Float32Array(441)
  capture?.port.onmessage?.({ data: samples })
  expect(events.samples).toHaveBeenCalledWith(samples, 44_100)
  microphone.close()
  expect(track.isStopped).toBe(true)
  expect(context).toMatchObject({ state: 'closed', source: { isConnected: false } })
  expect(capture).toMatchObject({ isConnected: false, port: { isClosed: true, onmessage: null } })
  microphone.close()
  expect(events.failed).not.toHaveBeenCalled()
})

it.each([
  'before',
  'after',
])('let go %s the person said yes: it is given back all the same', async (when) => {
  const microphone = openBrowserMicrophone(events)
  if (when === 'before') microphone.close()
  given.resolve()
  await settled()
  if (when === 'after') microphone.close()
  loaded.resolve()
  await settled()
  expect(track.isStopped).toBe(true)
  expect(contexts[0]?.state).toBe('closed')
  expect(captures).toEqual([])
  expect(events.opened).not.toHaveBeenCalled()
  expect(events.failed).not.toHaveBeenCalled()
})

it.each([
  ['NotAllowedError', 'microphone-denied'],
  ['NotFoundError', 'no-microphone'],
  ['NotReadableError', 'microphone-busy'],
  ['AbortError', 'microphone-busy'],
  ['TypeError', 'microphone-failed'],
])('%s is %s', async (name, reason) => {
  openBrowserMicrophone(events)
  given.reject(Object.assign(new Error('no'), { name }))
  await settled()
  expect(events.failed).toHaveBeenCalledTimes(1)
  expect(events.failed).toHaveBeenCalledWith(reason, name)
  expect(contexts[0]?.state).toBe('closed')
})

it('a module that does not load gives the microphone back', async () => {
  openBrowserMicrophone(events)
  given.resolve()
  await settled()
  // What a browser says of a module; of a microphone it means that another application has it.
  loaded.reject(new DOMException('Unable to load a worklet module.', 'AbortError'))
  await settled()
  expect(track.isStopped).toBe(true)
  expect(events.failed).toHaveBeenCalledTimes(1)
  expect(events.failed).toHaveBeenCalledWith('microphone-failed', 'AbortError')
})

it('tells when the system takes it away', async () => {
  openBrowserMicrophone(events)
  loaded.resolve()
  given.resolve()
  await settled()
  track.dispatchEvent(new Event('ended'))
  expect(events.failed).toHaveBeenCalledTimes(1)
  expect(contexts[0]?.state).toBe('closed')
})
