/** The media source of this browser, and what its decoder says of a codec. */
import { videoMimeOf } from '../fmp4'

export interface MediaSourceClass {
  new (): MediaSource
  isTypeSupported(type: string): boolean
}

export interface MediaSourceChoice {
  readonly api: 'managed' | 'plain'
  readonly create: () => MediaSource
  readonly canPlay: (mime: string) => boolean
}

function isMediaSourceClass(value: unknown): value is MediaSourceClass {
  return typeof value === 'function' && 'isTypeSupported' in value
}

/**
 * The managed one first: iPhone has no other, and where both exist it spares the battery. `null`:
 * this browser cannot play what a page hands it.
 */
export function findMediaSource(scope: object = globalThis): MediaSourceChoice | null {
  for (const [api, name] of [
    ['managed', 'ManagedMediaSource'],
    ['plain', 'MediaSource'],
  ] as const) {
    const found: unknown = Reflect.get(scope, name)
    if (!isMediaSourceClass(found)) continue
    return { api, create: () => new found(), canPlay: (mime) => found.isTypeSupported(mime) }
  }
  return null
}

const REMEMBERED = 32

/**
 * What the device answered for exact codec strings. The hub is told only what was asked, and a
 * decoder that said yes and then failed counts as a no.
 */
export class DecoderAnswers {
  private readonly answers = new Map<string, boolean>()
  private readonly broken = new Set<string>()

  constructor(private readonly canPlay: (mime: string) => boolean) {}

  ask(codecString: string): boolean {
    const known = this.answers.get(codecString)
    if (known !== undefined) return known
    const answer = this.canPlay(videoMimeOf(codecString))
    this.remember(codecString, answer)
    return answer
  }

  failed(codecString: string): void {
    this.broken.add(codecString)
    this.remember(codecString, false)
  }

  /**
   * Whether the "no" is a decoder that broke, not the word of the device: another player may still
   * show it. Without a codec: whether any did.
   */
  broke(codecString: string | undefined): boolean {
    return codecString === undefined ? this.broken.size > 0 : this.broken.has(codecString)
  }

  get accept(): { yes: string[]; no: string[] } {
    const of = (wanted: boolean): string[] =>
      [...this.answers].filter(([, answer]) => answer === wanted).map(([codec]) => codec)
    return { yes: of(true), no: of(false) }
  }

  private remember(codecString: string, answer: boolean): void {
    this.answers.delete(codecString)
    this.answers.set(codecString, answer)
    // The oldest is asked again when a camera needs it.
    const [oldest] = this.answers.keys()
    if (this.answers.size > REMEMBERED && oldest !== undefined) this.answers.delete(oldest)
  }
}
