import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { AudioChild, AudioChildSpawn } from '../../../aac/aac-encoder-child.js'
import { adtsFrame } from '../../../watch-audio/__tests__/adts-fixture.js'

/** An encoder that puts out what a spec says. */
export class FakeEncoder extends EventEmitter implements AudioChild {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly written: Buffer[] = []
  readonly stdin = {
    write: (chunk: Buffer): boolean => {
      this.written.push(chunk)
      return true
    },
    end: (): void => undefined,
    on: (): void => undefined,
    once: (): void => undefined,
  }
  killed = false

  constructor(readonly args: readonly string[]) {
    super()
  }

  kill(): boolean {
    this.killed = true
    return true
  }

  puts(frames: number): void {
    // Told at once, not at the next turn of the event loop.
    for (let n = 0; n < frames; n += 1) this.stdout.emit('data', adtsFrame())
  }

  dies(): void {
    this.emit('exit', 1, null)
  }
}

export interface FakeEncoders {
  readonly spawn: AudioChildSpawn
  readonly made: readonly FakeEncoder[]
  readonly alive: readonly FakeEncoder[]
}

export function fakeEncoders(): FakeEncoders {
  const made: FakeEncoder[] = []
  return {
    made,
    get alive() {
      return made.filter(({ killed }) => !killed)
    },
    spawn: (_binary, args) => {
      const child = new FakeEncoder(args)
      made.push(child)
      return child
    },
  }
}
